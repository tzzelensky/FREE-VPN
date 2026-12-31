from __future__ import annotations

from typing import Any, Dict, List, Optional

import allure

from framework.api import ApiClient
from framework.panel import ADMIN_TG_ID, BOT_TOKEN
from framework.steps.common import bot_update, tiny_png_base64, wait_for
from framework.telegram_user import TelegramUser

SHOP = "/api/subscription-shop"


@allure.step("Клиент отправляет чек из мини-приложения (тариф {plan_id})")
def webapp_payment_proof(
    admin: ApiClient, user: TelegramUser, plan_id: int = 1, expected: int = 200, **extra: Any
) -> Dict[str, Any]:
    body = {
        "init_data": user.init_data(),
        "plan_id": plan_id,
        "pay_kind": "subscription",
        "photo_base64": tiny_png_base64(),
        **extra,
    }
    return admin.post("/api/mysub/webapp/payment-proof", expected=expected, json=body).json()


@allure.step("Клиент выбирает тариф {plan_id} в боте")
def bot_choose_plan(admin: ApiClient, user: TelegramUser, plan_id: int = 1) -> None:
    bot_update(admin, user.callback_update(f"pplan:{plan_id}"))


@allure.step("Клиент пишет боту: «{text}»")
def bot_text(admin: ApiClient, user: TelegramUser, text: str) -> None:
    bot_update(admin, user.message_update(text=text))


@allure.step("Клиент присылает боту фото чека")
def bot_photo(admin: ApiClient, user: TelegramUser, file_id: str = "proof-file") -> None:
    bot_update(admin, user.message_update(photo_file_id=file_id))


def _admin_tg() -> TelegramUser:
    return TelegramUser(id=ADMIN_TG_ID, username="qa_admin", first_name="Admin", bot_token=BOT_TOKEN)


@allure.step("Админ подтверждает оплату {session_id} в Telegram")
def admin_confirm(admin: ApiClient, session_id: str) -> None:
    bot_update(admin, _admin_tg().callback_update(f"pok:{session_id}"))


@allure.step("Админ отклоняет оплату {session_id} в Telegram")
def admin_reject(admin: ApiClient, session_id: str) -> None:
    bot_update(admin, _admin_tg().callback_update(f"pnx:{session_id}"))


@allure.step("Отчёт по сессиям оплаты")
def payment_sessions(admin: ApiClient, status: str = "all", **params: Any) -> List[Dict[str, Any]]:
    return admin.get(f"{SHOP}/payment-sessions", params={"status": status, **params}).json()["sessions"]


def session_for_chat(admin: ApiClient, chat_id: int, status: Optional[str] = None) -> Dict[str, Any]:
    def find() -> Optional[Dict[str, Any]]:
        rows = [s for s in payment_sessions(admin) if s["tg_chat_id"] == chat_id]
        if status:
            rows = [s for s in rows if s["status"] == status]
        return rows[0] if rows else None

    return wait_for(f"сессия оплаты чата {chat_id} в статусе {status or 'любом'}", find)


@allure.step("Полная запись журнала оплат {session_id}")
def payment_log_row(admin: ApiClient, session_id: str) -> Dict[str, Any]:
    return admin.get(f"/api/__test__/payment-log/{session_id}").json()


@allure.step("Сколько записей в журнале оплат")
def payment_log_ids(admin: ApiClient) -> List[str]:
    return admin.get("/api/__test__/payment-log").json()["ids"]


@allure.step("Выручка за месяц {month}")
def revenue(admin: ApiClient, month: Optional[str] = None) -> Dict[str, Any]:
    params = {"month": month} if month else {}
    return admin.get(f"{SHOP}/revenue", params=params).json()


@allure.step("Добавить ручную выручку {amount_rub} ₽")
def add_manual_revenue(admin: ApiClient, user_ids: List[int], amount_rub: int, expected: int = 200, **extra: Any) -> Dict[str, Any]:
    return admin.post(f"{SHOP}/revenue", expected=expected, json={"user_ids": user_ids, "amount_rub": amount_rub, **extra}).json()


@allure.step("Записать документ payment_session_log напрямую в хранилище")
def seed_payment_log(admin: ApiClient, sessions: List[Dict[str, Any]]) -> None:
    admin.put("/api/__test__/documents/payment_session_log", json={"sessions": sessions})


@allure.step("Настроить способы оплаты: включены={enabled}")
def set_payment_methods(
    admin: ApiClient,
    payment_url: str,
    enabled: bool,
    sber_url: str = "",
    qr_url: str = "",
    *,
    tbank_enabled: bool = True,
    sber_enabled: bool = True,
    qr_enabled: bool = True,
    custom: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    shop = admin.get(SHOP).json()
    shop["payment_url"] = payment_url
    shop["payment_methods"] = {
        "enabled": enabled,
        "sber_url": sber_url,
        "qr_url": qr_url,
        "tbank_enabled": tbank_enabled,
        "sber_enabled": sber_enabled,
        "qr_enabled": qr_enabled,
        "custom": custom or [],
    }
    return admin.put(SHOP, json=shop).json()


@allure.step("Клиент нажимает способ «по номеру телефона» «{method_id}» в боте")
def bot_pay_phone(admin: ApiClient, user: TelegramUser, method_id: str) -> None:
    bot_update(admin, user.callback_update(f"payphone:{method_id}"))


@allure.step("Клиент нажимает QR-способ «{method_id}» в боте")
def bot_pay_qr(admin: ApiClient, user: TelegramUser, method_id: str = "qr") -> None:
    bot_update(admin, user.callback_update("payqr" if method_id == "qr" else f"payqr:{method_id}"))
