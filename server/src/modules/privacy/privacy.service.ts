import { eq } from "drizzle-orm";
import { db } from "../../infrastructure/database/db.js";
import { appSettings, users } from "../../infrastructure/database/schema.js";
import { DomainError } from "../../shared/errors.js";
import { recordAudit } from "../audit/audit.service.js";
import type { AuthUser } from "../auth/auth.service.js";
import { verifyPin } from "../auth/crypto.js";
import {
  lockedOutMessage,
  loginThrottle,
  oneAtATime,
} from "../auth/login-throttle.js";
import { SUPER_ADMIN_ROLE } from "../rbac/rbac.constants.js";
import {
  PRIVACY_FIELDS,
  PRIVACY_FIELD_IDS,
  defaultPrivacyFields,
} from "./privacy.registry.js";

/**
 * The privacy policy (which fields are hidden, how long an unlock lasts) and
 * the unlocks themselves.
 *
 * The policy is two `app_settings` rows, so it is backed up and restored with
 * the other settings, and cached here: this process is the only writer.
 * Unlocks live in memory only, so restarting the app locks everything; each
 * is bound to one session of one Super Admin and ends when it expires, when
 * its session ends, when the user stops being Super Admin, or when the policy
 * changes.
 */

export const PRIVACY_FIELDS_KEY = "privacy.fields";
export const PRIVACY_UNLOCK_KEY = "privacy.unlock_minutes";
export const DEFAULT_UNLOCK_MINUTES = 5;
export const MIN_UNLOCK_MINUTES = 1;
export const MAX_UNLOCK_MINUTES = 60;

export type PrivacyPolicy = {
  /** Field id → hidden. */
  fields: Record<string, boolean>;
  unlockMinutes: number;
};

let cached: PrivacyPolicy | null = null;
/** Bumped by every policy change; an unlock from an older policy is void. */
let policyVersion = 1;

function normalizeFields(stored: unknown): Record<string, boolean> {
  const fields = defaultPrivacyFields();
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    for (const [id, value] of Object.entries(stored)) {
      if (PRIVACY_FIELD_IDS.has(id) && typeof value === "boolean")
        fields[id] = value;
    }
  }
  return fields;
}

function normalizeMinutes(stored: unknown) {
  const value = Number(stored);
  return Number.isInteger(value) &&
    value >= MIN_UNLOCK_MINUTES &&
    value <= MAX_UNLOCK_MINUTES
    ? value
    : DEFAULT_UNLOCK_MINUTES;
}

/**
 * The stored policy. A field the registry gained after the policy was saved
 * takes its default. Throws when the settings cannot be read; callers treat
 * that as "everything hidden" (`hiddenFieldIds`).
 */
export async function loadPrivacyPolicy(): Promise<PrivacyPolicy> {
  if (cached) return cached;
  const rows = await db.select().from(appSettings);
  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  cached = {
    fields: normalizeFields(byKey.get(PRIVACY_FIELDS_KEY)),
    unlockMinutes: normalizeMinutes(byKey.get(PRIVACY_UNLOCK_KEY)),
  };
  return cached;
}

/** Forgets the cached policy (after a restore replaced the settings). */
export function invalidatePrivacyPolicy() {
  cached = null;
  policyVersion += 1;
  revokeAll("policy_changed");
}

const ALL_FIELD_IDS: ReadonlySet<string> = new Set(PRIVACY_FIELD_IDS);

/** The ids hidden for every locked request; all of them if the policy is unreadable. */
export async function hiddenFieldIds(): Promise<ReadonlySet<string>> {
  try {
    const policy = await loadPrivacyPolicy();
    return new Set(
      Object.entries(policy.fields)
        .filter(([, hidden]) => hidden)
        .map(([id]) => id),
    );
  } catch {
    return ALL_FIELD_IDS;
  }
}

/**
 * Writes the defaults on a database that has no policy yet: a new install
 * and an existing one upgrading to this version start from the same policy.
 */
export async function ensurePrivacyDefaults(database: typeof db = db) {
  await database
    .insert(appSettings)
    .values([
      { key: PRIVACY_FIELDS_KEY, value: defaultPrivacyFields() },
      { key: PRIVACY_UNLOCK_KEY, value: DEFAULT_UNLOCK_MINUTES },
    ])
    .onConflictDoNothing();
  cached = null;
}

// ─── Who may reveal ───────────────────────────────────────────────────────

/** The highest role the app has: only a Super Admin may reveal or configure. */
export function canManagePrivacy(user: AuthUser | undefined) {
  return Boolean(
    user?.roles.some(
      (role) => role.is_system && role.name === SUPER_ADMIN_ROLE,
    ),
  );
}

export function requirePrivacyManager(user: AuthUser | undefined): AuthUser {
  if (!user) throw new DomainError(401, "يجب تسجيل الدخول أولاً.");
  if (!canManagePrivacy(user))
    throw new DomainError(
      403,
      "إظهار البيانات المحمية وإعدادات الخصوصية لمدير النظام فقط.",
      "PRIVACY_FORBIDDEN",
    );
  return user;
}

// ─── Re-authentication ────────────────────────────────────────────────────

/**
 * Checks the user's own PIN again, throttled like sign-in (five wrong PINs
 * lock the check, doubling up to 15 minutes) and one attempt at a time.
 * Every attempt is audited without the PIN.
 */
