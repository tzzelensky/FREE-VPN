"""Interactive FREE-VPN manager and resumable systemd worker."""

import contextlib
import datetime
import fcntl
import getpass
import os
import pwd
import secrets
import select
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from archive import snapshot, sql, verify
from host import (
    APP,
    BACK,
    BASE,
    BUILD,
    CMD,
    DATA,
    ETC,
    KEY,
    LOG,
    NODE,
    OFFICIAL,
    PASSWORD,
    PENDING,
    RENEW,
    SERVICE,
    STATE,
    TIMER,
    UNITS,
    activate,
    addresses,
    available,
    build,
    certbot,
    certificate,
    configure,
    ctl,
    dependencies,
    digest,
    discover,
    env,
    envfile,
    free_port,
    host,
    manifest,
    public,
    read,
    run,
    save,
    timer,
    write,
)

JOB = "free-vpn-install.service"
LIB = Path("/usr/local/lib/free-vpn")
SEED = ETC / "seed.tar.gz"
STEPS = ["Зависимости", "Сборка панели", "Настройка HTTPS", "Настройка доступа", "Запуск и проверка"]


@contextlib.contextmanager
def lock():
    with (ETC / "lock").open("a") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("Другая операция уже выполняется") from None
        yield


def choose_address(s):
    name = s.get("host") or discover()
    s["host"] = host(input(f"IP или домен [{name}] → ") or name)
    port = s.get("port", 443)
    if not available(port) and not s.get("tls"):
        port = free_port(8443)
        print("Порт занят. Предлагаю отдельный порт", port)
    selected = int(input(f"Порт HTTPS [{port}] → ") or port)
    if selected == 80 or (not available(selected) and not (s.get("tls") and selected == port)):
        raise ValueError("Порт занят или недопустим")
    s["port"] = selected
    print("Для HTTPS используется Let's Encrypt. Условия — https://letsencrypt.org/repository/")
    s["acme"] = input("Принять условия и запросить сертификат? [Д/н] ").lower() not in (
        "н",
        "n",
        "нет",
        "no",
    )


def new_id():
    return secrets.token_hex(8)


def prepare(seed, source, name):
    if sys.version_info < (3, 10):
        raise ValueError("Нужен Python 3.10+")
    retained = ETC / "retained"
    reuse = retained.exists() and input("Подключить сохранённые данные? [да/нет] ") == "да"
    if retained.exists() and not reuse:
        raise ValueError("Сохранённые данные оставлены без изменений")
    prior_backups = (
        BACK.is_dir()
        and not BACK.is_symlink()
        and (BACK / ".managed").is_file()
        and BACK.stat().st_uid == 0
        and not BACK.stat().st_mode & 0o077
    )
    if reuse and (not (ETC / "managed-v1").is_file() or ETC.is_symlink() or DATA.is_symlink()):
        raise ValueError("Не удалось подтвердить принадлежность файлов")
    paths = [BASE, LIB, Path(CMD)]
    if not reuse:
        paths.extend([ETC, DATA])
    if not prior_backups:
        paths.append(BACK)
    for unit in (SERVICE, JOB, TIMER, RENEW, "free-vpn-renew.service", "free-vpn-backup.service"):
        paths.extend(Path(d) / unit for d in (UNITS, "/usr/lib/systemd/system", "/run/systemd/system"))
    for path in paths:
        if path.exists() or path.is_symlink():
            raise ValueError(f"{path} уже существует. Отмена без замены")
    for user in () if reuse else (APP, BUILD):
        try:
            pwd.getpwnam(user)
        except KeyError:
            continue
        raise ValueError("Системный пользователь уже существует — " + user)
    ssh = os.getenv("SSH_CONNECTION", "").split()
    s = dict(
        host=name,
        ssh=int(ssh[-1]) if ssh else 22,
        source=OFFICIAL if source == "official" else str(ETC / "local.tar.gz"),
        step=0,
        prior_backups=prior_backups,
        release=new_id(),
        reuse=reuse,
        data=retained.read_text() if reuse else new_id(),
    )
    choose_address(s)
    s["local"] = free_port(4000 if s["port"] != 4000 else 4001)
    if s["local"] == s["port"]:
        s["local"] = free_port(s["local"] + 1)
    for path in (BASE, DATA, LIB):
        path.mkdir(parents=True, mode=0o755, exist_ok=reuse and path == DATA)
        path.chmod(0o755)
    ETC.mkdir(mode=0o700, exist_ok=reuse)
    BACK.mkdir(mode=0o700, exist_ok=prior_backups)
    write(BACK / ".managed", "1")
    if source == "local":
        shutil.copyfile(seed, ETC / "local.tar.gz")
    shutil.copyfile(seed, SEED)
    for module in ("manager.py", "host.py", "archive.py", "mini_tunnel.py"):
        shutil.copyfile(Path(__file__).with_name(module), LIB / module)
    write(
        Path(CMD),
        """#!/bin/sh
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
exec /usr/bin/python3 -Es /usr/local/lib/free-vpn/manager.py "$@"
""",
        0o755,
    )
    write(ETC / "managed-v1", "1")
    save(PENDING, s)
    start()


