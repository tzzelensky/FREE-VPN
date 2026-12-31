from __future__ import annotations

from typing import Any, Dict, List, Optional

import allure

from framework.api import ApiClient

BASE = "/api/communications"


@allure.step("Разослать сообщение (режим {mode})")
def send(admin: ApiClient, mode: str, text: str, expected: int = 200, **extra: Any) -> Dict[str, Any]:
    return admin.post(f"{BASE}/send", expected=expected, json={"mode": mode, "text": text, **extra}).json()


@allure.step("История рассылок")
def history(admin: ApiClient, limit: int = 200, **params: Any) -> List[Dict[str, Any]]:
    return admin.get(f"{BASE}/history", params={"limit": limit, **params}).json()["items"]


@allure.step("Открыть запись истории {log_id}")
def history_item(admin: ApiClient, log_id: str, expected: int = 200) -> Dict[str, Any]:
    return admin.get(f"{BASE}/history/{log_id}", expected=expected).json()


@allure.step("Удалить запись истории {log_id}")
def delete_history_item(admin: ApiClient, log_id: str, expected: int = 200) -> None:
    admin.delete(f"{BASE}/history/{log_id}", expected=expected)


@allure.step("Записать документ communication_message_log напрямую в хранилище")
def seed_log(admin: ApiClient, rows: List[Dict[str, Any]]) -> None:
    admin.put("/api/__test__/documents/communication_message_log", json=rows)


def log_row(log_id: str, sent_at: str, source_label: str = "Рассылка: всем клиентам", **over: Any) -> Dict[str, Any]:
    row: Dict[str, Any] = {
        "id": log_id,
        "sent_at": sent_at,
        "automatic": False,
        "source_label": source_label,
        "text": f"текст {log_id}",
        "has_photo": False,
        "recipients": [],
        "sent": 0,
        "attempted": 0,
        "failed": 0,
    }
    row.update(over)
    return row


def find(items: List[Dict[str, Any]], source_label: str) -> Optional[Dict[str, Any]]:
    return next((i for i in items if i["source_label"] == source_label), None)
