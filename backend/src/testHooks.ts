/**
 * Тестовый режим панели (PANEL_TEST_HOOKS=1): фейковые SSH-операции и служебные эндпоинты /api/__test__.
 * На проде не включается: старт падает при NODE_ENV=production или MySQL-базе без суффикса _test.
 */
export function testHooksEnabled(): boolean {
  return process.env.PANEL_TEST_HOOKS === "1";
}

export function assertTestHooksSafe(): void {
  if (!testHooksEnabled()) return;
  if (process.env.NODE_ENV === "production") {
    throw new Error("PANEL_TEST_HOOKS=1 запрещён при NODE_ENV=production");
  }
  const storage = String(process.env.STORAGE_MODE ?? "json").trim().toLowerCase();
  const tablesInMysql = ["TABLES_PROXIES", "TABLES_LOGS", "TABLES_APPEALS"].some(
    (k) => String(process.env[k] ?? "doc").trim().toLowerCase() !== "doc",
  );
  if (storage === "mysql" || tablesInMysql) {
    const dbName = String(process.env.MYSQL_DATABASE ?? "").trim();
    if (!dbName.endsWith("_test")) {
      throw new Error(`PANEL_TEST_HOOKS=1: MySQL-база должна оканчиваться на _test (сейчас «${dbName}»)`);
    }
  }
}
