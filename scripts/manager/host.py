"""Linux deployment primitives. No global proxy or firewall configuration."""

import http.cookiejar
import ipaddress
import json
import os
import platform
import pwd
import re
import secrets
import shutil
import socket
import subprocess
import tarfile
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

from archive import digest, manifest, unpack

BASE = Path("/opt/free-vpn")
ETC = Path("/etc/free-vpn")
DATA = Path("/var/lib/free-vpn")
BACK = Path("/var/backups/free-vpn")
UNITS = Path("/etc/systemd/system")
CMD = "/usr/local/bin/free-vpn"
APP = "free-vpn"
BUILD = "free-vpn-build"
STATE = ETC / "state.json"
PENDING = ETC / "install.json"
PASSWORD = Path("/run/free-vpn-initial")
KEY = ETC / "backup-password"
LOG = ETC / "progress"
OFFICIAL = "tzzelensky/FREE-VPN@main"
NODE = BASE / "node"
SERVICE = "free-vpn.service"
TIMER = "free-vpn-backup.timer"
RENEW = "free-vpn-renew.timer"


def run(*args, **kw):
    subprocess.run(args, check=True, **kw)


def ctl(*args, check=True):
    return (
        subprocess.run(
            ["systemctl", *args], check=check and args[0] != "is-active", stdout=subprocess.DEVNULL
        ).returncode
        == 0
    )


def write(path, content, mode=0o600, owner=None):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as t:
        t.write(content.encode())
        os.fchmod(t.fileno(), mode)
        if owner:
            user = pwd.getpwnam(owner)
            os.fchown(t.fileno(), user.pw_uid, user.pw_gid)
        t.flush()
        os.fsync(t.fileno())
    os.replace(t.name, path)


def save(path, s):
    write(path, json.dumps(s))


def read(path=STATE):
    return json.loads(path.read_text())


def host(raw):
    name = raw.strip().strip("[]").lower()
    try:
        addr = ipaddress.ip_address(name)
        if "%" not in name:
            return str(addr)
    except ValueError:
        pass
    if (
        len(name) > 253
        or not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,63}", name)
        or any(not re.fullmatch(r"[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?", x) for x in name.split("."))
    ):
        raise ValueError("Нужен IP или домен без протокола и порта")
    return name


def discover():
    try:
        return host(
            subprocess.check_output(
                ["curl", "-fsS", "--max-time", "5", "https://api.ipify.org"], text=True
            ).strip()
        )
    except (ValueError, subprocess.SubprocessError):
        return host((os.getenv("SSH_CONNECTION") or "local 0 127.0.0.1 22").split()[2])


def available(port):
    if not 1 <= port <= 65535:
        return False
    for family in (socket.AF_INET, socket.AF_INET6):
        try:
            sock = socket.socket(family)
        except OSError:
            continue
        with sock:
            try:
                sock.bind(("", port))
            except OSError:
                return False
    return True


def free_port(start):
    return next(p for p in range(start, 65536) if available(p))


def public(s):
    if not s.get("tls"):
        return "http://127.0.0.1:" + str(s["local"])
    name = s["host"]
    if ":" in name:
        name = "[" + name + "]"
    return "https://" + name + ("" if s["port"] == 443 else ":" + str(s["port"]))


def login_path(s):
    settings = DATA / s["data"] / "panel_settings.json"
    if settings.is_symlink():
        raise ValueError("Недопустимый путь настроек")
    access = (
        json.loads(settings.read_text()).get("security", {}).get("panelAccessPath")
        if settings.exists()
        else ""
    )
    return "/" + urllib.parse.quote(str(access or "login").strip("/"), safe="")


