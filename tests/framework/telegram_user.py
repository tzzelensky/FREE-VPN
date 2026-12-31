"""Пользователь Telegram: подписанный initData мини-приложения и апдейты для вебхука бота."""
from __future__ import annotations

import hashlib
import hmac
import itertools
import json
import time
from dataclasses import dataclass
from typing import Any, Dict, Optional
from urllib.parse import urlencode

_update_ids = itertools.count(1)


def sign_init_data(bot_token: str, user: Dict[str, Any], auth_date: Optional[int] = None) -> str:
    fields = {
        "auth_date": str(auth_date or int(time.time())),
        "query_id": "AAqa",
        "user": json.dumps(user, ensure_ascii=False, separators=(",", ":")),
    }
    check = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
    secret = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
    fields["hash"] = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    return urlencode(fields)


@dataclass
class TelegramUser:
    id: int
    username: str
    first_name: str
    bot_token: str

    def as_dict(self) -> Dict[str, Any]:
        return {"id": self.id, "username": self.username, "first_name": self.first_name}

    def init_data(self) -> str:
        return sign_init_data(self.bot_token, self.as_dict())

    def message_update(self, text: str = "", photo_file_id: str = "") -> Dict[str, Any]:
        msg: Dict[str, Any] = {
            "message_id": next(_update_ids),
            "date": int(time.time()),
            "chat": {"id": self.id, "type": "private"},
            "from": {**self.as_dict(), "is_bot": False},
        }
        if text:
            msg["text"] = text
        if photo_file_id:
            msg["photo"] = [{"file_id": photo_file_id, "file_unique_id": photo_file_id, "width": 100, "height": 100}]
        return {"update_id": next(_update_ids), "message": msg}

    def callback_update(self, data: str, message_id: int = 1) -> Dict[str, Any]:
        return {
            "update_id": next(_update_ids),
            "callback_query": {
                "id": f"cb{next(_update_ids)}",
                "data": data,
                "chat_instance": "qa",
                "from": {**self.as_dict(), "is_bot": False},
                "message": {
                    "message_id": message_id,
                    "date": int(time.time()),
                    "chat": {"id": self.id, "type": "private"},
                    "text": "",
                },
            },
        }