def start():
    run(
        "systemd-run",
        "--quiet",
        "--collect",
        "--unit=" + JOB,
        "--property=Type=exec",
        "--property=KillMode=control-group",
        CMD,
        "worker",
    )


def progress(text):
    with LOG.open("a") as out:
        print(datetime.datetime.now().isoformat(timespec="seconds"), text, file=out)


def worker():
    s = read(PENDING)
    data = DATA / s["data"]
    if s["step"] == 4 and not s["reuse"] and not PASSWORD.exists():
        configure(s, env(s), True)
    for i in range(s["step"], len(STEPS)):
        progress(STEPS[i])
        if i == 0:
            dependencies()
        elif i == 1:
            if (BASE / s["release"]).exists():
                shutil.rmtree(BASE / s["release"])
            s["version"] = build(str(SEED), s["release"])
        elif i == 2:
            if s["acme"]:
                certificate(s)
            if not s.get("tls"):
                progress("Только локальный доступ через SSH")
        elif i == 3:
            if not s["reuse"]:
                data.mkdir(mode=0o700, exist_ok=True)
                shutil.chown(data, user=APP, group=APP)
                configure(s, dict(ADMIN_USER="admin", APP_SECRET=secrets.token_hex(48)), True)
            else:
                configure(s, env(s))
        else:
            password = PASSWORD.read_text() if PASSWORD.exists() else None
            try:
                activate(s, password)
            except (OSError, subprocess.SubprocessError):
                if not s.get("tls"):
                    raise
                progress("Не удалось проверить HTTPS. Переход на SSH")
                s["tls"] = ""
                configure(s, env(s))
                activate(s, password)
        s["step"] = i + 1
        save(PENDING, s)
    progress("Локальная проверка пройдена")
    SEED.unlink(missing_ok=True)
    (ETC / "retained").unlink(missing_ok=True)
    PENDING.unlink()


def reveal(s):
    addresses(s)
    print("Логин ", env(s)["ADMIN_USER"])
    if PASSWORD.exists():
        print("Пароль", PASSWORD.read_text(), flush=True)
        PASSWORD.unlink()


def wait_browser(seconds=120):
    print("Ожидаю входа из браузера до двух минут. Enter — пропустить")
    until = time.monotonic() + seconds
    marker = Path("/run/free-vpn/confirmed")
    while time.monotonic() < until:
        if marker.is_file():
            print(
                "Вход подтверждён через",
                "HTTPS" if marker.read_text() == "https" else "локальный адрес / SSH",
            )
            return
        if select.select([sys.stdin], [], [], 1)[0]:
            sys.stdin.readline()
            break
    print("Панель запущена. Вход из браузера пока не подтверждён")


