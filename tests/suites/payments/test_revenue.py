from __future__ import annotations

import allure
import pytest

from datetime import datetime, timezone

from framework.steps import communications as comm
from framework.steps import payments as pay
from framework.steps.common import create_user

pytestmark = [pytest.mark.payments, allure.epic("Хранилище"), allure.feature("Выручка")]


@allure.story("Ручная выручка")
@allure.title("Ручная запись: добавить, поправить сумму, удалить — изменения переживают перезапуск")
def test_manual_revenue_lifecycle(admin, restart_panel):
    user = create_user(admin, "Ручной клиент", tg_id=6_100_001)
    added = pay.add_manual_revenue(admin, [user["id"]], 300, plan_title="Оплата наличными")
    row = added["row"]
    with allure.step("Запись создана в канале admin"):
        assert row["amount_rub"] == 300
        assert row["channel"] == "admin"
        assert row["plan_title"] == "Оплата наличными"

    admin.patch(f"{pay.SHOP}/revenue/{row['id']}", json={"amount_rub": 250})
    admin.patch(f"{pay.SHOP}/revenue/{row['id']}", json={"amount_rub": 200})
    restart_panel()
    report = pay.revenue(admin)
    with allure.step("Сумма поправлена, исходная сумма сохранена один раз"):
        stored = next(r for r in report["rows"] if r["id"] == row["id"])
        assert stored["amount_rub"] == 200
        assert stored["amount_original_rub"] == 300
        assert report["by_channel"]["admin"] == 200

    admin.delete(f"{pay.SHOP}/revenue/{row['id']}")
    restart_panel()
    with allure.step("После удаления записи нет"):
        assert all(r["id"] != row["id"] for r in pay.revenue(admin)["rows"])


@allure.story("Ручная выручка")
@allure.title("Нельзя удалить из выручки оплату клиента — только записи админа")
def test_cannot_delete_client_payment(admin, tg_user):
    user = tg_user()
    pay.webapp_payment_proof(admin, user)
    session = pay.session_for_chat(admin, user.id, "pending_admin")
    pay.admin_confirm(admin, session["id"])
    pay.session_for_chat(admin, user.id, "confirmed")
    err = admin.delete(f"{pay.SHOP}/revenue/{session['id']}", expected=400).json()
    with allure.step("Ответ only_admin_rows_deletable"):
        assert err["error"] == "only_admin_rows_deletable"


@allure.story("Ручная выручка")
@allure.title("Клиент, исключённый из выручки, не попадает в отчёт")
def test_excluded_user(admin):
    user = create_user(admin, "Свой человек", tg_id=6_100_002, exclude_from_revenue=True)
    body = pay.add_manual_revenue(admin, [user["id"]], 100, expected=400)
    with allure.step("Добавить нельзя"):
        assert body["error"] == "user_excluded_from_revenue"


@allure.story("Продление админом")
@allure.title("Кнопка «Продлить» пишет выручку и уведомление; бэкфилл из журнала не дублирует")
def test_renewal_revenue_and_backfill(admin, fake_tg, restart_panel):
    user = create_user(admin, "Продлеваемый", tg_id=6_100_003, total_gb=100)
    body = admin.post(f"/api/users/{user['id']}/renew-subscription").json()
    with allure.step("Клиент уведомлён в Telegram"):
        assert body["telegram_notified"] is True
        assert any("Подписка продлена" in c.text for c in fake_tg.sent_to(6_100_003))

    restart_panel()
    first = pay.revenue(admin)
    second = pay.revenue(admin)
    with allure.step("Одна запись продления по тарифу 100 ГБ (100 ₽), повторный отчёт не дублирует"):
        renew_rows = [r for r in first["rows"] if r["target_user_id"] == user["id"]]
        assert len(renew_rows) == 1
        assert renew_rows[0]["amount_rub"] == 100
        assert renew_rows[0]["channel"] == "admin"
        assert second["count"] == first["count"]


@allure.story("Продление админом")
@allure.title("Старое продление, известное только по журналу рассылок, попадает в выручку один раз")
def test_historical_renewal_backfilled_once(admin, restart_panel):
    user = create_user(admin, "Старый клиент", tg_id=6_100_004, total_gb=250)
    sent_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    comm.seed_log(
        admin,
        [
            comm.log_row(
                "oldrenew01",
                sent_at,
                source_label="Панель: продление подписки",
                recipients=[{"user_id": user["id"], "user_name": user["name"]}],
                sent=1,
                attempted=1,
            )
        ],
    )
    restart_panel()
    pay.revenue(admin)
    report = pay.revenue(admin)
    with allure.step("Ровно одна строка admin-renew-comm по тарифу 250 ГБ (200 ₽)"):
        rows = [r for r in report["rows"] if r["target_user_id"] == user["id"]]
        assert [r["id"] for r in rows] == [f"admin-renew-comm-oldrenew01-{user['id']}"]
        assert rows[0]["amount_rub"] == 200
