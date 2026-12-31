from __future__ import annotations

import allure
import pytest

from framework.steps import reality as rs

pytestmark = [pytest.mark.servers, allure.epic("Серверы"), allure.feature("Подбор Reality SNI")]

NODE_IP = "192.0.2.10"

NEIGHBOURS = rs.scan_csv(
    rs.csv_row("192.0.2.30", "shop.example.nl", curve="X25519MLKEM768"),
    rs.csv_row("192.0.2.31", "fast-vpn.example.net"),
    rs.csv_row(NODE_IP, "self.example.org"),
    rs.csv_row("192.0.2.32", "legacy.example.org", tls="TLS 1.2", curve="P-256"),
    rs.csv_row("192.0.2.33", "news.example.com"),
)


@allure.story("Сканирование")
@allure.title("Скан /24 с ноды: прогресс, кандидаты без VPN-имён и своего IP, лучшие сверху")
def test_scan_lists_filtered_candidates(admin):
    server_id = rs.create_reality_server(admin, host=NODE_IP)
    rs.configure_remote(admin, node_ip=NODE_IP, csv=NEIGHBOURS, running_polls=1)

    started = rs.start_scan(admin, server_id, threads=3, timeout_sec=5)
    with allure.step("Задание запущено по подсети ноды"):
        assert started["job"]["status"] == "running"
        assert started["job"]["cidr"] == "192.0.2.0/24"
        assert started["job"]["total"] == 256
        call = rs.remote_calls(admin, "start")[0]
        assert (call["args"]["threads"], call["args"]["timeout_sec"]) == (3, 5)

    mid = rs.get_scan(admin, server_id)
    with allure.step("Пока идёт — виден прогресс"):
        assert mid["job"]["status"] == "running"
        assert mid["job"]["progress"] == 128

    done = rs.get_scan(admin, server_id)
    with allure.step("Готово: годные кандидаты первыми, отсеянные помечены"):
        assert done["job"]["status"] == "done"
        by = {c["domain"]: c for c in done["candidates"]}
        assert set(by) == {"shop.example.nl", "fast-vpn.example.net", "self.example.org", "legacy.example.org", "news.example.com"}
        usable = [c["domain"] for c in done["candidates"] if c["usable"]]
        assert usable == ["shop.example.nl", "news.example.com"]
        assert [c["domain"] for c in done["candidates"][:2]] == usable
        assert "vpn_like" in by["fast-vpn.example.net"]["flags"]
        assert "own_ip" in by["self.example.org"]["flags"]
        assert "not_tls13" in by["legacy.example.org"]["flags"]


@allure.story("Сканирование")
@allure.title("Второе сканирование отклоняется, пока идёт первое и 30 минут после него")
def test_scan_single_job_and_cooldown(admin):
    server_id = rs.create_reality_server(admin, host=NODE_IP)
    rs.configure_remote(admin, csv=NEIGHBOURS, running_polls=2)
    rs.start_scan(admin, server_id)
    busy = rs.start_scan(admin, server_id, expected=409)
    with allure.step("Пока идёт — 409 scan_running"):
        assert busy["error"] == "scan_running"
    rs.get_scan(admin, server_id)
    rs.get_scan(admin, server_id)
    assert rs.get_scan(admin, server_id)["job"]["status"] == "done"
    pause = rs.start_scan(admin, server_id, expected=429)
    with allure.step("После завершения — пауза с временем следующего запуска"):
        assert pause["error"] == "scan_cooldown"
        assert pause["retry_at"]
        assert rs.get_scan(admin, server_id)["cooldown_until"] == pause["retry_at"]
        assert len(rs.remote_calls(admin, "start")) == 1


