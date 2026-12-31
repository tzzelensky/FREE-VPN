from __future__ import annotations

import time
from typing import Any, Callable, Dict, Optional, TypeVar

import allure

from framework.api import ApiClient
from framework.panel import WEBHOOK_SECRET

T = TypeVar("T")


@allure.step("Сбросить данные панели к пустому состоянию")
def reset_panel(admin: ApiClient) -> None:
    admin.post("/api/__test__/reset")


@allure.step("Добавить развёрнутый сервер «{name}» ({host})")
def create_server(admin: ApiClient, name: str = "Amsterdam", host: str = "192.0.2.10") -> int:
    return int(admin.post("/api/__test__/servers", json={"name": name, "host": host}).json()["id"])


@allure.step("Создать клиента «{name}» (tg {tg_id})")
def create_user(admin: ApiClient, name: str, tg_id: Optional[int] = None, **extra: Any) -> Dict[str, Any]:
    body: Dict[str, Any] = {"name": name, **extra}
    if tg_id is not None:
        body["tg_id"] = str(tg_id)
    return admin.post("/api/users", json=body).json()["user"]


@allure.step("Отправить боту апдейт")
def bot_update(admin: ApiClient, update: Dict[str, Any]) -> None:
    allure.attach(str(update), "update", allure.attachment_type.TEXT)
    admin.post(f"/api/telegram/webhook/{WEBHOOK_SECRET}", json=update)


def wait_for(what: str, fn: Callable[[], Optional[T]], timeout: float = 10.0, interval: float = 0.1) -> T:
    with allure.step(f"Дождаться: {what}"):
        deadline = time.time() + timeout
        last: Optional[T] = None
        while time.time() < deadline:
            last = fn()
            if last:
                return last
            time.sleep(interval)
        raise AssertionError(f"Не дождались за {timeout}s: {what} (последнее значение: {last!r})")


def tiny_png_base64() -> str:
    return (
        "data:image/png;base64,"
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    )