def addresses(s):
    path = login_path(s)
    if s.get("tls"):
        print("HTTPS", public(s) + path)
    else:
        print("Публичный HTTPS недоступен. Проверьте DNS, TCP 80 и правила сети.")
    user = os.getenv("SUDO_USER") or os.getenv("USER", "root")
    if not re.fullmatch("[a-zA-Z0-9_][a-zA-Z0-9_.-]*", user):
        user = "root"
    ssh = os.getenv("SSH_CONNECTION", "").split()
    port = int(ssh[-1]) if ssh else s.get("ssh", 22)
    print("Туннель на компьютере администратора (проверьте SSH-адрес и пользователя)")
    print(
        f"ssh -N -o ExitOnForwardFailure=yes -p {port} -L 127.0.0.1:18443:127.0.0.1:{s['local']} {user}@{s['host']}"
    )
    print("Через туннель  http://127.0.0.1:18443" + path)


def envfile(s):
    return DATA / s["data"] / ".env"


def env(s):
    path = envfile(s)
    if path.is_symlink() or not path.is_file():
        raise ValueError("Некорректный файл окружения")
    values = {}
    for line in path.read_text().splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        k, sep, v = line.partition("=")
        if not sep or not re.fullmatch("[A-Z_][A-Z_0-9]*", k) or k in values:
            raise ValueError("Проверьте формат .env")
        values[k] = v.strip().strip("'\"")
    return values


def configure(s, values, reset=False):
    data = DATA / s["data"]
    if reset:
        import bcrypt

        secret = secrets.token_urlsafe(21)
        values.pop("ADMIN_PASSWORD", None)
        values.update(
            ADMIN_PASSWORD_HASH=bcrypt.hashpw(secret.encode(), bcrypt.gensalt()).decode(),
            SESSION_SECRET=secrets.token_hex(48),
        )
        write(PASSWORD, secret)
    values.update(
        DATA_PATH=str(data / "data.json"),
        PORT=str(s["local"]),
        LISTEN_HOST="127.0.0.1",
        PUBLIC_API_URL=public(s),
        FRONTEND_ORIGIN=public(s),
        COOKIE_SECURE="auto",
        NODE_ENV="production",
    )
    if any(any(c in v for c in '\n\r"') for v in values.values()):
        raise ValueError("Недопустимый формат значения .env")
    write(envfile(s), "".join(f'{key}="{value}"\n' for key, value in values.items()), owner=APP)


def dependencies():
    packages = (
        "ca-certificates curl xz-utils build-essential python3-venv python3-bcrypt python3-cryptography"
    )
    opts = dict(env={**os.environ, "DEBIAN_FRONTEND": "noninteractive"})
    run("apt-get", "update", **opts)
    run("apt-get", "-y", "--no-remove", "--no-upgrade", "install", *packages.split(), **opts)
    for user in (APP, BUILD):
        try:
            pwd.getpwnam(user)
        except KeyError:
            run(
                "useradd",
                "--system",
                "--user-group",
                "--no-create-home",
                "--shell",
                "/usr/sbin/nologin",
                user,
            )
    arch = {"aarch64": "arm64", "x86_64": "x64"}[platform.machine()]
    if not (NODE / "bin/node").exists():
        name = f"node-v22.24.0-linux-{arch}.tar.xz"
        expected = {
            "arm64": "2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152",
            "x64": "d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2",
        }
        with tempfile.TemporaryDirectory(dir=BASE) as td:
            tar = Path(td) / name
            download("https://nodejs.org/dist/v22.24.0/" + name, tar)
            if digest(tar) != expected[arch]:
                raise ValueError("Ошибка SHA256 Node")
            run("tar", "-xJf", tar, "-C", td, "--no-same-owner")
            extracted = Path(td) / name[:-7]
            run("chmod", "-R", "a+rX,go-w", extracted)
            extracted.rename(NODE)


def download(url, target):
    run("curl", "--proto", "=https", "-fsSL", "--retry", "2", "--max-time", "300", "-o", target, url)


def archive_revision(src):
    # GitHub records the exact commit in the git-archive global PAX header.
    with tarfile.open(src, "r:*") as archive:
        sha = archive.pax_headers.get("comment", "")
        return sha if re.fullmatch("[0-9a-f]{40}", sha) else ""


