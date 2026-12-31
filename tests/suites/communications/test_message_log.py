from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import allure
import pytest

from framework.steps import communications as comm
from framework.steps import payments as pay
from framework.steps.common import create_user, tiny_png_base64

pytestmark = [pytest.mark.communications, allure.epic("Хранилище"), allure.feature("Журнал рассылок")]

PROJECT_TZ = ZoneInfo(os.environ.get("DEFAULT_TIMEZONE", "UTC"))


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


@allure.story("Рассылки из панели")
@allure.title("Рассылка выбранным клиентам: доставка, получатели и запись в журнале после перезапуска")
def test_selected_broadcast_logged(admin, fake_tg, restart_panel):
    a = create_user(admin, "Анна", tg_id=7_000_001)
    b = create_user(admin, "Борис", tg_id=7_000_002)
    create_user(admin, "Без телеграма")
    result = comm.send(
        admin,
        "selected",
        "Привет, осталось {days_before_end}",
        user_ids=[a["id"], b["id"]],
        title="Акция",
        mark_enabled=True,
        mark_text="Важно",
        buttons=["pay", "sub"],
    )
    with allure.step("Доставлено двоим"):
        assert (result["sent"], result["attempted"], result["failed"]) == (2, 2, 0)
        assert fake_tg.sent_to(7_000_001) and fake_tg.sent_to(7_000_002)
        assert fake_tg.sent_to(7_000_001)[0].text.startswith("<b>Важно</b>")

    restart_panel()
    item = comm.find(comm.history(admin), "Рассылка: выбранным клиентам")
    assert item, "рассылка должна быть в истории"
    full = comm.history_item(admin, item["id"])
    with allure.step("Запись хранит всё, что нужно для повторного просмотра"):
        assert full["mode"] == "selected"
        assert full["title"] == "Акция"
        assert full["mark_enabled"] is True and full["mark_text"] == "Важно"
        assert full["buttons"] == ["pay", "sub"]
        assert sorted(full["user_ids"]) == sorted([a["id"], b["id"]])
        assert sorted(r["user_name"] for r in full["recipients"]) == ["Анна", "Борис"]
        assert (full["sent"], full["attempted"], full["failed"]) == (2, 2, 0)
        assert full["automatic"] is False


@allure.story("Рассылки из панели")
@allure.title("Клиент заблокировал бота: ошибка учтена в журнале")
def test_blocked_recipient_counted(admin, fake_tg):
    a = create_user(admin, "Активный", tg_id=7_000_011)
    b = create_user(admin, "Заблокировал", tg_id=7_000_012)
    fake_tg.blocked_chats.add(7_000_012)
    result = comm.send(admin, "selected", "Новости", user_ids=[a["id"], b["id"]])
    with allure.step("Один доставлен, один с ошибкой"):
        assert (result["sent"], result["failed"]) == (1, 1)
    item = comm.find(comm.history(admin), "Рассылка: выбранным клиентам")
    with allure.step("Журнал хранит счётчики"):
        assert (item["sent"], item["attempted"], item["failed"]) == (1, 2, 1)


@allure.story("Рассылки из панели")
@allure.title("Рассылка с картинкой: фото сохраняется и отдаётся из истории")
def test_photo_broadcast(admin, fake_tg, restart_panel):
    user = create_user(admin, "Фото", tg_id=7_000_021)
    comm.send(admin, "single", "С картинкой", user_id=user["id"], photo_base64=tiny_png_base64(), photo_name="promo.png")
    with allure.step("Клиенту ушло фото"):
        assert fake_tg.calls("sendPhoto", chat_id=7_000_021)
    restart_panel()
    item = comm.find(comm.history(admin), "Рассылка: одному клиенту")
    with allure.step("История помнит фото и отдаёт его"):
        assert item["has_photo"] is True
        photo = admin.get(f"{comm.BASE}/history/{item['id']}/photo")
        assert photo.headers["Content-Type"].startswith("image/")
        assert len(photo.content) > 0


@allure.story("Рассылки из панели")
@allure.title("Удаление записи истории вместе с фото")
def test_delete_history_item(admin, restart_panel):
    user = create_user(admin, "Удалить", tg_id=7_000_031)
    comm.send(admin, "single", "Удалим", user_id=user["id"], photo_base64=tiny_png_base64())
    item = comm.find(comm.history(admin), "Рассылка: одному клиенту")
    comm.delete_history_item(admin, item["id"])
    restart_panel()
    with allure.step("Записи нет, повторное удаление — 404"):
        comm.history_item(admin, item["id"], expected=404)
        comm.delete_history_item(admin, item["id"], expected=404)
        admin.get(f"{comm.BASE}/history/{item['id']}/photo", expected=404)


