"""Прямой доступ к тестовой базе vpn_admin_test (данные из tests/.env.test)."""
from __future__ import annotations

from typing import Any, Dict, List, Optional

import allure
import pymysql


class TestDb:
    __test__ = False

    def __init__(self, env: Dict[str, str]) -> None:
        if not env.get("MYSQL_DATABASE", "").endswith("_test"):
            raise RuntimeError("TestDb работает только с базой *_test")
        self._conn = pymysql.connect(
            host=env["MYSQL_HOST"],
            port=int(env["MYSQL_PORT"]),
            user=env["MYSQL_USER"],
            password=env["MYSQL_PASSWORD"],
            database=env["MYSQL_DATABASE"],
            charset="utf8mb4",
            autocommit=True,
            cursorclass=pymysql.cursors.DictCursor,
        )

    def query(self, sql: str, *params: Any) -> List[Dict[str, Any]]:
        with allure.step(f"SQL: {sql}"):
            with self._conn.cursor() as cur:
                cur.execute(sql, params)
                rows = list(cur.fetchall())
            allure.attach(repr(rows[:50]), "rows", allure.attachment_type.TEXT)
            return rows

    def count(self, table: str) -> int:
        return int(self.query(f"SELECT COUNT(*) AS n FROM `{table}`")[0]["n"])

    def wipe(self) -> None:
        """Пустая база перед сессией: прошлый прогон в другом режиме оставляет метки и строки."""
        with allure.step("Очистить тестовую базу"):
            with self._conn.cursor() as cur:
                cur.execute("SHOW TABLES")
                tables = [list(r.values())[0] for r in cur.fetchall()]
                for t in tables:
                    if t != "schema_migrations":
                        cur.execute(f"DELETE FROM `{t}`")

    def document(self, name: str) -> Optional[str]:
        rows = self.query("SELECT body_text FROM documents WHERE name = %s", name)
        return rows[0]["body_text"] if rows else None

    def close(self) -> None:
        self._conn.close()
