from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

import allure
import pytest

from framework.panel import ADMIN_TG_ID
from framework.steps import payments as pay
from framework.steps.common import wait_for

pytestmark = [pytest.mark.payments, allure.epic("Хранилище"), allure.feature("Журнал оплат")]


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


@allure.story("Оплата из мини-приложения")
@allure.title("Чек из WebApp → подтверждение админом → строка в выручке, всё переживает перезапуск")
def test_webapp_payment_confirmed(admin, fake_tg, tg_user, restart_panel):
    user = tg_user()
    pay.webapp_payment_proof(admin, user, plan_id=1)
    pending = pay.session_for_chat(admin, user.id, "pending_admin")
    with allure.step("Сессия ждёт админа, канал webapp, сумма 100 ₽"):
        assert pending["channel"] == "webapp"
        assert pending["kind"] == "subscription"
        assert pending["amount_rub"] == 100
        assert any(m["text"] == "Чек из WebApp" and m.get("has_photo") for m in pending["recent_messages"])
        assert fake_tg.calls("sendPhoto", chat_id=ADMIN_TG_ID), "админ должен получить фото чека"

    pay.admin_confirm(admin, pending["id"])
    confirmed = pay.session_for_chat(admin, user.id, "confirmed")
    with allure.step("Сессия подтверждена, клиенту ушло сообщение"):
        assert confirmed["completed_at"]
        assert any("Оплата подтверждена" in c.text for c in fake_tg.sent_to(user.id))

    restart_panel()
    report = pay.revenue(admin)
    with allure.step("После перезапуска оплата в выручке месяца"):
        row = next(r for r in report["rows"] if r["id"] == pending["id"])
        assert row["amount_rub"] == 100
        assert row["channel"] == "webapp"
        assert report["by_channel"]["webapp"] == 100
        assert report["total_rub"] == 100


@allure.story("Оплата в чате бота")
@allure.title("Тариф в боте → переписка → фото чека → отклонение админом")
def test_chat_payment_rejected(admin, fake_tg, tg_user, restart_panel):
    user = tg_user()
    pay.bot_choose_plan(admin, user, 2)
    awaiting = pay.session_for_chat(admin, user.id, "awaiting_proof")
    with allure.step("Сессия ждёт чек, канал chat, сумма тарифа 2"):
        assert awaiting["channel"] == "chat"
        assert awaiting["amount_rub"] == 200

    pay.bot_text(admin, user, "оплатил, сейчас пришлю")
    pay.bot_photo(admin, user)
    pending = pay.session_for_chat(admin, user.id, "pending_admin")
    texts = [m["text"] for m in pay.payment_log_row(admin, pending["id"])["messages"]]
    with allure.step("Переписка сохранена в журнале"):
        assert "оплатил, сейчас пришлю" in texts
        assert "Фото чека" in texts
        assert any("Чек получен" in t for t in texts)

    pay.admin_reject(admin, pending["id"])
    pay.session_for_chat(admin, user.id, "rejected")
    restart_panel()
    with allure.step("Отклонённая оплата не попала в выручку"):
        assert all(r["id"] != pending["id"] for r in pay.revenue(admin)["rows"])
        assert pay.payment_sessions(admin, status="rejected")[0]["id"] == pending["id"]
        assert any("Платёж не подтверждён" in c.text for c in fake_tg.sent_to(user.id))


@allure.story("Оплата в чате бота")
@allure.title("Новая оплата отменяет предыдущую незавершённую")
def test_new_payment_cancels_previous(admin, tg_user):
    user = tg_user()
    pay.bot_choose_plan(admin, user, 1)
    first = pay.session_for_chat(admin, user.id, "awaiting_proof")
    pay.bot_choose_plan(admin, user, 3)
    with allure.step("Первая сессия отменена с пометкой"):
        cancelled = wait_for(
            "первая сессия отменена",
            lambda: next((s for s in pay.payment_sessions(admin) if s["id"] == first["id"] and s["status"] == "cancelled"), None),
        )
        assert cancelled["completed_at"]
        assert any("Сессия прервана" in m["text"] for m in cancelled["recent_messages"])
    with allure.step("Активна новая сессия на тариф 3"):
        active = pay.session_for_chat(admin, user.id, "awaiting_proof")
        assert active["plan_id"] == 3


