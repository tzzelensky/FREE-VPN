"""Integration test against a disposable local MariaDB only."""

import secrets
import subprocess as sp
import tempfile
import time
from pathlib import Path

import archive
import host


def test_round_trip(root):
    port = host.free_port(23106)
    data = root / "db-server"
    password = secrets.token_hex(18)
    sp.run(
        [
            "mariadb-install-db",
            "--no-defaults",
            f"--datadir={data}",
            "--auth-root-authentication-method=socket",
        ],
        check=True,
        stdout=sp.DEVNULL,
    )
    sock = root / "m.sock"
    server = sp.Popen(
        [
            "mariadbd",
            "--no-defaults",
            f"--datadir={data}",
            "--bind-address=127.0.0.1",
            f"--port={port}",
            f"--socket={sock}",
            f"--pid-file={root}/pid",
            f"--log-error={root}/mysql.log",
        ]
    )
    try:
        for i in range(120):
            if server.poll() is not None:
                raise RuntimeError((root / "mysql.log").read_text())
            if sock.exists():
                break
            time.sleep(0.1)
        client = ["mariadb", "--no-defaults", f"--socket={sock}", "--batch", "-N"]
        sp.run(
            client,
            input=f"""
            CREATE DATABASE source_test;
            CREATE DATABASE target_test;
            CREATE USER 'tester'@'127.0.0.1' IDENTIFIED BY '{password}';
            GRANT ALL ON source_test.* TO 'tester'@'127.0.0.1';
            GRANT ALL ON target_test.* TO 'tester'@'127.0.0.1';
            CREATE TABLE source_test.documents (id int PRIMARY KEY, payload blob);
            INSERT INTO source_test.documents VALUES (1, 0x000102FF);
            """,
            text=True,
            check=True,
        )
        for mode in ("mysql", "dual"):
            data = root / mode
            data.mkdir()
            env = dict(
                MYSQL_HOST="127.0.0.1",
                MYSQL_PORT=str(port),
                MYSQL_USER="tester",
                MYSQL_PASSWORD=password,
                MYSQL_DATABASE="source_test",
                APP_SECRET=password,
                DATA_PATH=str(data / "data.json"),
                STORAGE_MODE=mode,
            )
            (data / ".env").write_text("".join(f"{k}={v}\n" for k, v in env.items()))
            (data / "data.json").write_text("{}")
            (data / "file").write_bytes(b"file")
            dest = root / (mode + ".fvpn")
            archive.snapshot(data, env, dest, password, "test")
            work = root / (mode + "_restore")
            archive.verify(dest, work, password)
            assert (work / "panel/file").read_bytes() == b"file"
            env["MYSQL_DATABASE"] = "target_test"
            archive.sql(env, work, True)
            assert (
                sp.check_output(client + ["-e", "SELECT HEX(payload) FROM target_test.documents"]).strip()
                == b"000102FF"
            )
            try:
                archive.sql(env, work, True)
            except ValueError:
                pass
            else:
                raise AssertionError("nonempty database accepted")
            sp.run(client + ["-e", "DROP TABLE target_test.documents"], check=True)
            print(mode, "OK")
    finally:
        server.terminate()
        server.wait(timeout=20)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        test_round_trip(Path(tmp))