@allure.story("Автоматические сообщения")
@allure.title("Подтверждение оплаты пишет автосообщение в журнал")
def test_payment_confirmation_logged(admin, tg_user, restart_panel):
    user = tg_user()
    pay.webapp_payment_proof(admin, user)
    session = pay.session_for_chat(admin, user.id, "pending_admin")
    pay.admin_confirm(admin, session["id"])
    pay.session_for_chat(admin, user.id, "confirmed")
    restart_panel()
    item = comm.find(comm.history(admin), "Авто: оплата подтверждена")
    with allure.step("Автосообщение в журнале"):
        assert item and item["automatic"] is True
        assert item["sent"] == 1


@allure.story("Фильтры")
@allure.title("Фильтры истории: только ручные рассылки и диапазон дат")
def test_history_filters(admin):
    now = datetime.now(timezone.utc)
    comm.seed_log(
        admin,
        [
            comm.log_row("manual01", _iso(now), mode="global"),
            comm.log_row("auto0001", _iso(now - timedelta(minutes=1)), source_label="Авто: мало трафика", automatic=True),
            comm.log_row("card0001", _iso(now - timedelta(minutes=2)), source_label="Карточка клиента"),
            comm.log_row("old00001", _iso(now - timedelta(days=40)), mode="global"),
        ],
    )
    with allure.step("Все записи — от новых к старым"):
        assert [i["id"] for i in comm.history(admin)] == ["manual01", "auto0001", "card0001", "old00001"]
    with allure.step("manual=1 — только рассылки панели"):
        assert [i["id"] for i in comm.history(admin, manual=1)] == ["manual01", "old00001"]
    with allure.step("Диапазон дат отсекает старую запись"):
        local_now = now.astimezone(PROJECT_TZ)
        today = local_now.strftime("%Y-%m-%d")
        week_ago = (local_now - timedelta(days=7)).strftime("%Y-%m-%d")
        ids = [i["id"] for i in comm.history(admin, **{"from": week_ago, "to": today})]
        assert "old00001" not in ids and "manual01" in ids
    with allure.step("limit ограничивает выдачу"):
        assert len(comm.history(admin, limit=2)) == 2


@allure.story("Хранение")
@allure.title("Журнал хранит не больше 2000 записей — новая вытесняет самую старую")
@pytest.mark.slow
def test_log_capped(admin):
    base = datetime(2026, 1, 1, tzinfo=timezone.utc)
    rows = [comm.log_row(f"seed{i:05d}", _iso(base + timedelta(minutes=2000 - i))) for i in range(2000)]
    comm.seed_log(admin, rows)
    user = create_user(admin, "Лимит", tg_id=7_000_041)
    comm.send(admin, "single", "Новая", user_id=user["id"])
    items = comm.history(admin, limit=5000)
    with allure.step("2000 записей, новая первая, самая старая вытеснена"):
        assert len(items) == 2000
        assert items[0]["source_label"] == "Рассылка: одному клиенту"
        assert all(i["id"] != "seed01999" for i in items)


@allure.story("Совместимость")
@allure.title("Документ в формате прода читается, битые записи отбрасываются")
def test_legacy_document(admin, restart_panel):
    now = datetime.now(timezone.utc)
    comm.seed_log(
        admin,
        [
            comm.log_row("legacy01", _iso(now), automatic=1, buttons=["pay", "bogus"], user_ids=[3, "3", -1],
                         recipients=[{"user_id": "5", "user_name": "Вика"}, {"user_id": 6}]),
            {"id": "", "source_label": "x", "text": "x"},
            {"id": "nolabel1", "text": "x"},
        ],
    )
    restart_panel()
    items = comm.history(admin)
    with allure.step("Осталась одна нормализованная запись"):
        assert [i["id"] for i in items] == ["legacy01"]
        row = items[0]
        assert row["automatic"] is True
        assert row["buttons"] == ["pay"]
        assert row["user_ids"] == [3]
        assert row["recipients"] == [{"user_id": 5, "user_name": "Вика"}]
