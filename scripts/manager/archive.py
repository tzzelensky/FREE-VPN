"""Portable, authenticated snapshots. Never extract paths supplied by tar directly."""

import hashlib
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

MAGIC = b"FREEVPN1"


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def manifest(root, source=False):
    result = {}
    for folder, dirs, names in os.walk(root, onerror=raise_error):
        if source:
            dirs[:] = [d for d in dirs if d not in ("node_modules", ".git")]
        elif Path(folder) == root:
            dirs[:] = [d for d in dirs if d != "sessions"]
        for name in dirs + names:
            path = Path(folder) / name
            if path.is_symlink() or not (path.is_dir() or path.is_file()):
                raise ValueError("Недопустимый файл " + name)
            if path.is_file():
                result[str(path.relative_to(root))] = digest(path)
    return result


def raise_error(error):
    raise error


def unpack(src, target, source=False):
    with tarfile.open(src, "r:*") as tar:
        for item in tar:
            name = Path(item.name)
            if name.is_absolute() or ".." in name.parts or not (item.isfile() or item.isdir()):
                raise ValueError("Небезопасный архив")
            if source and any(x in (".git", ".env", "node_modules") for x in name.parts):
                raise ValueError("Нужен чистый архив исходников")
            dest = target / name
            if item.isdir():
                dest.mkdir(parents=True, exist_ok=True)
            else:
                dest.parent.mkdir(parents=True, exist_ok=True)
                with tar.extractfile(item) as data, dest.open("xb") as out:
                    shutil.copyfileobj(data, out)


def crypt(src, dest, password, encrypt):
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

    with src.open("rb") as inp, dest.open("xb") as out:
        if encrypt:
            header = MAGIC + os.urandom(28)
            out.write(header)
            tag = None
        else:
            header = inp.read(36)
            if len(header) != 36 or not header.startswith(MAGIC):
                raise ValueError("Неизвестный формат")
            inp.seek(-16, 2)
            tag = inp.read(16)
            inp.seek(36)
        key = Scrypt(salt=header[8:24], length=32, n=2**16, r=8, p=1).derive(password.encode())
        cipher = Cipher(algorithms.AES(key), modes.GCM(header[24:], tag))
        ctx = cipher.encryptor() if encrypt else cipher.decryptor()
        ctx.authenticate_additional_data(header)
        left = src.stat().st_size - (0 if encrypt else 52)
        while left > 0:
            chunk = inp.read(min(left, 1024 * 1024))
            if not chunk:
                raise ValueError("Архив обрезан")
            out.write(ctx.update(chunk))
            left -= len(chunk)
        out.write(ctx.finalize())
        if encrypt:
            out.write(ctx.tag)


def sql(env, work, restore=False):
    db = env["MYSQL_DATABASE"]
    if not re.fullmatch(r"[a-zA-Z0-9_]+", db) or not env["MYSQL_USER"]:
        raise ValueError("Укажите отдельную базу и пользователя")
    opts = work / "client.cnf"
    settings = dict(
        host=env.get("MYSQL_HOST") or "127.0.0.1",
        port=int(env.get("MYSQL_PORT") or 3306),
        user=env["MYSQL_USER"],
        password=env.get("MYSQL_PASSWORD", ""),
    )
    if str(env.get("MYSQL_SSL", "")).lower() in ("1", "true", "yes", "on"):
        settings.update(ssl=1, **{"ssl-verify-server-cert": 1})
    opts.write_text(
        "[client]\n"
        + "".join(k + "=" + json.dumps(str(v), ensure_ascii=False) + "\n" for k, v in settings.items())
    )
    args = ["--defaults-file=" + str(opts)]
    dump = work / "database.sql"
    try:
        if restore:
            client = ["mariadb", *args, "--binary-mode", "--batch", "-N", db]
            if subprocess.check_output(client + ["-e", "SHOW TABLES"]).strip():
                raise ValueError("Целевая база не пуста")
            with dump.open("rb") as src:
                subprocess.run(client, stdin=src, stdout=subprocess.DEVNULL, check=True)
            subprocess.check_call(client + ["-e", "SELECT 1 FROM documents LIMIT 0"])
        else:
            with dump.open("xb") as out:
                subprocess.run(
                    [
                        "mariadb-dump",
                        *args,
                        "--single-transaction",
                        "--quick",
                        "--skip-lock-tables",
                        "--hex-blob",
                        "--no-tablespaces",
                        "--skip-add-drop-table",
                        db,
                    ],
                    stdout=out,
                    check=True,
                )
    finally:
        opts.unlink(missing_ok=True)


def snapshot(data, env, dest, password, version):
    if not env.get("APP_SECRET"):
        raise ValueError("Нет APP_SECRET")
    for k, v in env.items():
        if v and k.endswith(("_PATH", "_DIR")) and k != "DATA_PATH":
            raise ValueError("Нестандартное хранилище " + k + ". Перенесите файлы в стандартный каталог.")
    if env.get("DATA_PATH") != str(data / "data.json"):
        raise ValueError("Нестандартный DATA_PATH")
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        work = Path(tmp)
        files = manifest(data)
        meta = dict(version=version, files=files, mode=(env.get("STORAGE_MODE") or "json").strip().lower())
        if meta["mode"] not in ("json", "dual", "mysql"):
            raise ValueError("Неизвестный режим хранилища")
        if meta["mode"] != "mysql" and "data.json" not in files:
            raise ValueError("Отсутствует data.json")
        if meta["mode"] in ("dual", "mysql"):
            sql(env, work)
            meta["sql"] = digest(work / "database.sql")
        (work / "manifest.json").write_text(json.dumps(meta))
        with tarfile.open(work / "plain", "w:gz", dereference=True) as tar:
            for name in files:
                tar.add(data / name, "panel/" + name, recursive=False)
            tar.add(work / "manifest.json", "manifest.json")
            if "sql" in meta:
                tar.add(work / "database.sql", "database.sql")
        sealed = work / "sealed"
        crypt(work / "plain", sealed, password, True)
        verify(sealed, work / "check", password)
        os.link(sealed, dest)


def verify(src, work, password):
    work.mkdir(mode=0o700)
    plain = work / "plain"
    crypt(src, plain, password, False)
    unpack(plain, work)
    plain.unlink()
    meta = json.loads((work / "manifest.json").read_text())
    actual = manifest(work / "panel")
    if actual != meta["files"] or ".env" not in actual:
        raise ValueError("Состав копии не совпадает")
    if meta["mode"] in ("mysql", "dual") and digest(work / "database.sql") != meta["sql"]:
        raise ValueError("Повреждён дамп")
    for name in actual:
        if name.endswith(".json") and "/" not in name:
            json.loads((work / "panel" / name).read_text())
    return meta
