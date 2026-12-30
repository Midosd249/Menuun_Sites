export declare const BACKUP_FORMAT: string;
export declare const RESTORE_TABLES: [string, string, string][];
export declare const SINGLE_ROW_KEYS: Set<string>;
export declare function validateBackup(backup: unknown): {
  ok: boolean; error?: string; truncatedSections?: string[];
};
export declare function backupCounts(
  backup: Record<string, unknown>,
): Record<string, number>;
export declare function buildRestoreSql(backup: Record<string, unknown>): string;
