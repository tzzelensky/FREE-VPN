from __future__ import annotations

import allure
import pytest

from framework.panel import ADMIN_TG_ID
from framework.steps import appeals as ap
from framework.steps.common import create_user

pytestmark = [pytest.mark.appeals, allure.epic("Хранилище"), allure.feature("Обращения в поддержку")]


@pytest.fixture(autouse=True)
def appeals_enabled(admin, clean_state):
    ap.set_enabled(admin, True)


@allure.story("Полный цикл")
@allure.title("Обращение из бота: новое → в работе → закрыто ответом, клиент получает оба уведомления")
def test_bot_appeal_full_cycle(admin, fake_tg, tg_user, restart_panel):
    user = tg_user()
    ap.submit_via_bot(admin, user, ["Не работает VPN", "на айфоне"], photo_ids=["scr-1"])
    appeals = ap.by_user(ap.list_appeals(admin), user.id)
    with allure.step("Создано одно новое обращение с текстом и фото"):
        assert len(appeals) == 1
        appeal = appeals[0]
        assert appeal["status"] == "new"
        assert appeal["source"] == "bot"
        assert appeal["text"] == "Не работает VPN\nна айфоне"
        assert appeal["photo_file_ids"] == ["scr-1"]
        assert appeal["tg_username"] == user.username
        assert ap.badge(admin) == 1
        assert fake_tg.sent_to(ADMIN_TG_ID), "админ должен получить уведомление"
        assert any("Сообщение отправлено" in c.text for c in fake_tg.sent_to(user.id))

    restart_panel()
    taken = ap.take(admin, appeal["id"])["appeal"]
    with allure.step("Обращение в работе, клиент уведомлён"):
        assert taken["status"] == "in_progress"
        assert taken["taken_at"]
        assert ap.badge(admin) == 0

    restart_panel()
    closed = ap.complete(admin, appeal["id"], "Переустановите профиль", photos=1)["appeal"]
    with allure.step("Обращение закрыто, ответ и фото ответа сохранены"):
        assert closed["status"] == "closed"
        assert closed["closed_at"]
        assert closed["admin_reply_text"] == "Переустановите профиль"
        assert len(closed["admin_reply_photo_paths"]) == 1
        assert any("Переустановите профиль" in c.text for c in fake_tg.sent_to(user.id))

    restart_panel()
    stored = ap.by_user(ap.list_appeals(admin), user.id)[0]
    with allure.step("После перезапуска всё на месте, фото доступны"):
        assert stored["status"] == "closed"
        assert stored["admin_reply_text"] == "Переустановите профиль"
        assert stored["photo_count"] == 1
        user_photo = admin.get(f"{ap.BASE}/{appeal['id']}/photo/0")
        assert user_photo.headers["Content-Type"].startswith("image/")
        reply_photo = admin.get(f"{ap.BASE}/{appeal['id']}/reply-photo/0")
        assert reply_photo.headers["Content-Type"] == "image/png"


@allure.story("Мини-приложение")
@allure.title("Обращение из WebApp с фото, привязка к подписке клиента")
def test_webapp_appeal_with_photos(admin, tg_user, restart_panel):
    user = tg_user()
    client = create_user(admin, "Клиент с подпиской", tg_id=user.id)
    resp = ap.submit_via_webapp(admin, user, "Медленно работает", photos=2)
    restart_panel()
    appeal = ap.by_user(ap.list_appeals(admin), user.id)[0]
    with allure.step("Обращение из webapp, фото сохранены, клиент привязан"):
        assert appeal["id"] == resp["appeal_id"]
        assert appeal["source"] == "webapp"
        assert appeal["user_id"] == client["id"]
        assert len(appeal["photo_paths"]) == 2
        assert appeal["photo_count"] == 2
        for i in range(2):
            assert admin.get(f"{ap.BASE}/{appeal['id']}/photo/{i}").content
        admin.get(f"{ap.BASE}/{appeal['id']}/photo/2", expected=404)


