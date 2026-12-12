import type { ITask } from "pg-promise";

export type AuditAction = "create" | "update" | "delete";

export type AuditEntity = "patrons" | "patron_flags";

export type AuditChanges = Record<string, { old: unknown; new: unknown }>;

export interface AuditEntry {
  userId: number;
  patronId: number;
  action: AuditAction;
  entity: AuditEntity;
  entityId: number;
  changes: AuditChanges;
}

export async function logAudit(
  t: ITask<unknown>,
  { userId, patronId, action, entity, entityId, changes }: AuditEntry
): Promise<void> {
    const sql = `INSERT INTO audit_logs (user_id, patron_id, action, entity, entity_id, changes)
                 VALUES ($1, $2, $3, $4, $5, $6)`;
    const values = [userId, patronId, action, entity, entityId, changes];
    await t.none(sql, values);
}