@allure.story("Сканирование")
@allure.title("Отмена останавливает процесс на ноде, паузы после отмены нет")
def test_cancel_scan(admin):
    server_id = rs.create_reality_server(admin, host=NODE_IP)
    rs.configure_remote(admin, csv=NEIGHBOURS, running_polls=5)
    rs.start_scan(admin, server_id)
    cancelled = rs.cancel_scan(admin, server_id)
    with allure.step("Задание отменено, команда остановки ушла на ноду"):
        assert cancelled["job"]["status"] == "cancelled"
        assert cancelled["cooldown_until"] is None
        assert len(rs.remote_calls(admin, "cancel")) == 1
    again = rs.cancel_scan(admin, server_id, expected=409)
    assert again["error"] == "no_running_scan"
    rs.start_scan(admin, server_id)


@allure.story("Сканирование")
@allure.title("Сканер упал на ноде — задание в ошибке с хвостом лога")
def test_scan_failure(admin):
    server_id = rs.create_reality_server(admin, host=NODE_IP)
    rs.configure_remote(admin, exit_code=2)
    rs.start_scan(admin, server_id)
    failed = rs.get_scan(admin, server_id)
    with allure.step("Статус failed, код выхода в тексте ошибки"):
        assert failed["job"]["status"] == "failed"
        assert "кодом 2" in failed["job"]["error"]
        assert failed["cooldown_until"] is None
    rs.configure_remote(admin, start_error="ssh: connection refused")
    err = rs.start_scan(admin, server_id, expected=502)
    assert err["error"] == "scan_start_failed"


@allure.story("CSV")
@allure.title("CSV, снятый вне панели, даёт тот же список кандидатов")
def test_upload_csv(admin):
    server_id = rs.create_reality_server(admin, host=NODE_IP)
    scan = rs.upload_csv(admin, server_id, NEIGHBOURS)
    with allure.step("Задание типа csv, кандидаты разобраны, сканер на ноде не запускался"):
        assert scan["job"]["source"] == "csv"
        assert scan["job"]["status"] == "done"
        assert len(scan["candidates"]) == 5
        assert "own_ip" in next(c for c in scan["candidates"] if c["domain"] == "self.example.org")["flags"]
        assert rs.remote_calls(admin, "start") == []
    bad = rs.upload_csv(admin, server_id, "hello,world\n1,2\n", expected=400)
    assert bad["error"] == "bad_csv"
    empty = rs.upload_csv(admin, server_id, rs.scan_csv(), expected=400)
    assert empty["error"] == "empty_csv"


@allure.story("Проверка")
@allure.title("Проверка кандидата с ноды: годный и негодный")
def test_verify_candidate(admin):
    server_id = rs.create_reality_server(admin, host=NODE_IP)
    rs.upload_csv(admin, server_id, NEIGHBOURS)
    rs.configure_remote(admin, verify_outputs={"news.example.com": rs.bad_verify_output("192.0.2.33")})

    good = rs.verify(admin, server_id, "192.0.2.30", "shop.example.nl")["result"]
    with allure.step("shop.example.nl: TLS 1.3, h2, сертификат валиден, HTTP 200"):
        assert good["ok"] is True
        assert (good["tls13"], good["h2"], good["cert_valid"], good["http_code"]) == (True, True, True, 200)
        assert good["dns_matches"] is True

    bad = rs.verify(admin, server_id, "192.0.2.33", "news.example.com")
    with allure.step("news.example.com: проблемы перечислены, результат сохранён в состоянии"):
        assert bad["result"]["ok"] is False
        assert "нет TLS 1.3" in bad["result"]["problems"]
        assert set(bad["scan"]["verified"]) == {"shop.example.nl", "news.example.com"}
        assert bad["scan"]["candidates"][0]["domain"] == "shop.example.nl"

    with allure.step("Некорректные цели отклоняются"):
        assert rs.verify(admin, server_id, "not-ip", "a.example.com", expected=400)["error"] == "bad_ip"
        assert rs.verify(admin, server_id, "192.0.2.30", "*.example.com", expected=400)["error"] == "bad_domain"


