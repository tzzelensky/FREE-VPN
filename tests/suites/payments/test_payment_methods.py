from __future__ import annotations

from typing import Any, Dict, List

import allure
import pytest

from framework.fake_telegram import TgCall
from framework.fake_telegram import FakeTelegram
from framework.steps import payments as pay
from framework.steps.common import wait_for

pytestmark = [pytest.mark.payments, allure.epic("Оплата"), allure.feature("Способы оплаты")]

TBANK = "https://www.tbank.ru/cf/qa-pay"
SBER = "https://messenger.online.sberbank.ru/sl/qa-pay"
QR = "https://qr.nspk.ru/AS1A0000QA?type=02&bank=100000000004"


def _buttons(call: TgCall) -> List[Dict[str, Any]]:
    markup = call.payload.get("reply_markup") or {}
    return [b for row in markup.get("inline_keyboard", []) for b in row]


def _payment_message(fake_tg: FakeTelegram, chat_id: int) -> TgCall:
    return wait_for(
        "сообщение с инструкцией по оплате",
        lambda: next(
            (c for c in reversed(fake_tg.sent_to(chat_id)) if c.method == "sendMessage" and "Выбрано:" in c.text),
            None,
        ),
    )


@allure.story("Флаг выключен")
@allure.title("После раскатки бот показывает одну ссылку на оплату, как раньше")
def test_methods_disabled_keeps_old_link(admin, fake_tg, tg_user):
    pay.set_payment_methods(admin, TBANK, enabled=False, sber_url=SBER, qr_url=QR)
    user = tg_user()
    pay.bot_choose_plan(admin, user, plan_id=1)
    msg = _payment_message(fake_tg, user.id)
    with allure.step("В тексте «Ссылка для оплаты», кнопок банков нет"):
        assert "Ссылка для оплаты" in msg.text
        assert TBANK in msg.text
        assert "Выберите способ оплаты" not in msg.text
        assert [b.get("callback_data") for b in _buttons(msg)] == ["home"]


@allure.story("Флаг включён")
@allure.title("Бот предлагает выбрать T-Банк, Сбер или QR-code; QR приходит фото со ссылкой")
def test_methods_enabled_bot_flow(admin, fake_tg, tg_user):
    saved = pay.set_payment_methods(admin, TBANK, enabled=True, sber_url=SBER, qr_url=QR)
    with allure.step("Настройки сохранились"):
        assert saved["payment_methods"] == {
            "enabled": True,
            "sber_url": SBER,
            "qr_url": QR,
            "tbank_enabled": True,
            "sber_enabled": True,
            "qr_enabled": True,
            "custom": [],
        }

    user = tg_user()
    pay.bot_choose_plan(admin, user, plan_id=2)
    msg = _payment_message(fake_tg, user.id)
    buttons = _buttons(msg)
    with allure.step("Под сообщением кнопки способов оплаты"):
        assert "Выберите способ оплаты" in msg.text
        assert "Ссылка для оплаты" not in msg.text
        assert next(b for b in buttons if "T-Банк" in b["text"])["url"] == TBANK
        assert next(b for b in buttons if "Сбер" in b["text"])["url"] == SBER
        assert next(b for b in buttons if "QR-code" in b["text"])["callback_data"] == "payqr"

    pay.bot_pay_qr(admin, user)
    photo = wait_for(
        "фото QR-кода клиенту",
        lambda: next((c for c in fake_tg.sent_to(user.id) if c.method == "sendPhoto"), None),
    )
    with allure.step("Фото с QR-кодом, ссылка в подписи и кнопка «Открыть ссылку»"):
        assert photo.files == ["photo"]
        assert "Оплата по QR-коду" in photo.text
        assert QR.replace("&", "&amp;") in photo.text
        assert _buttons(photo)[0]["url"] == QR


@allure.story("Флаг включён")
@allure.title("Способы без ссылки клиенту не показываются")
def test_methods_enabled_hides_unconfigured(admin, fake_tg, tg_user):
    pay.set_payment_methods(admin, TBANK, enabled=True)
    user = tg_user()
    pay.bot_choose_plan(admin, user, plan_id=1)
    msg = _payment_message(fake_tg, user.id)
    with allure.step("Есть только T-Банк и «В меню»"):
        assert [b.get("url") or b.get("callback_data") for b in _buttons(msg)] == [TBANK, "home"]


