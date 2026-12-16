import { type FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { DomainError } from "../../shared/errors.js";
import {
  PRIVACY_FIELDS,
  PRIVACY_MODULES,
  MASK,
  defaultPrivacyFields,
} from "./privacy.registry.js";
import {
  DEFAULT_UNLOCK_MINUTES,
  MAX_UNLOCK_MINUTES,
  MIN_UNLOCK_MINUTES,
  activeGrant,
  canManagePrivacy,
  hiddenFieldIds,
  loadPrivacyPolicy,
  lock,
  recordProtectedExport,
  requirePrivacyManager,
  savePrivacyPolicy,
  unlock,
  verifyAccountPin,
} from "./privacy.service.js";

const pinField = z.string().trim().min(1).max(64);

const unlockSchema = z.object({ pin: pinField });

const settingsSchema = z.object({
  pin: pinField,
  fields: z.record(z.string(), z.boolean()),
  unlock_minutes: z.coerce
    .number()
    .int()
    .min(MIN_UNLOCK_MINUTES)
    .max(MAX_UNLOCK_MINUTES),
});

const exportSchema = z.object({
  kind: z.enum(["pdf", "print", "excel", "docx", "clipboard", "file"]),
  target: z.string().trim().max(200).optional(),
});

/**
 * `/api/privacy`. Everyone signed in reads their status (what is hidden and
 * whether this session has unlocked). Only a Super Admin may unlock, lock,
 * read or change the policy; unlocking and changing need the account's PIN
 * again. None of these routes is masked (`UNMASKED_ROUTES`), and none returns
 * a protected value.
 */
export const privacyRoutes: FastifyPluginAsync = async (app) => {
  app.get("/status", async (request) => {
    const user = request.user!;
    const grant = activeGrant(user);
    let unlockMinutes = DEFAULT_UNLOCK_MINUTES;
    let available = true;
    try {
      unlockMinutes = (await loadPrivacyPolicy()).unlockMinutes;
    } catch {
      available = false;
    }
    return {
      mask: MASK,
      can_manage: canManagePrivacy(user),
      unlocked: Boolean(grant),
      expires_at: grant?.expiresAt.toISOString() ?? null,
      server_time: new Date().toISOString(),
      unlock_minutes: unlockMinutes,
      policy_available: available,
      // What this session cannot see: nothing while it has unlocked.
      hidden_fields: grant ? [] : [...(await hiddenFieldIds())].sort(),
    };
  });

  app.post("/unlock", async (request) => {
    const user = requirePrivacyManager(request.user);
    const { pin } = unlockSchema.parse(request.body);
    await verifyAccountPin(user, pin, "unlock");
    const expiresAt = await unlock(user);
    return {
      unlocked: true,
      expires_at: expiresAt.toISOString(),
      server_time: new Date().toISOString(),
    };
  });

  // Locking needs no PIN and no role: anyone may hide again.
  app.post("/lock", async (request) => {
    lock(request.user!.sessionId, "manual");
    return { unlocked: false };
  });

  app.get("/settings", async (request) => {
    requirePrivacyManager(request.user);
    const policy = await loadPrivacyPolicy();
    const defaults = defaultPrivacyFields();
    return {
      unlock_minutes: policy.unlockMinutes,
      default_unlock_minutes: DEFAULT_UNLOCK_MINUTES,
      min_unlock_minutes: MIN_UNLOCK_MINUTES,
      max_unlock_minutes: MAX_UNLOCK_MINUTES,
      modules: PRIVACY_MODULES.map((module) => ({
        id: module.id,
        label: module.label,
        fields: PRIVACY_FIELDS.filter(
          (field) => field.module === module.id,
        ).map((field) => ({
          id: field.id,
          label: field.label,
          description: field.description ?? null,
          protected: policy.fields[field.id] ?? field.defaultProtected,
          default_protected: defaults[field.id]!,
        })),
      })),
    };
  });

  app.put("/settings", async (request) => {
    const user = requirePrivacyManager(request.user);
    const body = settingsSchema.parse(request.body);
    const unknown = Object.keys(body.fields).filter(
      (id) => !PRIVACY_FIELDS.some((field) => field.id === id),
    );
    if (unknown.length)
      throw new DomainError(
        400,
        "حقل خصوصية غير معروف.",
        "UNKNOWN_PRIVACY_FIELD",
      );
    await verifyAccountPin(user, body.pin, "settings");
    await savePrivacyPolicy(
      user,
      { fields: body.fields, unlockMinutes: body.unlock_minutes },
      "privacy_settings_changed",
    );
    return { ok: true };
  });

  app.post("/settings/reset", async (request) => {
    const user = requirePrivacyManager(request.user);
    const { pin } = unlockSchema.parse(request.body);
    await verifyAccountPin(user, pin, "settings");
    await savePrivacyPolicy(
      user,
      { fields: defaultPrivacyFields(), unlockMinutes: DEFAULT_UNLOCK_MINUTES },
      "privacy_settings_reset",
    );
    return { ok: true };
  });

  // The renderer reports an export or print made while values showed; one
  // made while locked carries only masks and is not a privacy event.
  app.post("/exports", async (request, reply) => {
    const user = request.user!;
    const body = exportSchema.parse(request.body);
    if (!activeGrant(user)) return reply.code(204).send();
    await recordProtectedExport(user, body);
    return reply.code(204).send();
  });
};
