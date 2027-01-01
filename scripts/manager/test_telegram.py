"""Start the built panel with no token and simulate Telegram on loopback."""
import http.cookiejar
import http.server
import json
import os
import re
import secrets
import subprocess
import threading
import time
import urllib.request
from pathlib import Path
from unittest import TestCase

import host
import test_manager


class TelegramTest(TestCase):
    setUp = test_manager.Tests.setUp

    def test_receive_after_token_save(self):
        calls = []
        complete = threading.Event()

        class Bot(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                _, bot, method = self.path.split("/")
                raw = self.rfile.read(int(self.headers["Content-Length"]))
                if self.headers.get_content_type() == "multipart/form-data":
                    match = re.search(rb'name="chat_id"\r\n\r\n(\d+)', raw)
                    body = {"chat_id": match[1].decode() if match else ""}
                else:
                    body = json.loads(raw)
                calls.append((bot, method, body))
                result = True
                if method == "getMe":
                    result = {"username": "local_test_bot"}
                if method == "getUpdates":
                    if body.get("offset"):
                        result = []
                        time.sleep(0.25)
                    else:
                        result = [
                            {"update_id": i, "message": {"message_id": i, "chat": {"type": "private", "id": 123},
                             "from": {"id": 123, "is_bot": False, "first_name": "Test"}, "text": text}}
                            for i, text in enumerate(["/start", "Привет"], 1)
                        ]
                if method in ("sendMessage", "sendPhoto"):
                    result = {"message_id": len(calls)}
                if method == "getUpdates" and body.get("offset") == 3:
                    complete.set()
                payload = json.dumps({"ok": True, "result": result}).encode()
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(payload)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        api = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Bot)
        self.addCleanup(api.server_close)
        threading.Thread(target=api.serve_forever, daemon=True).start()
        self.addCleanup(api.shutdown)
        runtime = self.root / "run"
        runtime.mkdir()
        proc = subprocess.Popen(
            ["node", "dist/index.js"], cwd=Path(__file__).resolve().parents[2] / "backend",
            env=dict(PATH=os.environ["PATH"], HOME=str(self.root), FREE_VPN_RUNTIME=str(runtime),
                     DOTENV_CONFIG_PATH=str(host.envfile(self.s)),
                     TELEGRAM_API_BASE=f"http://127.0.0.1:{api.server_port}")
        )
        self.addCleanup(proc.wait, 10)
        self.addCleanup(proc.terminate)
        client = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                                            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

        def post(path, body, method):
            request = urllib.request.Request(host.public(self.s) + path, data=json.dumps(body).encode(),
                                             headers={"Content-Type": "application/json"}, method=method)
            with client.open(request, timeout=5) as response:
                self.assertEqual(response.status, 200)

        for _ in range(80):
            try:
                host.check(self.s)
                break
            except OSError:
                time.sleep(.2)
        post("/api/auth/login", {"username": "admin", "password": host.PASSWORD.read_text()}, "POST")
        self.assertEqual(calls, [])
        for i in [1, 2]:
            token = f"{i}:" + secrets.token_urlsafe(27)
            complete.clear()
            post("/api/settings", {"botToken": token}, "PATCH")
            self.assertTrue(complete.wait(12), [m for _, m, _ in calls])
            replies = [b for name, m, b in calls if name == "bot" + token and m in ("sendMessage", "sendPhoto")]
            self.assertGreaterEqual(len(replies), 2)
            self.assertTrue(all(str(b["chat_id"]) == "123" for b in replies))
        self.assertNotIn("deleteWebhook", [m for _, m, _ in calls])


if __name__ == "__main__":
    import unittest
    unittest.main()
