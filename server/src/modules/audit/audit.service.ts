import { and, desc, eq } from "drizzle-orm";
import { db } from "../../infrastructure/database/db.js";
import { auditLogs, users } from "../../infrastructure/database/schema.js";

export type AuditAction =
  | "created"
  | "updated"
  | "price_changed"
  | "status_changed"
  | "archived"
  | "restored"
  | "deleted"
  | "image_added"
  | "image_removed"
  // The ledger: an entry posted, a month closed or reopened.
  | "posted"
  | "closed"
  | "reopened"
  // Privacy: re-authentication, unlocks and locks, policy changes, exports
  // made while protected values showed (entity_type "privacy", the user's id).
  | "privacy_reauth_succeeded"
  | "privacy_reauth_failed"
  | "privacy_unlocked"
  | "privacy_locked"
  | "privacy_auto_locked"
  | "privacy_settings_changed"
  | "privacy_settings_reset"
  | "privacy_export";

type RecordAuditInput = {
  entityType: string;
  entityId: number;
  action: AuditAction;
  oldValue?: unknown;
  newValue?: unknown;
  userId?: number | null;
};

/**
 * يسجّل حدثاً في سجل التغييرات. لا يرمي أبداً حتى لا يُفشل العملية الأصلية.
 */
export async function recordAudit(input: RecordAuditInput) {
  try {
    await db.insert(auditLogs).values(auditRow(input));
  } catch {
    // تجاهل أخطاء التدقيق بهدوء.
  }
}

/** مثل recordAudit لعدة أحداث، بإدراج واحد لكل دفعة من 500 حدث. */
export async function recordAudits(inputs: RecordAuditInput[]) {
  for (let start = 0; start < inputs.length; start += 500) {
    try {
      await db
        .insert(auditLogs)
        .values(inputs.slice(start, start + 500).map(auditRow));
    } catch {
      // تجاهل أخطاء التدقيق بهدوء.
    }
  }
}

function auditRow(input: RecordAuditInput) {
  return {
    entityType: input.entityType,
    entityId: input.entityId,
    action: input.action,
    oldValue: input.oldValue ?? null,
    newValue: input.newValue ?? null,
    userId: input.userId ?? null,
  };
}

export async function listEntityAudit(entityType: string, entityId: number) {
  const rows = await db
    .select({
      id: auditLogs.id,
      entity_type: auditLogs.entityType,
      entity_id: auditLogs.entityId,
      action: auditLogs.action,
      old_value: auditLogs.oldValue,
      new_value: auditLogs.newValue,
      user_id: auditLogs.userId,
      user_name: users.username,
      created_at: auditLogs.createdAt,
    })
    .from(auditLogs)
    .leftJoin(users, eq(auditLogs.userId, users.id))
    .where(
      and(
        eq(auditLogs.entityType, entityType),
        eq(auditLogs.entityId, entityId),
      ),
    )
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id));

  return rows;
}