def build(source, release):
    dest = BASE / release
    with tempfile.TemporaryDirectory(dir=BASE) as tmp:
        tmp = Path(tmp)
        if source.startswith("/"):
            src = Path(source)
        else:
            if not re.fullmatch(r"[\w-]+/[\w.-]+@[\w./-]+", source) or ".." in source:
                raise ValueError("Формат GitHub — владелец/репозиторий@ветка")
            repo, ref = source.split("@")
            src = tmp / "source.tar.gz"
            download(f"https://codeload.github.com/{repo}/tar.gz/{ref}", src)
        tree = tmp / "tree"
        tree.mkdir()
        revision = archive_revision(src)
        unpack(src, tree, True)
        roots = list(tree.iterdir())
        project = roots[0] if len(roots) == 1 else tree
        if not (project / "backend/src/managedPanel.ts").is_file():
            raise ValueError("Версия не поддерживает менеджер FREE-VPN")
        project.rename(dest)
    # Build under a separate account with no access to live secrets.
    run("chown", "-R", BUILD, dest)
    with tempfile.TemporaryDirectory(dir=BASE) as home:
        shutil.chown(home, user=BUILD)
        for part in ("backend", "frontend"):
            for action in (["ci", "--no-audit", "--no-fund"], ["run", "build"]):
                run(
                    "runuser",
                    "-u",
                    BUILD,
                    "--",
                    "env",
                    "-i",
                    f"HOME={home}",
                    f"PATH={NODE}/bin:/usr/bin:/bin",
                    "VITE_FREE_VPN_MANAGED=1",
                    "npm",
                    *action,
                    cwd=dest / part,
                )
    run("chown", "-hR", "root:root", dest)
    run("chmod", "-R", "a+rX,go-w", dest)
    if not (dest / "frontend/dist/index.html").is_file() or not (dest / "backend/dist/index.js").is_file():
        raise ValueError("Сборка неполна")
    write(ETC / (release + ".revision"), revision)
    files = manifest(dest, True)
    save(ETC / release, dict(sorted(files.items())))
    return digest(ETC / release)[:12]


def timer(name, action, schedule):
    unit = name[:-6]
    write(
        UNITS / (unit + ".service"),
        f"""[Unit]
Description=FREE-VPN {action}
After=network-online.target
[Service]
Type=oneshot
ExecStart={CMD} {action}
UMask=0077
""",
        0o644,
    )
    write(
        UNITS / name,
        f"""[Unit]
Description=FREE-VPN {action}
[Timer]
OnCalendar={schedule}
Persistent=true
RandomizedDelaySec=300
[Install]
WantedBy=timers.target
""",
        0o644,
    )
    ctl("daemon-reload")
    ctl("enable", "--now", name)


def certbot(s, renew=False):
    cert = ETC / "acme"
    tool = ETC / "venv/bin/certbot"
    if not tool.exists():
        run("python3", "-m", "venv", ETC / "venv")
        run(ETC / "venv/bin/pip", "install", "certbot==5.4.0")
    args = [
        tool,
        "--non-interactive",
        "--config-dir",
        cert,
        "--work-dir",
        ETC / "acme-work",
        "--logs-dir",
        ETC / "acme-logs",
        "--cert-name",
        s["tls"],
    ]
    if renew:
        run(*args, "renew")
        return
    try:
        ipaddress.ip_address(s["host"])
        target = ["--ip-address", s["host"], "--preferred-profile", "shortlived"]
    except ValueError:
        target = ["-d", s["host"]]
    run(
        *args,
        "certonly",
        "--standalone",
        "--agree-tos",
        "--register-unsafely-without-email",
        "--keep-until-expiring",
        *target,
        timeout=240,
    )


def certificate(s):
    s["tls"] = ""
    if not available(80) or not available(s["port"]) or s["port"] == 80:
        return
    try:
        s["tls"] = "panel-" + s["host"].replace(":", "-")
        certbot(s)
    except (OSError, subprocess.SubprocessError):
        s["tls"] = ""