def loader(step, elapsed, width):
    frames = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"
    spinner = frames[int(elapsed * 10) % len(frames)]
    minutes, seconds = divmod(int(elapsed), 60)
    clock = f"{minutes:02}:{seconds:02}"
    label = f"{step + 1}/{len(STEPS)}  {STEPS[step]}"
    bar = " ".join("━━━" if i < step else "╺━╸" if i == step else "┄┄┄" for i in range(len(STEPS)))
    if width >= len(label) + len(bar) + len(clock) + 10:
        label = f"{bar}   {label}"
    if width < len(label) + len(clock) + 6:
        label = label[: max(3, width - len(clock) - 7)] + "…"
    line = f"{spinner}  {label}  {clock}"
    if "NO_COLOR" not in os.environ:
        line = f"\033[1;36m{spinner}\033[0m  {label}  \033[36m{clock}\033[0m"
    return "\r\033[2K" + line


def watch():
    print("Enter — оставить установку в фоне  ·  Вернуться — sudo free-vpn")
    animated = sys.stdout.isatty() and os.getenv("TERM") != "dumb"
    started = time.monotonic()
    last = -1
    while PENDING.exists():
        try:
            step = min(read(PENDING)["step"], len(STEPS) - 1)
        except FileNotFoundError:
            break
        if not ctl("is-active", JOB):
            if PENDING.exists():
                print("Установка остановлена. Для продолжения — sudo free-vpn")
                return
            break
        if step != last and not animated:
            print(f"{step + 1}/{len(STEPS)} · {STEPS[step]}", flush=True)
        last = step
        # Animate locally, keeping disk reads and systemctl calls at one per second.
        try:
            for _ in range(10 if animated else 1):
                if animated:
                    frame = loader(step, time.monotonic() - started, shutil.get_terminal_size().columns)
                    print(frame, end="", flush=True)
                if select.select([sys.stdin], [], [], 0.1 if animated else 1)[0]:
                    sys.stdin.readline()
                    return
        finally:
            if animated:
                print("\r\033[2K", end="", flush=True)
    s = read()
    print("✓ Панель запущена")
    reveal(s)
    print("Управление — sudo free-vpn  ·  Удаление — sudo free-vpn remove")
    wait_browser()


def pending_menu(cancel=False):
    active = ctl("is-active", JOB)
    step = read(PENDING)["step"]
    print("Установка", "продолжается" if active else "прервана", "·", STEPS[min(step, 4)])
    choice = (
        "3"
        if cancel
        else input("1. Наблюдать / продолжить\n2. Журнал\n3. Отменить установку\n0. Выйти\n→ ")
    )
    if choice == "1":
        if not active:
            start()
        watch()
    elif choice == "2":
        print(LOG.read_text() if LOG.exists() else "Нет записей")
    elif choice == "3" and input("Для отмены введите ОТМЕНА → ") == "ОТМЕНА":
        if active:
            ctl("stop", JOB)
        with lock():
            if PENDING.exists():
                pending = read(PENDING)
                clean(pending["reuse"], pending.get("prior_backups", False))


@contextlib.contextmanager
def paused():
    active = ctl("is-active", SERVICE)
    ctl("stop", SERVICE)
    try:
        yield
    finally:
        if active:
            ctl("start", SERVICE)


def ask_password(confirm=False):
    key = getpass.getpass("Пароль резервной копии → ")
    if len(key) < 12 or (confirm and getpass.getpass("Повторите пароль → ") != key):
        raise ValueError("Нужно не менее 12 символов и совпадение паролей")
    return key


def backup(s, automatic=False):
    key = KEY.read_text() if automatic else ask_password(True)
    dest = BACK / (("auto-" if automatic else "manual-") + time.strftime("%Y%m%d-%H%M%S") + ".fvpn")
    with paused():
        snapshot(envfile(s).parent, env(s), dest, key, s["version"])
    print("Копия проверена", dest)
    if automatic:
        for old in sorted(BACK.glob("auto-*.fvpn"))[:-14]:
            old.unlink()


