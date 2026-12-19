export const adminActivityRetentionDays = 60;

export interface AdminActivityRetentionDatabase {
  prepare(query: string): {
    run?(): Promise<{ meta?: { changes?: number } }>;
  };
}

export async function pruneExpiredAdminActivityLogs(database: AdminActivityRetentionDatabase) {
  const result = await database.prepare(`
    DELETE FROM admin_audit_log
    WHERE created_at < datetime('now', '-${adminActivityRetentionDays} days')
  `).run?.();
  if (!result) {
    throw new Error("D1 did not execute the activity retention query.");
  }
  return result.meta?.changes ?? 0;
}