@allure.story("Применение")
@allure.title("Применение SNI меняет настройки подписки, откат возвращает прежний")
def test_apply_and_rollback(admin):
    server_id = rs.create_reality_server(admin, host=NODE_IP)
    original = rs.current_sni(admin, server_id)
    rs.upload_csv(admin, server_id, NEIGHBOURS)

    applied = rs.apply(admin, server_id, "shop.example.nl")
    with allure.step("Нода получила новый SNI, настройки подписки обновлены"):
        assert applied["server_apply"]["ok"] is True
        assert applied["settings"]["reality"]["server_name"] == "shop.example.nl"
        assert rs.current_sni(admin, server_id) == "shop.example.nl"
        assert applied["scan"]["previous_sni"] == original
        assert applied["scan"]["applied_sni"] == "shop.example.nl"
        assert rs.remote_calls(admin, "apply")[-1]["args"]["server_name"] == "shop.example.nl"
        assert rs.remote_calls(admin, "verify")[-1]["args"]["domain"] == "shop.example.nl"

    second = rs.apply(admin, server_id, "news.example.com")
    with allure.step("Повторное применение помнит исходный SNI"):
        assert second["scan"]["previous_sni"] == original

    back = rs.rollback(admin, server_id)
    with allure.step("Откат вернул исходный SNI"):
        assert back["settings"]["reality"]["server_name"] == original
        assert rs.current_sni(admin, server_id) == original
        assert back["scan"]["previous_sni"] is None
    assert rs.rollback(admin, server_id, expected=409)["error"] == "nothing_to_rollback"


@allure.story("Применение")
@allure.title("Негодный кандидат не применяется без force; ошибка ноды не меняет SNI")
def test_apply_guards(admin):
    server_id = rs.create_reality_server(admin, host=NODE_IP)
    original = rs.current_sni(admin, server_id)
    rs.upload_csv(admin, server_id, NEIGHBOURS)
    rs.configure_remote(admin, verify_outputs={"news.example.com": rs.bad_verify_output("192.0.2.33")})

    refused = rs.apply(admin, server_id, "news.example.com", expected=409)
    with allure.step("verify_not_ok, SNI прежний, на ноду ничего не ушло"):
        assert refused["error"] == "verify_not_ok"
        assert rs.current_sni(admin, server_id) == original
        assert rs.remote_calls(admin, "apply") == []

    forced = rs.apply(admin, server_id, "news.example.com", force=True)
    assert forced["settings"]["reality"]["server_name"] == "news.example.com"
    rs.rollback(admin, server_id)

    rs.configure_remote(admin, apply_ok=False)
    failed = rs.apply(admin, server_id, "shop.example.nl", expected=502)
    with allure.step("Нода не приняла конфиг — в панели остался прежний SNI"):
        assert failed["error"] == "apply_failed"
        assert rs.current_sni(admin, server_id) == original
        assert rs.get_scan(admin, server_id)["previous_sni"] is None


@allure.story("Хранение")
@allure.title("Идущее задание и кандидаты переживают перезапуск панели")
def test_state_survives_restart(admin, restart_panel):
    server_id = rs.create_reality_server(admin, host=NODE_IP)
    rs.configure_remote(admin, csv=NEIGHBOURS, running_polls=5)
    rs.start_scan(admin, server_id)
    restart_panel()
    rs.configure_remote(admin, csv=NEIGHBOURS)
    with allure.step("После перезапуска задание ещё «идёт» и дочитывается с ноды"):
        assert rs.get_scan(admin, server_id)["job"]["status"] == "done"
    rs.verify(admin, server_id, "192.0.2.30", "shop.example.nl")
    rs.apply(admin, server_id, "shop.example.nl")
    restart_panel()
    scan = rs.get_scan(admin, server_id)
    with allure.step("Кандидаты, проверки и применённый SNI на месте"):
        assert len(scan["candidates"]) == 5
        assert scan["verified"]["shop.example.nl"]["ok"] is True
        assert scan["applied_sni"] == "shop.example.nl"
        assert scan["current_sni"] == "shop.example.nl"