@allure.story("Флаг включён")
@allure.title("Выключенный в админке Сбер клиенту не показывается")
def test_disabled_method_hidden(admin, fake_tg, tg_user):
    pay.set_payment_methods(admin, TBANK, enabled=True, sber_url=SBER, qr_url=QR, sber_enabled=False)
    user = tg_user()
    pay.bot_choose_plan(admin, user, plan_id=1)
    msg = _payment_message(fake_tg, user.id)
    with allure.step("Кнопки: T-Банк, QR-code и «В меню» — без Сбера"):
        assert [b.get("url") or b.get("callback_data") for b in _buttons(msg)] == [TBANK, "payqr", "home"]
        assert not any("Сбер" in b["text"] for b in _buttons(msg))


@allure.story("Свои способы")
@allure.title("Свой способ-ссылка и свой QR-способ появляются в боте под своими названиями")
def test_custom_methods_bot_flow(admin, fake_tg, tg_user):
    yoo = "https://yoomoney.ru/to/4100000000qa"
    sbp = "https://qr.nspk.ru/BD2B0000QA?type=01&bank=100000000111"
    saved = pay.set_payment_methods(
        admin,
        TBANK,
        enabled=True,
        custom=[
            {"id": "cyooqa", "label": "ЮMoney", "kind": "link", "url": yoo, "enabled": True},
            {"id": "csbpqa", "label": "СБП", "kind": "qr", "url": sbp, "enabled": True},
            {"id": "coffqa", "label": "Скрытый", "kind": "link", "url": yoo, "enabled": False},
        ],
    )
    with allure.step("Свои способы сохранились в настройках"):
        assert [c["label"] for c in saved["payment_methods"]["custom"]] == ["ЮMoney", "СБП", "Скрытый"]

    user = tg_user()
    pay.bot_choose_plan(admin, user, plan_id=1)
    msg = _payment_message(fake_tg, user.id)
    buttons = _buttons(msg)
    with allure.step("ЮMoney — ссылка, СБП — QR-колбэк, скрытого способа нет"):
        assert next(b for b in buttons if b["text"] == "🔗 ЮMoney")["url"] == yoo
        assert next(b for b in buttons if b["text"] == "📷 СБП")["callback_data"] == "payqr:csbpqa"
        assert not any("Скрытый" in b["text"] for b in buttons)

    pay.bot_pay_qr(admin, user, "csbpqa")
    photo = wait_for(
        "фото QR-кода СБП клиенту",
        lambda: next((c for c in fake_tg.sent_to(user.id) if c.method == "sendPhoto"), None),
    )
    with allure.step("Фото QR со своим названием и ссылкой"):
        assert "Оплата: СБП" in photo.text
        assert sbp.replace("&", "&amp;") in photo.text
        assert _buttons(photo)[0]["url"] == sbp


@allure.story("Свои способы")
@allure.title("Оплата по номеру телефона: кнопка в боте, номер и копирование")
def test_phone_method_bot_flow(admin, fake_tg, tg_user):
    saved = pay.set_payment_methods(
        admin,
        TBANK,
        enabled=True,
        custom=[{"id": "cphoneqa", "label": "По номеру", "kind": "phone", "phone": "8 (999) 123-45-67", "note": "Т-Банк · Иван И."}],
    )
    with allure.step("Номер нормализован при сохранении"):
        assert saved["payment_methods"]["custom"][0]["phone"] == "+79991234567"

    user = tg_user()
    pay.bot_choose_plan(admin, user, plan_id=1)
    msg = _payment_message(fake_tg, user.id)
    with allure.step("Под сообщением кнопка «📱 По номеру»"):
        assert next(b for b in _buttons(msg) if b["text"] == "📱 По номеру")["callback_data"] == "payphone:cphoneqa"

    pay.bot_pay_phone(admin, user, "cphoneqa")
    phone_msg = wait_for(
        "сообщение с номером телефона",
        lambda: next((c for c in reversed(fake_tg.sent_to(user.id)) if "Переведите сумму по номеру" in c.text), None),
    )
    with allure.step("Номер в красивом виде, получатель и кнопка «Скопировать номер»"):
        assert "+7 999 123-45-67" in phone_msg.text
        assert "Т-Банк · Иван И." in phone_msg.text
        assert _buttons(phone_msg)[0]["copy_text"] == {"text": "+79991234567"}
