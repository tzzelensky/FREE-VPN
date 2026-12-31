"""HTTP-клиент панели: каждый запрос — allure-шаг с телом запроса и ответа во вложениях."""
from __future__ import annotations

import json
from typing import Any, Optional

import allure
import requests

MAX_ATTACH = 20_000


def _pretty(value: Any) -> str:
    try:
        text = json.dumps(value, ensure_ascii=False, indent=2)
    except (TypeError, ValueError):
        text = str(value)
    return text if len(text) <= MAX_ATTACH else text[:MAX_ATTACH] + "\n…(обрезано)"


class ApiError(AssertionError):
    pass


class ApiClient:
    def __init__(self, base_url: str, name: str = "admin") -> None:
        self.base_url = base_url.rstrip("/")
        self.name = name
        self.session = requests.Session()

    def request(self, method: str, path: str, expected: Optional[int] = 200, **kwargs: Any) -> requests.Response:
        with allure.step(f"{method} {path}"):
            if "json" in kwargs:
                allure.attach(_pretty(kwargs["json"]), "request", allure.attachment_type.JSON)
            resp = self.session.request(method, f"{self.base_url}{path}", timeout=60, **kwargs)
            ctype = resp.headers.get("Content-Type", "")
            body = _pretty(resp.json()) if "json" in ctype and resp.content else resp.text[:MAX_ATTACH]
            allure.attach(
                f"HTTP {resp.status_code}\n\n{body}",
                "response",
                allure.attachment_type.JSON if "json" in ctype else allure.attachment_type.TEXT,
            )
            if expected is not None and resp.status_code != expected:
                raise ApiError(f"{method} {path}: ждали {expected}, получили {resp.status_code}: {resp.text[:800]}")
            return resp

    def get(self, path: str, expected: Optional[int] = 200, **kw: Any) -> requests.Response:
        return self.request("GET", path, expected, **kw)

    def post(self, path: str, expected: Optional[int] = 200, **kw: Any) -> requests.Response:
        return self.request("POST", path, expected, **kw)

    def put(self, path: str, expected: Optional[int] = 200, **kw: Any) -> requests.Response:
        return self.request("PUT", path, expected, **kw)

    def patch(self, path: str, expected: Optional[int] = 200, **kw: Any) -> requests.Response:
        return self.request("PATCH", path, expected, **kw)

    def delete(self, path: str, expected: Optional[int] = 200, **kw: Any) -> requests.Response:
        return self.request("DELETE", path, expected, **kw)

    def login(self, username: str, password: str) -> None:
        with allure.step(f"Войти в панель как {username}"):
            self.session.cookies.clear()
            body = self.post("/api/auth/login", json={"username": username, "password": password}).json()
            if not body.get("ok"):
                raise ApiError(f"Логин не удался: {body}")