def schedule():
    if input("Ежедневно хранить 14 копий и сохранить пароль в /etc/free-vpn для root? [да/нет] ") == "да":
        write(KEY, ask_password(True))
        timer(TIMER, "backup", "*-*-* 03:00:00")
    elif input("Отключить расписание? [да/нет] ") == "да":
        ctl("disable", "--now", TIMER, check=False)
        KEY.unlink(missing_ok=True)


def validate_restore(target, password):
    if not password:
        raise ValueError("Нужен пароль администратора")
    try:
        run(
            "runuser",
            "-u",
            APP,
            "--",
            "env",
            "-i",
            f"DOTENV_CONFIG_PATH={envfile(target)}",
            NODE / "bin/node",
            "scripts/verify-restore.mjs",
            input=password.encode(),
            cwd=BASE / target["release"] / "backend",
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=90,
        )
    except subprocess.SubprocessError:
        raise ValueError("Не удалось проверить данные или пароль администратора") from None


def restore(s, src, verify_only):
    with tempfile.TemporaryDirectory(dir=BACK) as folder:
        work = Path(folder) / "restore"
        meta = verify(src, work, ask_password())
        print("Проверено", meta["version"], meta["mode"], len(meta["files"]), "файлов")
        if verify_only:
            return
        print("Используйте только свой архив. Локальные VPN-службы не переносятся.")
        print("При смене адреса обновите подписки, публичные ссылки, DNS и вебхуки.")
        if input("Старая панель остановлена? Для подготовки копии введите ДА → ") != "ДА":
            return
        target = dict(s, data=new_id())
        data = envfile(target).parent
        shutil.copytree(work / "panel", data)
        values = env(target)
        if not values.get("APP_SECRET") or not values.get("ADMIN_PASSWORD_HASH"):
            raise ValueError("Не хватает ключа или учётной записи")
        if values.get("STORAGE_MODE", "json").strip().lower() != meta["mode"]:
            raise ValueError("Режим хранилища не совпадает с манифестом")
        password = getpass.getpass("Пароль администратора из копии для проверки входа → ")
        if meta["mode"] in ("dual", "mysql"):
            for name in ("HOST", "PORT", "DATABASE", "USER"):
                values["MYSQL_" + name] = input("Новая база MYSQL_" + name + " → ").strip()
            values["MYSQL_PASSWORD"] = getpass.getpass("Новый пароль БД → ")
            if not values["MYSQL_HOST"] or not values["MYSQL_PORT"]:
                raise ValueError("Нужны хост и порт")
            sql(values, work, True)
        values["SESSION_SECRET"] = secrets.token_hex(48)
        configure(target, values)
        run("chown", "-R", f"{APP}:{APP}", data)
        validate_restore(target, password)
        print("Пароль и данные проверены без запуска фоновых задач")
        print("Данные готовы в", data, "Адрес", public(target))
        if input("Переключить панель и включить фоновые задачи? Введите ПЕРЕНОС → ") == "ПЕРЕНОС":
            switch(s, target)
            print("Прежний каталог оставлен", envfile(s).parent)
            addresses(target)
        else:
            shutil.rmtree(data)


def backups(s):
    for path in sorted(BACK.glob("*.fvpn")):
        print(path.name, path.stat().st_size, "Б")
    choice = input(
        "1. Создать\n2. Проверить\n3. Восстановить / перенести\n4. Расписание\n5. Удалить копию\n0. Назад\n→ "
    )
    if choice == "1":
        backup(s)
    elif choice == "4":
        schedule()
    elif choice in ("2", "3", "5"):
        src = BACK / input("Имя или абсолютный путь к .fvpn → ")
        if choice != "5":
            restore(s, src, choice == "2")
        elif src.parent == BACK and src.suffix == ".fvpn" and input(f"Удалить {src}? [да/нет] ") == "да":
            src.unlink()


def switch(old, new):
    try:
        activate(new)
    except BaseException:
        print("Не удалось запустить новую версию. Возврат прежней службы")
        activate(old)
        raise


def changed(release):
    return manifest(BASE / release, True) != read(ETC / release)