def service(s):
    root = BASE / s["release"] / "backend"
    source = s.get("source", OFFICIAL)
    if source.startswith("/"):
        source = "archive"
    elif not re.fullmatch(r"[a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+@[a-zA-Z0-9_./-]+", source) or ".." in source:
        raise ValueError("Недопустимый источник GitHub")
    metadata = ETC / (s["release"] + ".revision")
    revision = metadata.read_text().strip() if metadata.is_file() else ""
    if revision and not re.fullmatch("[0-9a-f]{40}", revision):
        raise ValueError("Недопустимая версия GitHub")
    credentials = ""
    if s.get("tls"):
        live = ETC / "acme/live" / s["tls"]
        credentials = f"""LoadCredential=key:{live}/privkey.pem
LoadCredential=chain:{live}/fullchain.pem
Environment=FREE_VPN_TLS_PORT={s["port"]}
AmbientCapabilities=CAP_NET_BIND_SERVICE"""
    return f"""[Unit]
Description=FREE-VPN panel
After=network-online.target
Wants=network-online.target
[Service]
WorkingDirectory={root}
User={APP}
UMask=0077
RuntimeDirectory=free-vpn
Environment=FREE_VPN_RUNTIME=/run/free-vpn
Environment=FREE_VPN_MINI_PORT={int(s.get("mini_port", 0))}
Environment=FREE_VPN_SOURCE={source}
Environment=FREE_VPN_REVISION={revision}
Environment=DOTENV_CONFIG_PATH={envfile(s)}
Environment=PATH={NODE}/bin:/usr/bin:/bin
{credentials}
ExecStart={NODE}/bin/node dist/index.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=true
ProtectSystem=strict
ReadWritePaths={DATA / s["data"]}
[Install]
WantedBy=multi-user.target
"""


def check(s, password=None):
    url = "http://127.0.0.1:" + str(s["local"])
    client = urllib.request.build_opener(
        urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    )

    def get(path, body=None):
        req = urllib.request.Request(
            url + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"Content-Type": "application/json"},
        )
        with client.open(req, timeout=5) as r:
            return r.read()

    if not json.loads(get("/api/health"))["ok"]:
        raise ValueError("API не готов")
    for route in {login_path(s), "/home"}:
        match = re.search(rb'src="(/assets/[^"]+\.js)"', get(route))
        if not match or len(get(match[1].decode())) < 100:
            raise ValueError("Интерфейс недоступен")
    if password:
        login = {"username": env(s)["ADMIN_USER"], "password": password}
        if not json.loads(get("/api/auth/login", login)).get("ok") or not json.loads(
            get("/api/auth/me")
        ).get("ok"):
            raise ValueError("Ошибка проверки сессии")
        get("/api/auth/logout", {})
    if s.get("tls"):
        name = s["host"] if ":" not in s["host"] else "[" + s["host"] + "]"
        resp = subprocess.check_output(
            [
                "curl",
                "--noproxy",
                "*",
                "-fsS",
                "--max-time",
                "5",
                "--connect-to",
                f"{name}:{s['port']}:127.0.0.1:{s['port']}",
                public(s) + "/api/health",
            ]
        )
        if not json.loads(resp)["ok"]:
            raise ValueError("Ошибка HTTPS")


def activate(s, password=None):
    write(UNITS / SERVICE, service(s), 0o644)
    ctl("daemon-reload")
    ctl("enable", SERVICE)
    ctl("restart", SERVICE)
    for i in range(30):
        try:
            check(s)
            break
        except (OSError, subprocess.CalledProcessError):
            if i == 29:
                raise
            time.sleep(1)
    if password:
        check(s, password)
    if s.get("tls"):
        timer(RENEW, "renew", "*-*-* 00,08,16:00:00")
    elif (UNITS / RENEW).exists():
        ctl("disable", "--now", RENEW)
    save(STATE, s)
