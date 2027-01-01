"""Opt-in temporary HTTPS for a managed Mini App behind NAT."""

import os
import platform
import re
import subprocess
import sys
import tempfile
from pathlib import Path

UNIT = "free-vpn-mini.service"
ORIGIN = Path("/run/free-vpn-mini/origin")


def serve(port):
    # This process runs as a dedicated systemd DynamicUser.
    ORIGIN.unlink(missing_ok=True)
    proc = subprocess.Popen(
        [
            "/opt/free-vpn/cloudflared-mini",
            "tunnel",
            "--no-autoupdate",
            "--protocol",
            "http2",
            "--url",
            f"http://127.0.0.1:{port}",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        for line in proc.stdout:
            match = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com\b", line)
            if match:
                tmp = ORIGIN.with_suffix(".tmp")
                tmp.write_text(match.group(0))
                tmp.chmod(0o644)
                os.replace(tmp, ORIGIN)
                print("Mini App tunnel address received", flush=True)
        return proc.wait()
    finally:
        ORIGIN.unlink(missing_ok=True)
        if proc.poll() is None:
            proc.terminate()


def disable():
    from host import UNITS, ctl

    unit = UNITS / UNIT
    if unit.exists() and "Description=FREE-VPN Mini App tunnel" in unit.read_text():
        ctl("disable", "--now", UNIT)
        unit.unlink()
        ctl("daemon-reload")


def setup(state):
    from host import BASE, UNITS, activate, ctl, digest, download, env, free_port, write

    if state.get("mini_port"):
        if input("Отключить временный туннель Mini App? [да/нет] ") == "да":
            disable()
            activate(dict(state, mini_port=0))
        return
    if state.get("tls") or env(state).get("TELEGRAM_WEBAPP_URL"):
        raise ValueError("Уже задан адрес Mini App")
    if (UNITS / UNIT).exists():
        raise ValueError("Имя службы занято")
    print("Только для тестов. Cloudflare обрабатывает трафик Mini App, включая данные входа Telegram.")
    print("Адрес меняется при перезапуске туннеля. Для постоянной работы используйте собственный HTTPS.")
    if input("Включить Cloudflare Quick Tunnel? [да/нет] ") != "да":
        return
    arch, checksum = {
        "aarch64": ("arm64", "4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947"),
        "x86_64": ("amd64", "758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2"),
    }[platform.machine()]
    with tempfile.TemporaryDirectory(dir=BASE) as folder:
        binary = Path(folder) / "cloudflared"
        download(
            "https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-linux-"
            + arch,
            binary,
        )
        if digest(binary) != checksum:
            raise ValueError("Ошибка SHA256 cloudflared")
        binary.chmod(0o755)
        binary.replace(BASE / "cloudflared-mini")
    write(BASE / "mini_tunnel.py", Path(__file__).read_text(), 0o644)
    port = free_port(18444)
    try:
        activate(dict(state, mini_port=port))
        write(
            UNITS / UNIT,
            f"""[Unit]
Description=FREE-VPN Mini App tunnel
After=network-online.target free-vpn.service
Wants=network-online.target
[Service]
DynamicUser=yes
RuntimeDirectory=free-vpn-mini
RuntimeDirectoryMode=0755
ExecStart=/usr/bin/python3 -I /opt/free-vpn/mini_tunnel.py {port}
Restart=always
RestartSec=10
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
NoNewPrivileges=yes
[Install]
WantedBy=multi-user.target
""",
            0o644,
        )
        ctl("daemon-reload")
        ctl("enable", "--now", UNIT)
    except BaseException:
        disable()
        activate(state)
        raise
    print("Туннель запущен. Проверьте адрес во вкладке Telegram через минуту.")


if __name__ == "__main__":
    sys.exit(serve(int(sys.argv[1])))