export async function verifyAccountPin(
  user: AuthUser,
  pin: string,
  purpose: "unlock" | "settings",
) {
  const key = `privacy:${user.id}`;
  await oneAtATime(key, async () => {
    const retryAfterMs = loginThrottle.retryAfterMs(key);
    if (retryAfterMs > 0)
      throw new DomainError(
        429,
        lockedOutMessage(retryAfterMs),
        "TOO_MANY_ATTEMPTS",
      );
    const [row] = await db
      .select({ pinHash: users.pinHash })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1);
    const ok = Boolean(row) && (await verifyPin(pin, row!.pinHash));
    await recordAudit({
      entityType: "privacy",
      entityId: user.id,
      action: ok ? "privacy_reauth_succeeded" : "privacy_reauth_failed",
      newValue: { purpose, session_id: user.sessionId },
      userId: user.id,
    });
    if (!ok) {
      loginThrottle.recordFailure(key);
      throw new DomainError(400, "الرمز السري غير صحيح.", "INVALID_PIN");
    }
    loginThrottle.recordSuccess(key);
  });
}

// ─── Unlocks ──────────────────────────────────────────────────────────────

type Grant = {
  userId: number;
  expiresAt: number;
  version: number;
  timer: ReturnType<typeof setTimeout>;
};

const grants = new Map<number, Grant>();

export type LockReason =
  | "manual"
  | "expired"
  | "logout"
  | "policy_changed"
  | "role_removed"
  | "session_mismatch";

function endGrant(sessionId: number, reason: LockReason) {
  const grant = grants.get(sessionId);
  if (!grant) return;
  clearTimeout(grant.timer);
  grants.delete(sessionId);
  void recordAudit({
    entityType: "privacy",
    entityId: grant.userId,
    action: reason === "manual" ? "privacy_locked" : "privacy_auto_locked",
    newValue: { reason, session_id: sessionId },
    userId: grant.userId,
  });
}

function revokeAll(reason: LockReason) {
  for (const sessionId of [...grants.keys()]) endGrant(sessionId, reason);
}

export async function unlock(user: AuthUser) {
  const policy = await loadPrivacyPolicy();
  endGrant(user.sessionId, "manual");
  const durationMs = policy.unlockMinutes * 60_000;
  const timer = setTimeout(
    () => endGrant(user.sessionId, "expired"),
    durationMs,
  );
  timer.unref?.();
  const grant: Grant = {
    userId: user.id,
    expiresAt: Date.now() + durationMs,
    version: policyVersion,
    timer,
  };
  grants.set(user.sessionId, grant);
  await recordAudit({
    entityType: "privacy",
    entityId: user.id,
    action: "privacy_unlocked",
    newValue: {
      session_id: user.sessionId,
      minutes: policy.unlockMinutes,
      fields: hiddenIds(policy),
    },
    userId: user.id,
  });
  return new Date(grant.expiresAt);
}

export function lock(sessionId: number, reason: LockReason = "manual") {
  endGrant(sessionId, reason);
}

/**
 * The unlock this request may use, or null. A grant that no longer holds
 * (expired, from an older policy, another user, no longer Super Admin) is
 * ended here.
 */
export function activeGrant(user: AuthUser | undefined) {
  if (!user) return null;
  const grant = grants.get(user.sessionId);
  if (!grant) return null;
  if (grant.userId !== user.id) {
    endGrant(user.sessionId, "session_mismatch");
    return null;
  }
  if (grant.expiresAt <= Date.now()) {
    endGrant(user.sessionId, "expired");
    return null;
  }
  if (grant.version !== policyVersion) {
    endGrant(user.sessionId, "policy_changed");
    return null;
  }
  if (!canManagePrivacy(user)) {
    endGrant(user.sessionId, "role_removed");
    return null;
  }
  return { expiresAt: new Date(grant.expiresAt) };
}

const hiddenIds = (policy: PrivacyPolicy) =>
  Object.entries(policy.fields)
    .filter(([, hidden]) => hidden)
    .map(([id]) => id);

// ─── Configuration ────────────────────────────────────────────────────────

export async function savePrivacyPolicy(
  user: AuthUser,
  next: { fields: Record<string, boolean>; unlockMinutes: number },
  action: "privacy_settings_changed" | "privacy_settings_reset",
) {
  const before = await loadPrivacyPolicy();
  const fields = normalizeFields(next.fields);
  const unlockMinutes = normalizeMinutes(next.unlockMinutes);
  await db.transaction(async (tx) => {
    for (const [key, value] of [
      [PRIVACY_FIELDS_KEY, fields],
      [PRIVACY_UNLOCK_KEY, unlockMinutes],
    ] as const) {
      await tx
        .insert(appSettings)
        .values({ key, value, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: appSettings.key,
          set: { value, updatedAt: new Date() },
        });
    }
  });
  const changed = PRIVACY_FIELDS.filter(
    (field) => before.fields[field.id] !== fields[field.id],
  ).map((field) => ({ id: field.id, hidden: fields[field.id] }));
  invalidatePrivacyPolicy();
  await recordAudit({
    entityType: "privacy",
    entityId: user.id,
    action,
    oldValue: { unlock_minutes: before.unlockMinutes },
    newValue: {
      unlock_minutes: unlockMinutes,
      changed_fields: changed,
    },
    userId: user.id,
  });
  return loadPrivacyPolicy();
}

/** Records an export or print the user made while protected values showed. */
export async function recordProtectedExport(
  user: AuthUser,
  details: { kind: string; target?: string },
) {
  const policy = await loadPrivacyPolicy();
  await recordAudit({
    entityType: "privacy",
    entityId: user.id,
    action: "privacy_export",
    newValue: {
      ...details,
      session_id: user.sessionId,
      fields: hiddenIds(policy),
    },
    userId: user.id,
  });
}