def update(s):
    if changed(s["release"]):
        raise ValueError("Есть локальные изменения. Автоматическая замена остановлена")
    print("Текущий источник", s["source"])
    choice = input(
        "1. Текущий источник\n2. Официальный FREE-VPN\n3. Архив tar.gz\n4. Откат версии\n5. Форк GitHub\n0. Назад\n→ "
    )
    if choice not in ("1", "2", "3", "4", "5"):
        return
    new = dict(s, previous={k: s[k] for k in ("release", "source", "version")})
    if choice == "4":
        if not s.get("previous") or changed(s["previous"]["release"]):
            raise ValueError("Нет неизменённой предыдущей версии")
        new.update(s["previous"])
    else:
        if choice == "2":
            new["source"] = OFFICIAL
        elif choice == "3":
            new["source"] = str(Path(input("Путь к архиву → ")).resolve(strict=True))
        elif choice == "5":
            new["source"] = input("GitHub владелец/репозиторий@ветка → ").strip()
        new["release"] = new_id()
        new["version"] = build(new["source"], new["release"])
    if env(s).get("STORAGE_MODE", "").lower() in ("mysql", "dual"):

        def schema(version):
            return manifest(BASE / version["release"] / "backend/sql")

        if schema(s) != schema(new):
            raise ValueError("Схема SQL изменилась. Требуется миграция на отдельной базе")
    key = KEY.read_text() if KEY.exists() else ask_password(True)
    dest = BACK / ("update-" + time.strftime("%Y%m%d-%H%M%S") + ".fvpn")
    with paused():
        snapshot(envfile(s).parent, env(s), dest, key, s["version"])
        print("Перед обновлением сохранена копия", dest)
        if env(s).get("STORAGE_MODE", "json").lower() == "json":
            new["data"] = new_id()
            data = envfile(new).parent
            shutil.copytree(envfile(s).parent, data, ignore=shutil.ignore_patterns("sessions"))
            configure(new, env(s))
            run("chown", "-R", f"{APP}:{APP}", data)
        switch(s, new)
    print("Установлена версия", new["version"])


def repair(s):
    if changed(s["release"]):
        raise ValueError("Файлы изменены. Проверьте каталог текущей версии")
    if not (NODE / "bin/node").exists():
        dependencies()
    try:
        activate(s)
    except (OSError, subprocess.SubprocessError):
        if not s.get("tls"):
            raise
        print("Повторный запуск в режиме SSH")
        reconfigure(s, dict(s, tls=""))


def reconfigure(s, new):
    with paused():
        original = env(s)
        try:
            if "tls" not in new:
                if new["acme"]:
                    certificate(new)
                if not new.get("tls") and s.get("tls"):
                    if input("Не удалось получить сертификат. Переключиться на SSH? [да/нет] ") != "да":
                        return
            configure(new, original)
            activate(new)
        except BaseException:
            configure(s, original)
            activate(s)
            raise


def clean(keep, preserve_backups=False):
    import mini_tunnel
    if STATE.exists() and read().get("mini_port"):
        mini_tunnel.disable()
    PASSWORD.unlink(missing_ok=True)
    for name in (TIMER, RENEW, SERVICE):
        if (UNITS / name).exists():
            ctl("disable", "--now", name)
            (UNITS / name).unlink()
            if name.endswith(".timer"):
                (UNITS / name.replace(".timer", ".service")).unlink(missing_ok=True)
    ctl("daemon-reload")
    if keep:
        if STATE.exists():
            write(ETC / "retained", read()["data"])
        for path in (STATE, PENDING, PASSWORD, SEED):
            path.unlink(missing_ok=True)
    else:
        shutil.rmtree(DATA)
        shutil.rmtree(ETC)
        if not preserve_backups:
            shutil.rmtree(BACK)
    shutil.rmtree(BASE)
    Path(CMD).unlink()
    shutil.rmtree(LIB)
    if not keep:
        for name in (APP, BUILD):
            if subprocess.run(["id", "-u", name], stdout=subprocess.DEVNULL).returncode == 0:
                run("userdel", name)


