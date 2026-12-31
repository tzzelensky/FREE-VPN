from __future__ import annotations

from typing import Any, Dict, List, Optional

import allure

from framework.api import ApiClient

CSV_HEADER = "IP,ORIGIN,TLS,ALPN,CURVE,CERT_LENGTH,CERT_SIGNATURE,CERT_PUBLICKEY,CERT_DOMAIN,CERT_ISSUER,GEO_CODE"


def csv_row(ip: str, domain: str, tls: str = "TLS 1.3", alpn: str = "h2", curve: str = "X25519") -> str:
    return f'{ip},{ip},{tls},{alpn},{curve},3,SHA256-RSA,RSA,{domain},"Let\'s Encrypt",NL'


def scan_csv(*rows: str) -> str:
    return "\n".join([CSV_HEADER, *rows]) + "\n"


def bad_verify_output(ip: str) -> str:
    return "\n".join(
        [
            "== openssl",
            "New, TLSv1.2, Cipher is ECDHE-RSA-AES128-GCM-SHA256",
            "== curl",
            "000 0 ",
            "rc=35",
            "== dns",
            ip,
        ]
    )


@allure.step("Добавить развёрнутый Reality-сервер ({host})")
def create_reality_server(admin: ApiClient, host: str = "192.0.2.10") -> int:
    body = {"name": "Amsterdam", "host": host, "reality_pbk": "qa-public-key", "reality_sid": "0123abcd"}
    return int(admin.post("/api/__test__/servers", json=body).json()["id"])


def base(server_id: int) -> str:
    return f"/api/servers/{server_id}/reality-scan"


@allure.step("Настроить фейковую ноду для сканера")
def configure_remote(admin: ApiClient, **cfg: Any) -> None:
    admin.put("/api/__test__/reality-remote", json=cfg)


@allure.step("Команды, которые панель отправила «на ноду»")
def remote_calls(admin: ApiClient, op: Optional[str] = None) -> List[Dict[str, Any]]:
    calls = admin.get("/api/__test__/reality-remote/calls").json()["calls"]
    return [c for c in calls if op is None or c["op"] == op]


@allure.step("Запустить сканирование /24 на сервере #{server_id}")
def start_scan(admin: ApiClient, server_id: int, expected: int = 200, **opts: Any) -> Dict[str, Any]:
    return admin.post(base(server_id), expected=expected, json=opts).json()


@allure.step("Опросить состояние подбора на сервере #{server_id}")
def get_scan(admin: ApiClient, server_id: int) -> Dict[str, Any]:
    return admin.get(base(server_id)).json()


@allure.step("Остановить сканирование на сервере #{server_id}")
def cancel_scan(admin: ApiClient, server_id: int, expected: int = 200) -> Dict[str, Any]:
    return admin.delete(base(server_id), expected=expected).json()


@allure.step("Загрузить CSV сканера на сервер #{server_id}")
def upload_csv(admin: ApiClient, server_id: int, csv: str, expected: int = 200) -> Dict[str, Any]:
    return admin.post(f"{base(server_id)}/upload", expected=expected, json={"csv": csv}).json()


@allure.step("Проверить кандидата {domain} ({ip})")
def verify(admin: ApiClient, server_id: int, ip: str, domain: str, expected: int = 200) -> Dict[str, Any]:
    return admin.post(f"{base(server_id)}/verify", expected=expected, json={"ip": ip, "domain": domain}).json()


@allure.step("Применить SNI {domain}")
def apply(admin: ApiClient, server_id: int, domain: str, expected: int = 200, **extra: Any) -> Dict[str, Any]:
    return admin.post(f"{base(server_id)}/apply", expected=expected, json={"domain": domain, **extra}).json()


@allure.step("Вернуть прежний SNI на сервере #{server_id}")
def rollback(admin: ApiClient, server_id: int, expected: int = 200) -> Dict[str, Any]:
    return admin.post(f"{base(server_id)}/rollback", expected=expected).json()


@allure.step("Текущий Reality SNI в настройках подписки сервера #{server_id}")
def current_sni(admin: ApiClient, server_id: int) -> str:
    return admin.get(f"/api/servers/{server_id}/subscription-settings").json()["settings"]["reality"]["server_name"]


def run_scan_to_end(admin: ApiClient, server_id: int, **opts: Any) -> Dict[str, Any]:
    start_scan(admin, server_id, **opts)
    with allure.step("Опрашивать, пока задание не завершится"):
        for _ in range(10):
            scan = get_scan(admin, server_id)
            if scan["job"]["status"] != "running":
                return scan
    raise AssertionError("сканирование не завершилось за 10 опросов")
