import { and, count, eq, gt, lte } from "drizzle-orm";
import { config } from "../../infrastructure/config.js";
import { db } from "../../infrastructure/database/db.js";
import {
  sessions,
  users,
  type User,
} from "../../infrastructure/database/schema.js";
import {
  assignSuperAdminRole,
  countActiveSuperAdmins,
  getUserRolesAndPermissions,
  type AuthPermission,
  type AuthRole,
} from "../rbac/rbac.service.js";
import {
  createSessionToken,
  hashPin,
  hashSessionToken,
  mediaTokenFor,
  parseMediaToken,
  sameMediaToken,
  verifyPin,
} from "./crypto.js";

export type AuthUser = Pick<
  User,
  "id" | "username" | "displayName" | "isActive"
> & {
  roles: AuthRole[];
  permissions: AuthPermission[];
  /** رمز روابط الصور لهذه الجلسة (mediaTokenFor). */
  mediaToken: string;
  /** The session this request belongs to (privacy unlocks are bound to it). */
  sessionId: number;
};

export async function bootstrapDefaultAdmin() {
  const hasAdmin = await adminExists();
  if (!hasAdmin) {
    await createAdmin(config.admin.username, config.admin.pin);
    return;
  }

  const [firstUser] = await db.select().from(users).limit(1);
  if (firstUser) {
    await assignSuperAdminRole(firstUser.id);
    if ((await countActiveSuperAdmins()) === 0) {
      await db
        .update(users)
        .set({ isActive: true, updatedAt: new Date() })
        .where(eq(users.id, firstUser.id));
    }
  }
}

export async function adminExists() {
  const result = await db.select({ count: count() }).from(users);
  return Number(result[0]?.count ?? 0) > 0;
}

export async function createAdmin(username: string, pin: string) {
  const pinHash = await hashPin(pin);
  const [user] = await db
    .insert(users)
    .values({ username, displayName: username, pinHash })
    .returning({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      isActive: users.isActive,
    });
  await assignSuperAdminRole(user.id);
  return user;
}

export async function changePin(
  userId: number,
  currentPin: string,
  newPin: string,
) {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) {
    return { ok: false as const, reason: "not_found" as const };
  }

  if (!(await verifyPin(currentPin, user.pinHash))) {
    return { ok: false as const, reason: "invalid_pin" as const };
  }

  const pinHash = await hashPin(newPin);
  await db
    .update(users)
    .set({ pinHash, updatedAt: new Date() })
    .where(eq(users.id, userId));

  return { ok: true as const };
}

export async function login(username: string, pin: string) {
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.username, username), eq(users.isActive, true)))
    .limit(1);

  if (!user || !(await verifyPin(pin, user.pinHash))) {
    return null;
  }

  const token = createSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(
    Date.now() + config.sessionTtlHours * 60 * 60 * 1000,
  );

  const [session] = await db
    .insert(sessions)
    .values({
      userId: user.id,
      tokenHash,
      expiresAt,
    })
    .returning({ id: sessions.id });

  return {
    token,
    media_token: mediaTokenFor(session.id, tokenHash),
    expires_at: expiresAt.toISOString(),
    ...(await buildAuthPayload(user)),
  };
}

export async function logout(token: string) {
  await db
    .delete(sessions)
    .where(eq(sessions.tokenHash, hashSessionToken(token)));
}

const sessionUser = {
  id: sessions.id,
  tokenHash: sessions.tokenHash,
  user: {
    id: users.id,
    username: users.username,
    displayName: users.displayName,
    isActive: users.isActive,
  },
};

export async function resolveSession(token: string): Promise<AuthUser | null> {
  const tokenHash = hashSessionToken(token);
  const [session] = await db
    .select(sessionUser)
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        eq(users.isActive, true),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .limit(1);

  if (!session) {
    return null;
  }

  return buildAuthUser(
    session.user,
    mediaTokenFor(session.id, session.tokenHash),
    session.id,
  );
}

/** الجلسة التي اشتُق منها رمز الوسائط، ما دامت سارية؛ وإلا null. */
export async function resolveMediaToken(
  value: string,
): Promise<AuthUser | null> {
  const parsed = parseMediaToken(value);
  if (!parsed) return null;
  const [session] = await db
    .select(sessionUser)
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.id, parsed.sessionId),
        eq(users.isActive, true),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!session) return null;
  const expected = mediaTokenFor(session.id, session.tokenHash);
  if (!sameMediaToken(value, expected)) return null;
  return buildAuthUser(session.user, expected, session.id);
}

export async function cleanupExpiredSessions() {
  await db.delete(sessions).where(lte(sessions.expiresAt, new Date()));
}

export async function buildAuthPayload(
  user: Pick<User, "id" | "username" | "displayName" | "isActive">,
) {
  const { roles, permissions } = await getUserRolesAndPermissions(user.id);
  const authUser = { ...user, roles, permissions };
  return {
    user: {
      id: authUser.id,
      username: authUser.username,
      display_name: authUser.displayName,
      is_active: authUser.isActive,
    },
    roles: authUser.roles,
    permissions: authUser.permissions,
  };
}

async function buildAuthUser(
  user: Pick<User, "id" | "username" | "displayName" | "isActive">,
  mediaToken: string,
  sessionId: number,
): Promise<AuthUser> {
  const { roles, permissions } = await getUserRolesAndPermissions(user.id);
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    isActive: user.isActive,
    roles,
    permissions,
    mediaToken,
    sessionId,
  };
}