def remove(s):
    choice = input(
        "1. Удалить панель, сохранить данные\n2. Сделать копию и удалить панель\n3. Полное удаление\n0. Назад\n→ "
    )
    if choice not in ("1", "2", "3"):
        return
    print("Будут удалены", BASE, CMD, LIB, SERVICE, TIMER, RENEW)
    if choice != "1":
        print("Также", DATA, ETC, APP, BUILD)
    if choice == "3":
        print("Включая резервные копии", BACK)
    print("Внешние базы SQL, системные пакеты, сайты и VPN сохраняются.")
    if input("Введите УДАЛИТЬ → ") != "УДАЛИТЬ":
        return
    if choice == "2":
        key = ask_password(True)
        dest = BACK / ("remove-" + time.strftime("%Y%m%d-%H%M%S") + ".fvpn")
        ctl("stop", SERVICE)
        try:
            snapshot(envfile(s).parent, env(s), dest, key, s["version"])
        except BaseException:
            ctl("start", SERVICE)
            raise
        print("Проверенная копия", dest)
    clean(choice == "1", choice == "2")


def menu(s):
    print("FREE-VPN ·", s["version"], "·", "запущена" if ctl("is-active", SERVICE) else "остановлена")
    if PASSWORD.exists():
        PASSWORD.unlink()
        print("Пароль не был получен. Пункт 3 создаст новый пароль.")
    return input("""1. Обновить панель
2. Восстановить работоспособность
3. Сбросить пароль администратора
4. Изменить домен или порт
5. Резервные копии и перенос
6. Показать адрес панели
7. Удалить панель  ·  sudo free-vpn remove
0. Выход
→ """)


def dispatch(action, s):
    if action == "1":
        update(s)
    elif action == "2":
        repair(s)
        addresses(s)
    elif action == "3":
        if input("Сбросить пароль и завершить сеансы? [да/нет] ") == "да":
            with paused():
                configure(s, env(s), True)
            activate(s)
            reveal(s)
    elif action == "4":
        new = dict(s)
        choose_address(new)
        new.pop("tls", None)
        reconfigure(s, new)
        addresses(read())
    elif action == "5":
        backups(s)
    elif action == "6":
        addresses(s)
    elif action in ("7", "remove", "uninstall"):
        remove(s)
    elif action == "renew" and s.get("tls"):
        cert = ETC / "acme/live" / s["tls"] / "fullchain.pem"
        before = digest(cert)
        certbot(s, True)
        if digest(cert) != before:
            activate(s)
    elif action == "mini-tunnel":
        import mini_tunnel
        mini_tunnel.setup(s)
    elif action == "schedule":
        schedule()
    elif action == "manual":
        backup(s)
    elif action == "backup":
        backup(s, True)


def main():
    if os.geteuid():
        raise ValueError("Запустите sudo free-vpn")
    os.umask(0o077)
    if Path(__file__).parent != LIB:
        prepare(Path(sys.argv[2]), sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else "")
        watch()
        return
    action = sys.argv[1] if len(sys.argv) > 1 else ""
    if action == "worker":
        with lock():
            worker()
        return
    if PENDING.exists():
        if action in ("remove", "uninstall"):
            print("Установка не завершена. Можно отменить текущую попытку.")
            pending_menu(cancel=True)
        elif not action:
            pending_menu()
        return
    with lock():
        if not action:
            action = menu(read())
        dispatch(action, read())


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt) as exc:
        message = str(exc) if isinstance(exc, ValueError) else type(exc).__name__
        print("Операция прервана.", message, file=sys.stderr)
        if PENDING.exists() and "worker" in sys.argv:
            detail = type(exc).__name__
            if isinstance(exc, subprocess.CalledProcessError):
                detail += f" · {Path(exc.cmd[0]).name} · код {exc.returncode}"
            progress("Ошибка · " + detail)
        sys.exit(1)
