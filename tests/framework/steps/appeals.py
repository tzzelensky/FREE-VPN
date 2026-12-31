from __future__ import annotations

from typing import Any, Dict, List, Optional

import allure

from framework.api import ApiClient
from framework.steps.common import bot_update, tiny_png_base64
from framework.telegram_user import TelegramUser

BASE = "/api/support-appeals"


@allure.step("Включить обращения: {enabled}")
def set_enabled(admin: ApiClient, enabled: bool = True) -> None:
    admin.put(f"{BASE}/config", json={"enabled": enabled})


@allure.step("Клиент пишет обращение в боте")
def submit_via_bot(admin: ApiClient, user: TelegramUser, texts: List[str], photo_ids: Optional[List[str]] = None) -> None:
    bot_update(admin, user.callback_update("appeal_start"))
    for text in texts:
        bot_update(admin, user.message_update(text=text))
    for file_id in photo_ids or []:
        bot_update(admin, user.message_update(photo_file_id=file_id))
    bot_update(admin, user.callback_update("appeal_send"))


@allure.step("Клиент отправляет обращение из мини-приложения")
def submit_via_webapp(admin: ApiClient, user: TelegramUser, text: str, photos: int = 0, expected: int = 200) -> Dict[str, Any]:
    body = {
        "init_data": user.init_data(),
        "text": text,
        "photos": [{"base64": tiny_png_base64(), "mime": "image/png", "name": f"p{i}.png"} for i in range(photos)],
    }
    return admin.post("/api/mysub/webapp/support-appeal", expected=expected, json=body).json()


@allure.step("Список обращений")
def list_appeals(admin: ApiClient) -> List[Dict[str, Any]]:
    return admin.get(BASE).json()["appeals"]


@allure.step("Счётчик новых обращений")
def badge(admin: ApiClient) -> int:
    return int(admin.get(f"{BASE}/badge").json()["new_count"])


@allure.step("Взять обращение {appeal_id} в работу")
def take(admin: ApiClient, appeal_id: str, expected: int = 200) -> Dict[str, Any]:
    return admin.post(f"{BASE}/{appeal_id}/take", expected=expected).json()


@allure.step("Закрыть обращение {appeal_id} ответом")
def complete(admin: ApiClient, appeal_id: str, reply_text: str, photos: int = 0, expected: int = 200) -> Dict[str, Any]:
    body = {
        "reply_text": reply_text,
        "photos": [{"base64": tiny_png_base64(), "mime": "image/png"} for _ in range(photos)],
    }
    return admin.post(f"{BASE}/{appeal_id}/complete", expected=expected, json=body).json()


@allure.step("Удалить обращение {appeal_id}")
def delete(admin: ApiClient, appeal_id: str, expected: int = 200) -> None:
    admin.delete(f"{BASE}/{appeal_id}", expected=expected)


def by_user(appeals: List[Dict[str, Any]], tg_id: int) -> List[Dict[str, Any]]:
    return [a for a in appeals if a["tg_user_id"] == tg_id]