@allure.story("Правила статусов")
@allure.title("Нельзя взять дважды, закрыть новое или закрыть без ответа")
def test_status_rules(admin, tg_user):
    user = tg_user()
    appeal_id = ap.submit_via_webapp(admin, user, "Вопрос")["appeal_id"]
    with allure.step("Закрыть новое нельзя"):
        assert ap.complete(admin, appeal_id, "ответ", expected=409)["error"] == "not_in_progress"
    ap.take(admin, appeal_id)
    with allure.step("Взять повторно нельзя"):
        assert ap.take(admin, appeal_id, expected=409)["error"] == "already_handled"
    with allure.step("Закрыть без текста нельзя"):
        assert ap.complete(admin, appeal_id, "", expected=400)["error"] == "reply_text_required"
    ap.complete(admin, appeal_id, "Готово")
    with allure.step("Закрытое снова не берётся"):
        assert ap.take(admin, appeal_id, expected=409)["status"] == "closed"


@allure.story("Удаление")
@allure.title("Удалённое обращение пропадает вместе с фото")
def test_delete_appeal(admin, tg_user, restart_panel):
    user = tg_user()
    appeal_id = ap.submit_via_webapp(admin, user, "Удалить меня", photos=1)["appeal_id"]
    ap.delete(admin, appeal_id)
    restart_panel()
    with allure.step("Обращения нет, фото недоступно, повторное удаление 404"):
        assert ap.by_user(ap.list_appeals(admin), user.id) == []
        admin.get(f"{ap.BASE}/{appeal_id}/photo/0", expected=404)
        ap.delete(admin, appeal_id, expected=404)
        ap.take(admin, appeal_id, expected=404)


@allure.story("Список")
@allure.title("Список обращений — от новых к старым, счётчик считает только новые")
def test_list_order_and_badge(admin, tg_user):
    users = [tg_user() for _ in range(3)]
    ids = [ap.submit_via_webapp(admin, u, f"обращение {i}")["appeal_id"] for i, u in enumerate(users)]
    ap.take(admin, ids[0])
    appeals = ap.list_appeals(admin)
    with allure.step("Порядок: последнее сверху"):
        assert [a["id"] for a in appeals] == list(reversed(ids))
    with allure.step("Новых — два"):
        assert ap.badge(admin) == 2


@allure.story("Настройки")
@allure.title("Выключенные обращения: WebApp отвечает 403, бот сообщает об отключении")
def test_disabled(admin, fake_tg, tg_user, restart_panel):
    ap.set_enabled(admin, False)
    restart_panel()
    user = tg_user()
    with allure.step("WebApp получает support_disabled"):
        assert ap.submit_via_webapp(admin, user, "Помогите", expected=403)["error"] == "support_disabled"
    ap.submit_via_bot(admin, user, ["Помогите"])
    with allure.step("Бот отвечает, что обращения отключены, обращение не создано"):
        assert any("отключены" in c.text for c in fake_tg.sent_to(user.id))
        assert ap.by_user(ap.list_appeals(admin), user.id) == []
        assert admin.get(ap.BASE).json()["config"] == {"enabled": False, "ai_first_line_enabled": False}


@allure.story("Мини-приложение")
@allure.title("Пустое обращение и неподписанный initData отклоняются")
def test_webapp_validation(admin, tg_user):
    user = tg_user()
    with allure.step("Пустой текст без фото — 400"):
        assert ap.submit_via_webapp(admin, user, "", expected=400)["error"] == "empty_appeal"
    with allure.step("Подделанная подпись — 401"):
        forged = admin.post(
            "/api/mysub/webapp/support-appeal",
            expected=401,
            json={"init_data": user.init_data().replace("hash=", "hash=00"), "text": "x"},
        ).json()
        assert forged["error"] == "tg_webapp_auth_required"
