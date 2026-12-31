from __future__ import annotations

import json
from typing import Callable

import allure
import pytest

from framework.api import ApiClient
from framework.panel import BOT_TOKEN
from framework.steps import stores as st
from framework.steps.common import create_user

pytestmark = [pytest.mark.stores, allure.epic("Хранилище"), allure.feature("Документы")]



@allure.story("Все документы")
@allure.title("Документы-образцы читаются панелью и переживают рестарт без изменений")
def test_seeded_documents_survive_restart(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed_all(admin)
    before = st.snapshot(admin)
    with allure.step("Панель увидела образцы"):
        assert [j["id"] for j in before["scheduled"]] == ["job-pending"]
        assert before["feedback"]["total"] == 2
        assert before["surveys"]["list"][0]["title"] == "Качество связи"
        assert [k["name"] for k in before["vault"]["payload"]["keys"]] == ["Рига", "Москва"]
        assert [p["id"] for p in before["devices"]["purchases"]] == ["p-2", "p-1"]
        assert before["gift"]["prizes"][0]["weight"] == 3
        assert before["triggers"]["stats"]["welcome_series"]["s0"]["sent"] == 1
        assert before["settings"]["auto"]["traffic"]["low_gb_threshold"] == 7
    restart_panel()
    after = st.snapshot(admin)
    with allure.step("После рестарта панель показывает то же самое"):
        for key in before:
            assert after[key] == before[key], key


@allure.story("Отложенные рассылки")
@allure.title("Новая отложенная рассылка и отмена сохраняются после рестарта")
def test_scheduled_mailings(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "scheduled_mailings", st.scheduled_doc())
    job = admin.post("/api/communications/send", json={"mode": "global", "text": "Через неделю", "send_at": st.iso(7)}).json()
    assert job["scheduled"] is True
    admin.delete("/api/communications/scheduled/job-pending")
    restart_panel()
    with allure.step("В очереди только новая рассылка"):
        assert [j["id"] for j in st.scheduled_view(admin)] == [job["id"]]


@allure.story("Отзывы о тестовой подписке")
@allure.title("Настройки опроса меняются, журнал событий не теряется")
def test_test_feedback(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "test_feedback_store", st.feedback_doc())
    admin.put("/api/test-feedback/settings", json={"follow_up_text": "Расскажите подробнее", "follow_up_scores": [1, 2, 3]})
    restart_panel()
    view = st.feedback_view(admin)
    with allure.step("Настройки сохранены, события на месте"):
        assert view["settings"]["follow_up_text"] == "Расскажите подробнее"
        assert view["settings"]["follow_up_scores"] == [1, 2, 3]
        assert {e["id"] for e in view["events"]} == {"fb-1", "fb-2"}
        fb1 = next(e for e in view["events"] if e["id"] == "fb-1")
        assert fb1["tg_id"] == str(st.TG_BIG) and fb1["expiry_time"] == st.MS


@allure.story("Опросы")
@allure.title("Черновик опроса создаётся и удаляется, разосланный опрос и ответы остаются")
def test_surveys(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "surveys_store", st.surveys_doc())
    user = create_user(admin, "Опрашиваемый", tg_id=7_200_001)
    draft = admin.post(
        "/api/communications/surveys",
        json={"title": "Черновик", "message_text": "Вопрос", "mode": "selected", "user_ids": [user["id"]]},
    ).json()["survey"]
    with allure.step("Черновику выдан следующий номер"):
        assert draft["id"] == 2 and draft["status"] == "draft"
    restart_panel()
    assert sorted(s["id"] for s in st.surveys_view(admin)["list"]) == [1, 2]
    admin.delete(f"/api/communications/surveys/{draft['id']}")
    restart_panel()
    view = st.surveys_view(admin)
    with allure.step("Остался разосланный опрос с ответом"):
        assert [s["id"] for s in view["list"]] == [1]
        detail = view["details"][1]
        assert detail["report"]["answered"] == 1 and detail["report"]["send_failed"] == 1
        assert detail["stats"]["distribution"]["4"] == 1
        assert {r["status"] for r in detail["recipients"]} == {"answered", "failed"}


@allure.story("Конфиг-хранилище")
@allure.title("Ключи, группы и настройки проверок сохраняются; история проверок не теряется")
def test_config_vault(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "config_vault", st.vault_doc())
    key = admin.post("/api/config-vault", expected=201, json={"name": "Таллин", "raw_uri": st.VLESS.format(host="203.0.113.3", name="tll")}).json()["key"]
    with allure.step("Новому ключу выдан следующий номер"):
        assert key["id"] == 3
    admin.post("/api/config-vault/groups", expected=201, json={"name": "Резерв", "key_ids": [key["id"], 2]})
    admin.patch("/api/config-vault/settings", json={"interval_minutes": 45})
    restart_panel()
    with allure.step("История проверок Москвы на месте, новые сверху"):
        assert [c["id"] for c in st.vault_view(admin)["checks"][1]["checks"]] == [2, 1]
    admin.delete("/api/config-vault/1")
    restart_panel()
    view = st.vault_view(admin)
    with allure.step("Москва удалена вместе с проверками и пустой группой; Рига и Таллин в «Резерве»"):
        assert sorted(k["name"] for k in view["payload"]["keys"]) == ["Рига", "Таллин"]
        assert [g["name"] for g in view["payload"]["groups"]] == ["Резерв"]
        assert view["payload"]["settings"]["interval_minutes"] == 45
        assert all(c["checks"] == [] for c in view["checks"].values())


@allure.story("Лимит устройств")
@allure.title("Настройки лимита сохраняются, покупки и журнал остаются в прежнем порядке")
def test_device_limit(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "device_limit_store", st.devices_doc())
    admin.put("/api/device-limit/settings", json={"default_slots": 4, "purchase_price_rub": 149})
    restart_panel()
    view = st.devices_view(admin)
    with allure.step("Настройки новые, покупки и события на месте"):
        assert view["settings"]["default_slots"] == 4 and view["settings"]["purchase_price_rub"] == 149
        assert [p["id"] for p in view["purchases"]] == ["p-2", "p-1"]
        assert view["purchases"][0]["expires_at"] == st.MS
        assert [e["id"] for e in view["events"]] == ["e-2", "e-1"]


@allure.story("Ежедневный подарок")
@allure.title("Призы, расписание и настройки меняются; выдачи и журнал не теряются")
def test_daily_gift(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "daily_gift_store", st.gift_doc())
    prize = admin.post("/api/daily-gift/prizes", json={"title": "3 дня", "type": "days", "value": "3", "weight": 2}).json()
    admin.post("/api/daily-gift/schedules", json={"day_key": "2027-01-01", "prize_id": prize["id"]})
    admin.put("/api/daily-gift/config", json={**st.gift_view(admin)["config"], "enabled": False})
    admin.delete("/api/daily-gift/prizes/prize-gb")
    restart_panel()
    view = st.gift_view(admin)
    with allure.step("Остался новый приз со своим днём, подарок выключен, выдача видна"):
        assert [p["id"] for p in view["prizes"]] == [prize["id"]]
        assert view["schedules"] == [{"day_key": "2027-01-01", "prize_id": prize["id"]}]
        assert view["config"]["enabled"] is False
        assert [c["id"] for c in view["claims"]] == ["claim-1"]
        assert view["claims"][0]["tg_user_id"] == st.TG_BIG
        assert view["reminders_count"] == 1


@allure.story("Триггерные рассылки")
@allure.title("Изменение цепочки сохраняется, статистика и очередь остаются")
def test_trigger_mailings(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "trigger_mailings_store", st.triggers_doc(st.triggers_view(admin)["config"]))
    camp = next(c for c in st.triggers_view(admin)["config"]["campaigns"] if c["id"] == "welcome_series")
    admin.patch("/api/communications/trigger-mailings/campaigns/welcome_series", json={"enabled": not camp["enabled"]})
    restart_panel()
    view = st.triggers_view(admin)
    with allure.step("Цепочка переключена, статистика не сбросилась"):
        camp2 = next(c for c in view["config"]["campaigns"] if c["id"] == "welcome_series")
        assert camp2["enabled"] is (not camp["enabled"])
        assert view["stats"]["welcome_series"]["s0"]["sent"] == 1


@allure.story("История триггеров, AI-логи, секреты")
@allure.title("Файловые сторы читаются после рестарта; секреты отдаются маской; очистка AI-логов сохраняется")
def test_file_stores(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "trigger_mailings_history", st.trigger_history_doc())
    st.seed(admin, "ai_chat_logs", st.ai_logs_doc())
    st.seed(admin, "panel_secrets", st.secrets_doc(BOT_TOKEN))
    before = st.files_view(admin)
    with allure.step("Панель увидела образцы, токен бота — только маской"):
        assert [h["id"] for h in before["history"]] == ["th-2", "log-1"]
        assert [e["id"] for e in before["ai_logs"]] == ["ai-2", "ai-1"]
        assert before["gemini"] == {"geminiApiKey": st.GEMINI_KEY}
        assert before["bot"] and BOT_TOKEN not in before["bot"]
    restart_panel()
    with allure.step("После рестарта всё то же"):
        assert st.files_view(admin) == before
    admin.delete("/api/settings/ai-logs")
    restart_panel()
    with allure.step("Очистка AI-логов пережила рестарт"):
        assert st.files_view(admin)["ai_logs"] == []


@allure.story("Белый список")
@allure.title("Настройки, продажа, инструкция и покупки белого списка сохраняются после рестарта")
def test_whitelist_vault(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "whitelist_vault", st.whitelist_doc())
    before = st.whitelist_view(admin)
    restart_panel()
    with allure.step("После рестарта панель показывает то же самое"):
        assert st.whitelist_view(admin) == before
    admin.patch("/api/whitelist-vault/settings", json={"interval_minutes": 45})
    admin.patch("/api/whitelist-vault/purchase-settings", json={"price_rub": 399})
    admin.patch("/api/whitelist-vault/instruction", json={"title": "Обновлённая инструкция БС"})
    restart_panel()
    view = st.whitelist_view(admin)
    with allure.step("Интервал 45, цена 399, заголовок инструкции и покупка на месте"):
        assert view["settings"]["settings"]["interval_minutes"] == 45
        assert view["settings"]["settings"]["purchase"]["price_rub"] == 399
        assert view["settings"]["settings"]["instruction"]["title"] == "Обновлённая инструкция БС"
        assert [p["id"] for p in view["purchases"]] == ["wlp-1"]


@allure.story("Ядро: клиенты, серверы, игры")
@allure.title("Клиенты, серверы, промокоды, рефералы и рулетка переживают рестарт; подписки не меняются")
def test_data_core(admin: ApiClient, restart_panel: Callable[[], None]):
    filled = st.fill_data(admin)
    before = st.data_view(admin)
    subs = st.subscriptions(admin, filled["users"])
    with allure.step("Подписки отдаются"):
        assert all(s["status"] == 200 and s["body"] for s in subs.values()), subs
    restart_panel()
    with allure.step("После рестарта данные и подписки те же"):
        changed = st.diff(before, st.data_view(admin))
        assert changed == [], "\n".join(changed)
        assert st.subscriptions(admin, filled["users"]) == subs
    admin.patch(f"/api/promo-codes/{filled['promo']['id']}", json={"active": False})
    restart_panel()
    with allure.step("Выключенный промокод остался выключенным"):
        assert [p["status"] for p in st.data_view(admin)["promos"]] == ["inactive"]


@allure.story("Настройки панели и авто-рассылки")
@allure.title("Настройки панели и авто-рассылок сохраняются в app_settings")
def test_panel_settings(admin: ApiClient, restart_panel: Callable[[], None]):
    st.seed(admin, "panel_settings", st.panel_settings_doc())
    st.seed(admin, "auto_communications", st.auto_comm_doc())
    admin.patch("/api/settings", json={"settings": {"ui": {"timezone": "Asia/Tokyo"}}})
    auto = st.settings_view(admin)["auto"]
    admin.put("/api/communications/auto-broadcasts", json={**auto, "expiry": {**auto["expiry"], "days_before": 5}})
    restart_panel()
    view = st.settings_view(admin)
    with allure.step("Часовой пояс и «за 5 дней» сохранились, остальное как в образце"):
        assert view["panel"]["settings"]["ui"]["timezone"] == "Asia/Tokyo"
        assert view["panel"]["settings"]["ui"]["accentColor"] == "#22aa66"
        assert view["auto"]["expiry"]["days_before"] == 5
        assert view["auto"]["traffic"]["low_gb_threshold"] == 7
