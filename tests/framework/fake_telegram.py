"""Фейковый Telegram Bot API: панель ходит сюда через TELEGRAM_API_BASE, тесты читают отправленное."""
from __future__ import annotations

import json
import re
import threading
from dataclasses import dataclass, field
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Set

SEND_METHODS = {"sendMessage", "sendPhoto", "sendDocument", "sendMediaGroup", "copyMessage", "forwardMessage"}
BLOCKED_DESCRIPTION = "Forbidden: bot was blocked by the user"


@dataclass
class TgCall:
    method: str
    payload: Dict[str, Any]
    files: List[str] = field(default_factory=list)

    @property
    def chat_id(self) -> Optional[int]:
        raw = self.payload.get("chat_id")
        try:
            return int(raw) if raw is not None else None
        except (TypeError, ValueError):
            return None

    @property
    def text(self) -> str:
        return str(self.payload.get("text") or self.payload.get("caption") or "")


def _parse_multipart(content_type: str, body: bytes) -> tuple:
    msg = BytesParser(policy=email_policy).parsebytes(
        f"Content-Type: {content_type}\r\n\r\n".encode() + body
    )
    payload: Dict[str, Any] = {}
    files: List[str] = []
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if part.get_filename():
            files.append(str(name))
            continue
        raw = part.get_payload(decode=True) or b""
        value = raw.decode("utf-8", "replace")
        try:
            payload[str(name)] = json.loads(value) if value[:1] in "{[" else value
        except ValueError:
            payload[str(name)] = value
    return payload, files


class FakeTelegram:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._calls: List[TgCall] = []
        self._message_id = 1000
        self.blocked_chats: Set[int] = set()
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), self._handler())
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def base_url(self) -> str:
        host, port = self._server.server_address[:2]
        return f"http://{host}:{port}"

    def start(self) -> "FakeTelegram":
        self._thread.start()
        return self

    def stop(self) -> None:
        self._server.shutdown()
        self._server.server_close()

    def reset(self) -> None:
        with self._lock:
            self._calls.clear()
            self.blocked_chats.clear()

    def calls(self, method: Optional[str] = None, chat_id: Optional[int] = None) -> List[TgCall]:
        with self._lock:
            rows = list(self._calls)
        if method:
            rows = [c for c in rows if c.method == method]
        if chat_id is not None:
            rows = [c for c in rows if c.chat_id == chat_id]
        return rows

    def sent_to(self, chat_id: int) -> List[TgCall]:
        return [c for c in self.calls(chat_id=chat_id) if c.method in SEND_METHODS]

    def _record(self, method: str, payload: Dict[str, Any], files: List[str]) -> Dict[str, Any]:
        with self._lock:
            call = TgCall(method, payload, files)
            self._calls.append(call)
            if method in SEND_METHODS and call.chat_id in self.blocked_chats:
                return {"ok": False, "error_code": 403, "description": BLOCKED_DESCRIPTION}
            self._message_id += 1
            mid = self._message_id
        if method in SEND_METHODS:
            return {
                "ok": True,
                "result": {"message_id": mid, "date": 0, "chat": {"id": call.chat_id, "type": "private"}},
            }
        if method == "getFile":
            fid = str(payload.get("file_id", "file"))
            return {"ok": True, "result": {"file_id": fid, "file_path": f"photos/{fid}.jpg"}}
        if method == "getMe":
            return {"ok": True, "result": {"id": 1, "is_bot": True, "username": "test_bot", "first_name": "Test"}}
        if method == "getUserProfilePhotos":
            return {"ok": True, "result": {"total_count": 0, "photos": []}}
        return {"ok": True, "result": True}

    def _handler(self):
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args: Any) -> None:
                return

            def _reply(self, status: int, body: bytes, ctype: str) -> None:
                self.send_response(status)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self) -> None:
                if self.path.startswith("/file/"):
                    self._reply(200, b"\xff\xd8\xff\xe0fake-jpeg", "image/jpeg")
                    return
                self.do_POST()

            def do_POST(self) -> None:
                m = re.match(r"^/bot[^/]+/(\w+)", self.path)
                if not m:
                    self._reply(404, b"{}", "application/json")
                    return
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length else b""
                ctype = self.headers.get("Content-Type", "")
                files: List[str] = []
                if ctype.startswith("multipart/form-data"):
                    payload, files = _parse_multipart(ctype, body)
                elif body:
                    payload = json.loads(body.decode("utf-8"))
                else:
                    payload = {}
                result = fake._record(m.group(1), payload, files)
                self._reply(200, json.dumps(result).encode(), "application/json")

        return Handler
