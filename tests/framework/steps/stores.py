"""Документы, переезжающие в таблицы: наполнение напрямую и то, что о них показывает API."""
from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

import allure

from framework.api import ApiClient
from framework.steps.common import create_server, create_user

TG_BIG = 8_900_000_001
MS = 1_800_000_000_000


def iso(days: float = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


@allure.step("Записать документ {name} напрямую в хранилище")
def seed(admin: ApiClient, name: str, body: Dict[str, Any]) -> None:
    admin.put(f"/api/__test__/documents/{name}", json=body)


# --- документы-образцы: значения, которые бывают на проде (ms-время, tg id > 2^32, null, кириллица) ---


def scheduled_doc() -> Dict[str, Any]:
    return {
        "jobs": [
            {
                "id": "job-pending",
                "send_at": iso(2),
                "created_at": iso(-1),
                "status": "pending",
                "payload": {"mode": "global", "text": "Отложенная рассылка", "mark_enabled": False, "mark_text": ""},
            },
            {
                "id": "job-failed",
                "send_at": iso(-2),
                "created_at": iso(-3),
                "status": "failed",
                "error": "bot_blocked",
                "payload": {"mode": "global", "text": "Не ушла", "mark_enabled": True, "mark_text": "Важно"},
            },
        ]
    }


def feedback_doc() -> Dict[str, Any]:
    return {
        "settings": {"enabled": False, "survey_text": "Как вам тест?", "follow_up_scores": [1, 2], "follow_up_text": "Что не так?"},
        "events": [
            {
                "id": "fb-1",
                "user_id": 11,
                "tg_id": str(TG_BIG),
                "user_name": "Анна",
                "expiry_time": MS,
                "survey_sent_at": iso(-1),
                "survey_send_ok": True,
                "rating": 5,
                "rated_at": iso(-1),
                "follow_up_sent_at": None,
                "follow_up_send_ok": False,
            },
            {
                "id": "fb-2",
                "user_id": 12,
                "tg_id": "7100002",
                "user_name": "Борис",
                "expiry_time": MS + 1,
                "survey_sent_at": None,
                "survey_send_ok": False,
                "rating": None,
                "rated_at": None,
                "follow_up_sent_at": None,
                "follow_up_send_ok": False,
            },
        ],
    }


def surveys_doc() -> Dict[str, Any]:
    survey = {
        "id": 1,
        "title": "Качество связи",
        "message_text": "Оцените VPN",
        "photo_path": None,
        "allow_feedback": True,
        "created_at": MS,
        "created_by": "panel",
        "sent_at": MS + 1000,
        "status": "sent",
        "recipient_mode": "selected",
        "recipient_user_id": None,
        "recipient_user_ids": [11, 12],
        "recipient_segment_id": None,
        "recipients_count": 2,
        "delivered_count": 2,
        "answered_count": 1,
    }
    recipients = [
        {"id": 1, "survey_id": 1, "user_id": 11, "telegram_chat_id": TG_BIG, "status": "answered", "sent_at": MS + 1000, "error_message": None},
        {"id": 2, "survey_id": 1, "user_id": 12, "telegram_chat_id": 7_100_002, "status": "failed", "sent_at": None, "error_message": "Forbidden: bot was blocked"},
    ]
    responses = [
        {
            "id": 1,
            "survey_id": 1,
            "recipient_id": 1,
            "user_id": 11,
            "telegram_chat_id": TG_BIG,
            "rating": 4,
            "feedback_text": "Иногда медленно",
            "rating_answered_at": MS + 2000,
            "feedback_answered_at": MS + 3000,
            "created_at": MS + 2000,
            "updated_at": MS + 3000,
        }
    ]
    return {
        "next_survey_id": 2,
        "next_recipient_id": 3,
        "next_response_id": 2,
        "next_pending_id": 1,
        "surveys": [survey],
        "recipients": recipients,
        "responses": responses,
        "pending_feedback": [],
    }


VLESS = "vless://11111111-2222-3333-4444-555555555555@{host}:443?security=reality&sni=ya.ru&fp=chrome&pbk=AbCdEf&sid=ab&type=tcp#{name}"


def vault_doc() -> Dict[str, Any]:
    return {
        "next_key_id": 3,
        "next_group_id": 2,
        "next_check_id": 3,
        "keys": [
            {"id": 1, "name": "Москва", "raw_uri": VLESS.format(host="203.0.113.1", name="msk"), "group_id": 1, "last_check_status": "available", "created_at": iso(-5), "updated_at": iso(-4)},
            {"id": 2, "name": "Рига", "raw_uri": VLESS.format(host="203.0.113.2", name="riga"), "active": False, "added_to_subscriptions": True, "created_at": iso(-3), "updated_at": iso(-3)},
        ],
        "groups": [{"id": 1, "name": "Основные", "created_at": iso(-5), "updated_at": iso(-5)}],
        "checks": [
            {"id": 2, "key_id": 1, "checked_at": iso(-0.1), "attempts_total": 5, "attempts_success": 5, "attempts_failed": 0, "avg_latency_ms": 41, "min_latency_ms": 30, "max_latency_ms": 60, "status": "available", "error_message": None, "triggered_by": "auto", "notification_sent": False},
            {"id": 1, "key_id": 1, "checked_at": iso(-0.2), "attempts_total": 5, "attempts_success": 0, "attempts_failed": 5, "avg_latency_ms": None, "min_latency_ms": None, "max_latency_ms": None, "status": "unavailable", "error_message": "timeout", "triggered_by": "manual", "notification_sent": True},
        ],
        "settings": {"auto_check_enabled": False, "interval_minutes": 30, "test_url": "https://example.com/204"},
    }


def devices_doc() -> Dict[str, Any]:
    return {
        "settings": {"enabled": True, "limit_scope": "selected", "default_slots": 2, "purchase_enabled": True, "purchase_price_rub": 99.5, "updated_at": iso(-2)},
        "purchases": [
            {"id": "p-2", "user_id": 11, "subscription_id": 11, "payment_id": "pay-2", "slots_count": 1, "price_per_slot": 99.5, "amount_total": 99.5, "status": "active", "activated_at": iso(-1), "expires_at": MS, "admin_comment": "", "created_at": iso(-1), "updated_at": iso(-1)},
            {"id": "p-1", "user_id": 12, "subscription_id": 12, "payment_id": "pay-1", "slots_count": 2, "price_per_slot": 100, "amount_total": 200, "status": "expired", "activated_at": iso(-40), "expires_at": MS - 1, "admin_comment": "вручную", "created_at": iso(-40), "updated_at": iso(-10)},
        ],
        "events": [
            {"id": "e-2", "user_id": 11, "subscription_id": 11, "device_id": "dev-a", "event_type": "device_limit_reached", "message": "Лимит", "metadata_json": "{\"ip\":\"198.51.100.1\"}", "created_at": iso(-0.5)},
            {"id": "e-1", "user_id": 11, "subscription_id": 11, "device_id": "dev-b", "event_type": "device_added", "message": "Новое устройство", "metadata_json": "{}", "created_at": iso(-1)},
        ],
        "recent_sub_hits": {"11": {"ip": "198.51.100.1", "ua": "Happ/3.1", "did": "dev-a", "at": iso(-0.5)}},
    }


def gift_doc() -> Dict[str, Any]:
    prize = {
        "id": "prize-gb",
        "title": "5 ГБ",
        "type": "gb",
        "value": "5",
        "description": "Бонус",
        "active": True,
        "weight": 3,
        "valid_from": None,
        "valid_until": None,
        "max_total_claims": None,
        "max_per_user": 1,
        "claims_count": 1,
        "golden": False,
        "created_at": iso(-3),
        "updated_at": iso(-3),
    }
    claim = {
        "id": "claim-1",
        "tg_user_id": TG_BIG,
        "tg_username": "anna",
        "user_id": 11,
        "day_key": "2026-10-10",
        "prize_id": "prize-gb",
        "prize_type": "gb",
        "prize_title": "5 ГБ",
        "prize_value": "5",
        "prize_description": "Бонус",
        "prize_golden": False,
        "status": "applied",
        "error_message": None,
        "credit_mode": "direct",
        "opened_at": iso(-1),
        "applied_at": iso(-1),
    }
    return {
        "config": {"enabled": True, "selection_mode": "random"},
        "prizes": [prize],
        "schedules": [{"day_key": "2026-12-31", "prize_id": "prize-gb"}],
        "day_assignments": [{"day_key": "2026-10-10", "prize_id": "prize-gb"}],
        "claims": [claim],
        "reminders": [{"tg_user_id": TG_BIG, "enabled": True, "updated_at": iso(-1), "last_notify_day_key": None}],
        "events": [{"id": "gev-1", "tg_user_id": TG_BIG, "event": "claim", "detail": "prize-gb", "created_at": iso(-1)}],
    }


def triggers_doc(config: Dict[str, Any]) -> Dict[str, Any]:
    """config — текущие цепочки панели: без него каждое чтение подставляло бы умолчания с новым updated_at."""
    chat = str(TG_BIG)
    return {
        "config": config,
        "queue": [
            {"id": "q-1", "campaign_id": "welcome_series", "step_id": "s1", "chain_id": "c-1", "tg_chat_id": TG_BIG, "tg_user_id": TG_BIG, "scheduled_at": iso(1), "priority": 1, "meta": {"src": "start"}},
            {"id": "q-0", "campaign_id": "welcome_series", "step_id": "s0", "chain_id": "c-1", "tg_chat_id": TG_BIG, "tg_user_id": TG_BIG, "scheduled_at": iso(-1), "priority": 1, "sent_at": iso(-1)},
        ],
        "stats": {"welcome_series": {"s0": {"triggered": 1, "sent": 1, "delivered": 1, "clicks": 0, "payments": 0, "revenue_rub": 0, "payment_delay_ms_sum": 0, "payment_delay_count": 0}}},
        "user_meta": {chat: {"last_activity_at": iso(-1), "tg_username": "anna", "active_chains": {"c-1": "welcome_series"}, "fired_keys": {"inactivity:s1": iso(-2)}}},
        "sent_log": [
            {"id": "log-1", "campaign_id": "welcome_series", "step_id": "s0", "chain_id": "c-1", "tg_chat_id": TG_BIG, "tg_user_id": TG_BIG, "sent_at": iso(-1), "message_id": 501},
        ],
        "copy_refresh_version": 1,
    }


def panel_settings_doc() -> Dict[str, Any]:
    tz = os.environ.get("DEFAULT_TIMEZONE", "UTC")
    return {"ui": {"timezone": tz, "accentColor": "#22aa66"}, "telegram": {"adminIds": [str(TG_BIG)]}, "updatedAt": MS}


def auto_comm_doc() -> Dict[str, Any]:
    return {"traffic": {"enabled": False, "low_gb_threshold": 7}, "expiry": {"enabled": True, "days_before": 3}, "updated_at": iso(-1)}


DOCS = {
    "scheduled_mailings": scheduled_doc,
    "test_feedback_store": feedback_doc,
    "surveys_store": surveys_doc,
    "config_vault": vault_doc,
    "device_limit_store": devices_doc,
    "daily_gift_store": gift_doc,
    "trigger_mailings_store": triggers_doc,
    "panel_settings": panel_settings_doc,
    "auto_communications": auto_comm_doc,
}

# Таблицы новых доменов: (таблица, домен).
TABLES = {
    "scheduled_mailings": "scheduled",
    "test_feedback_events": "feedback",
    "surveys": "surveys",
    "survey_recipients": "surveys",
    "survey_responses": "surveys",
    "survey_pending_feedback": "surveys",
    "config_vault_keys": "vault",
    "config_vault_groups": "vault",
    "config_vault_checks": "vault",
    "device_slot_purchases": "devices",
    "device_limit_events": "devices",
    "device_recent_sub_hits": "devices",
    "daily_gift_prizes": "gift",
    "daily_gift_schedules": "gift",
    "daily_gift_day_assignments": "gift",
    "daily_gift_claims": "gift",
    "daily_gift_reminders": "gift",
    "daily_gift_events": "gift",
    "trigger_queue": "triggers",
    "trigger_sent_log": "triggers",
    "trigger_stats": "triggers",
    "trigger_user_meta": "triggers",
    "app_settings": "settings",
    "trigger_history": "files",
    "ai_chat_logs": "files",
    "whitelist_keys": "whitelist",
    "whitelist_groups": "whitelist",
    "whitelist_checks": "whitelist",
    "whitelist_purchases": "whitelist",
}


def seed_all(admin: ApiClient) -> None:
    for name, make in DOCS.items():
        seed(admin, name, make(triggers_view(admin)["config"]) if name == "trigger_mailings_store" else make())


# --- что показывает панель ---


def scheduled_view(admin: ApiClient) -> List[Dict[str, Any]]:
    return admin.get("/api/communications/scheduled").json()["items"]


def feedback_view(admin: ApiClient) -> Dict[str, Any]:
    events = admin.get("/api/test-feedback/events", params={"limit": 100}).json()
    return {"settings": admin.get("/api/test-feedback/settings").json()["settings"], "events": events["events"], "total": events["total"]}


def surveys_view(admin: ApiClient) -> Dict[str, Any]:
    surveys = admin.get("/api/communications/surveys").json()["surveys"]
    return {"list": surveys, "details": {s["id"]: admin.get(f"/api/communications/surveys/{s['id']}").json() for s in surveys}}


def vault_view(admin: ApiClient) -> Dict[str, Any]:
    raw = admin.get("/api/config-vault").json()
    payload = {k: v for k, v in raw.items() if k != "gemini_sync"}
    checks = {k["id"]: admin.get(f"/api/config-vault/{k['id']}/checks").json() for k in payload["keys"]}
    return {"payload": payload, "checks": checks}


def devices_view(admin: ApiClient) -> Dict[str, Any]:
    return {
        "settings": admin.get("/api/device-limit").json()["settings"],
        "purchases": admin.get("/api/device-limit/purchases").json()["purchases"],
        "events": admin.get("/api/device-limit/events").json()["events"],
    }


def gift_view(admin: ApiClient) -> Dict[str, Any]:
    return admin.get("/api/daily-gift").json()


def triggers_view(admin: ApiClient) -> Dict[str, Any]:
    return admin.get("/api/communications/trigger-mailings").json()


def settings_view(admin: ApiClient) -> Dict[str, Any]:
    return {"panel": admin.get("/api/settings").json(), "auto": admin.get("/api/communications/auto-broadcasts").json()}


# --- файловые сторы, белый список и ядро data ---


def trigger_history_doc() -> Dict[str, Any]:
    base = {"campaign_id": "welcome_series", "campaign_title": "Приветствие", "step_name": "Шаг 1", "variant_id": "v1", "has_image": False}
    return {
        "items": [
            {**base, "id": "th-2", "sent_at": iso(-0.1), "step_id": "s1", "text_preview": "Привет, Анна", "tg_chat_id": TG_BIG, "tg_user_id": TG_BIG, "user_id": 11, "user_name": "Анна", "delivered": True, "is_test": False},
            {**base, "id": "log-1", "sent_at": iso(-1), "step_id": "s0", "text_preview": "Тест", "tg_chat_id": 7_100_002, "tg_user_id": 7_100_002, "user_name": "tg:7100002", "delivered": False, "is_test": True},
        ],
        "updated_at": iso(-0.1),
    }


def ai_logs_doc() -> Dict[str, Any]:
    return {
        "entries": [
            {"id": "ai-1", "ts": MS, "chatId": TG_BIG, "tgUserId": TG_BIG, "username": "anna", "prompt": "Как подключить?", "reply": "Скачайте Happ", "ok": True, "model": "gemini-2.5-flash", "latencyMs": 812},
            {"id": "ai-2", "ts": MS + 1, "chatId": 7_100_002, "tgUserId": 7_100_002, "prompt": "?", "ok": False, "error": "quota", "model": "gemini-2.5-flash", "latencyMs": 30},
        ]
    }


GEMINI_KEY = "AIza-qa-gemini-key-0001"


def secrets_doc(bot_token: str) -> Dict[str, Any]:
    return {"botToken": bot_token, "geminiApiKey": GEMINI_KEY, "usersDayminusApiKey": "dm-qa-key"}


def whitelist_doc() -> Dict[str, Any]:
    return {
        "next_key_id": 1,
        "next_group_id": 1,
        "next_check_id": 1,
        "next_purchase_id": 2,
        "keys": [],
        "groups": [],
        "checks": [],
        "purchases": [
            {"id": "wlp-1", "user_id": 11, "user_name": "Анна", "tg_id": str(TG_BIG), "payment_id": "pay-wl-1", "amount": 150, "status": "paid", "activated_at": iso(-2), "expires_at": iso(28), "instruction_sent": True, "created_at": iso(-2), "updated_at": iso(-2)},
        ],
        "settings": {"enabled": True, "interval_minutes": 30, "test_url": "https://example.com/204", "purchase": {"sale_enabled": True, "price_rub": 150, "duration": "30_days"}},
    }


FILE_DOCS = ("trigger_mailings_history", "ai_chat_logs", "panel_secrets")


def files_view(admin: ApiClient) -> Dict[str, Any]:
    return {
        "history": admin.get("/api/communications/trigger-mailings/history", params={"limit": 100}).json()["items"],
        "ai_logs": admin.get("/api/settings/ai-logs").json()["entries"],
        "bot": admin.get("/api/settings/system").json()["telegramBotMasked"],
        "gemini": admin.get("/api/settings/gemini-api-key", expected=None).json(),
    }


def whitelist_view(admin: ApiClient) -> Dict[str, Any]:
    return {
        "payload": admin.get("/api/whitelist-vault").json(),
        "settings": admin.get("/api/whitelist-vault/settings").json(),
        "purchases": admin.get("/api/whitelist-vault/purchases").json()["purchases"],
    }


def diff(before: Any, after: Any, path: str = "") -> List[str]:
    """Пути, где значения расходятся: читаемее, чем дамп двух больших списков."""
    if isinstance(before, dict) and isinstance(after, dict):
        return [d for k in sorted(set(before) | set(after)) for d in diff(before.get(k), after.get(k), f"{path}.{k}")]
    if isinstance(before, list) and isinstance(after, list) and len(before) == len(after):
        return [d for i, (a, b) in enumerate(zip(before, after)) for d in diff(a, b, f"{path}[{i}]")]
    return [] if before == after else [f"{path}: {before!r} → {after!r}"]


def _without(rows: List[Dict[str, Any]], *keys: str) -> List[Dict[str, Any]]:
    return [{k: v for k, v in r.items() if k not in keys} for r in rows]


def users_view(admin: ApiClient) -> List[Dict[str, Any]]:
    """Клиенты без полей, которые панель сама обновляет при старте (синхронизация статистики)."""
    return _without(admin.get("/api/users").json(), "stats_synced_at", "updated_at", "device_limit_global_enabled")


def data_view(admin: ApiClient) -> Dict[str, Any]:
    """Клиенты, серверы, промокоды, рефералы, рулетка, сегменты.

    Без полей, которые панель сама обновляет при старте (синхронизация статистики) и на каждом GET сегментов.
    """
    segments = admin.get("/api/communications/segments").json()
    return {
        "users": users_view(admin),
        "servers": admin.get("/api/servers").json(),
        "promos": admin.get("/api/promo-codes").json()["promos"],
        "referral": admin.get("/api/referral-program").json(),
        "referral_history": admin.get("/api/referral-program/settings-history").json(),
        "roulette": admin.get("/api/roulette-game/settings").json(),
        "segments": _without(segments if isinstance(segments, list) else segments.get("segments", []), "updated_at", "users_count"),
    }


@allure.step("Наполнить ядро data через API: сервер, клиенты, промокод, рефералы, рулетка")
def fill_data(admin: ApiClient) -> Dict[str, Any]:
    server_id = create_server(admin)
    anna = create_user(admin, "Анна", tg_id=TG_BIG)
    boris = create_user(admin, "Борис", tg_id=7_100_002)
    promo = admin.post("/api/promo-codes", expected=201, json={"name": "Осень", "code": "autumn26", "type": "percent", "discount_percent": 15}).json()
    referral = admin.get("/api/referral-program").json()
    admin.put("/api/referral-program", json={**referral, "enabled": True, "invited_discount_percent": 25})
    admin.put("/api/roulette-game/settings", json={"active_game": "roulette", "tickets_per_purchase": 2})
    admin.get("/api/roulette-game/prizes")
    return {"server_id": server_id, "users": [anna, boris], "promo": promo}


VPN_AGENTS = ("v2rayNG/1.8.19", "Happ/3.1.0")


@allure.step("Снять тела подписок клиентов (VPN-клиенты)")
def subscriptions(admin: ApiClient, users: List[Dict[str, Any]]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for u in users:
        for ua in VPN_AGENTS:
            resp = admin.get(f"/sub/{u['sub_token']}", expected=None, headers={"User-Agent": ua})
            out[f"{u['id']}:{ua}"] = {"status": resp.status_code, "body": resp.text}
    return out


def snapshot(admin: ApiClient) -> Dict[str, Any]:
    with allure.step("Снять, что панель показывает по девяти документам"):
        return {
            "scheduled": scheduled_view(admin),
            "feedback": feedback_view(admin),
            "surveys": surveys_view(admin),
            "vault": vault_view(admin),
            "devices": devices_view(admin),
            "gift": gift_view(admin),
            "triggers": triggers_view(admin),
            "settings": settings_view(admin),
        }