@allure.story("Оплата в чате бота")
@allure.title("Клиент отменяет оплату словом «отмена»")
def test_user_cancels_payment(admin, tg_user):
    user = tg_user()
    pay.bot_choose_plan(admin, user, 1)
    pay.session_for_chat(admin, user.id, "awaiting_proof")
    pay.bot_text(admin, user, "отмена")
    cancelled = pay.session_for_chat(admin, user.id, "cancelled")
    with allure.step("Сессия закрыта"):
        assert cancelled["completed_at"]


@allure.story("Отчёт")
@allure.title("Фильтр отчёта по статусу и очистка по фильтру")
def test_report_filter_and_clear(admin, tg_user):
    a, b = tg_user(), tg_user()
    pay.bot_choose_plan(admin, a, 1)
    pay.webapp_payment_proof(admin, b, plan_id=2)
    pay.session_for_chat(admin, a.id, "awaiting_proof")
    pay.session_for_chat(admin, b.id, "pending_admin")
    with allure.step("Фильтр по статусу"):
        assert [s["tg_chat_id"] for s in pay.payment_sessions(admin, status="pending_admin")] == [b.id]
    result = admin.post(f"{pay.SHOP}/payment-sessions/clear", json={"status": "awaiting_proof"}).json()
    with allure.step("Очищена только ожидающая чек сессия, бот-сессия снята"):
        assert result["removed"] == 1
        assert result["bot_sessions_cancelled"] == 1
        assert [s["tg_chat_id"] for s in pay.payment_sessions(admin)] == [b.id]


def _log_row(i: int, updated: datetime, **over: Any) -> Dict[str, Any]:
    row: Dict[str, Any] = {
        "id": f"seed{i:05d}",
        "tg_chat_id": 9_000_000 + i,
        "tg_user_id": 9_000_000 + i,
        "kind": "subscription",
        "plan_id": 1,
        "status": "confirmed",
        "channel": "chat",
        "amount_rub": 90,
        "tariff_line": "Тариф 1",
        "plan_title": "Тариф 1",
        "created_at": _iso(updated),
        "updated_at": _iso(updated),
        "completed_at": _iso(updated),
        "messages": [],
    }
    row.update(over)
    return row


@allure.story("Хранение")
@allure.title("Журнал хранит не больше 5000 сессий — вытесняется самая старая")
@pytest.mark.slow
def test_sessions_capped(admin, tg_user):
    base = datetime(2026, 1, 1, tzinfo=timezone.utc)
    rows: List[Dict[str, Any]] = [_log_row(i, base + timedelta(minutes=i)) for i in range(5000)]
    pay.seed_payment_log(admin, rows)
    user = tg_user()
    pay.bot_choose_plan(admin, user, 1)
    pay.session_for_chat(admin, user.id, "awaiting_proof")
    ids = pay.payment_log_ids(admin)
    with allure.step("Записей 5000, самая старая вытеснена, новая первая"):
        assert len(ids) == 5000
        assert "seed00000" not in ids
        assert ids[-1] == "seed00001"


@allure.story("Хранение")
@allure.title("В сессии хранится не больше 50 последних сообщений")
def test_messages_capped(admin, tg_user):
    user = tg_user()
    pay.bot_choose_plan(admin, user, 1)
    session = pay.session_for_chat(admin, user.id, "awaiting_proof")
    for i in range(52):
        pay.bot_text(admin, user, f"сообщение {i}")
    messages = pay.payment_log_row(admin, session["id"])["messages"]
    with allure.step("Осталось 50 сообщений, последнее — ответ бота на «сообщение 51»"):
        assert len(messages) == 50
        assert any(m["text"] == "сообщение 51" for m in messages)
        assert all(m["text"] != "сообщение 0" for m in messages)


@allure.story("Совместимость")
@allure.title("Документ в формате прода читается, битые сессии отбрасываются")
def test_legacy_document(admin, restart_panel):
    now = datetime.now(timezone.utc)
    pay.seed_payment_log(
        admin,
        [
            _log_row(1, now, amount_rub=90.7, tg_username="@legacy", messages=[
                {"at": _iso(now), "direction": "user", "text": "чек", "has_photo": True},
                {"at": _iso(now), "direction": "robot", "text": "мусор"},
            ]),
            _log_row(2, now - timedelta(minutes=1), status="unknown"),
            {"id": "", "kind": "subscription"},
        ],
    )
    restart_panel()
    sessions = pay.payment_sessions(admin)
    with allure.step("Осталась одна корректная сессия"):
        assert [s["id"] for s in sessions] == ["seed00001"]
        assert sessions[0]["amount_rub"] == 90
        assert sessions[0]["recent_messages"] == [{"at": _iso(now), "direction": "user", "text": "чек", "has_photo": True}]
