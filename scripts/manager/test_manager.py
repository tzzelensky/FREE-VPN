import io
import os
import secrets
import socket
import subprocess
import tarfile
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import call, patch

import archive
import host
import manager
from cryptography.exceptions import InvalidTag


class Tests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.data = self.root / "panel"
        self.data.mkdir()
        self.s = dict(
            data="panel", release="test", host="panel.example.org", local=host.free_port(22010), port=8443
        )
        self.password = secrets.token_urlsafe(24)
        for k, v in dict(DATA=self.root, APP=None, PASSWORD=self.root / "password").items():
            context = patch.object(host, k, v)
            context.start()
            self.addCleanup(context.stop)
        host.configure(self.s, dict(ADMIN_USER="admin", APP_SECRET=secrets.token_hex(40)), True)

    def test_inactive_is_not_an_error(self):
        def inactive(command, check, stdout):
            self.assertFalse(check)
            return subprocess.CompletedProcess(command, 3)

        with patch("subprocess.run", side_effect=inactive):
            self.assertFalse(host.ctl("is-active", manager.JOB))

    def test_resume_only_remaining_steps(self):
        pending = self.root / "install"
        host.save(pending, dict(self.s, step=4, reuse=True))
        with (
            patch.multiple(
                manager,
                PENDING=pending,
                ETC=self.root,
                DATA=self.root,
                SEED=self.root / "seed",
                PASSWORD=self.root / "unused",
                LOG=self.root / "log",
            ),
            patch.object(manager, "dependencies") as deps,
            patch.object(manager, "build") as build,
            patch.object(manager, "activate") as activate,
        ):
            manager.worker()
            deps.assert_not_called()
            build.assert_not_called()
            activate.assert_called_once()
            self.assertFalse(pending.exists())

    def test_backup_failure_prevents_removal(self):
        with (
            patch("builtins.input", side_effect=["2", "УДАЛИТЬ"]),
            patch.object(manager, "ask_password", return_value=self.password),
            patch.object(manager, "snapshot", side_effect=OSError()),
            patch.object(manager, "ctl") as ctl,
            patch.object(manager, "clean") as clean,
        ):
            with self.assertRaises(OSError):
                manager.remove(dict(self.s, version="1"))
            clean.assert_not_called()
            ctl.assert_called_with("start", manager.SERVICE)

    def test_concurrent_operations_blocked(self):
        with patch.object(manager, "ETC", self.root):
            with manager.lock(), self.assertRaises(ValueError), manager.lock():
                self.fail("overlapping operation")

    def test_renewal_target(self):
        target = dict(self.s, host="2001:db8::1", tls="qa")
        with patch.object(manager, "ETC", self.root), patch.object(host, "run") as run:
            host.certbot(target)
            args = run.call_args.args
            self.assertIn("--ip-address", args)
            self.assertIn("shortlived", args)
        self.assertIn("LoadCredential=key:", host.service(target))
        self.assertNotIn("LoadCredential", host.service(self.s))

    def test_loader(self):
        with patch.dict(os.environ, {"NO_COLOR": "1"}):
            first = manager.loader(1, 65, 80)
            self.assertIn("2/5  Сборка панели", first)
            self.assertIn("01:05", first)
            self.assertNotEqual(first, manager.loader(1, 65.2, 80))
            self.assertLess(len(manager.loader(1, 65, 32).removeprefix("\r\033[2K")), 32)

    def test_enter_leaves_installation_running(self):
        pending = self.root / "install"
        host.save(pending, {"step": 1})
        output = io.StringIO()
        output.isatty = lambda: True
        with (
            patch.object(manager, "PENDING", pending),
            patch.object(manager, "ctl", return_value=True) as ctl,
            patch.dict(os.environ, {"TERM": "xterm"}),
            patch("sys.stdout", output),
            patch("sys.stdin", io.StringIO("\n")),
            patch("select.select", return_value=([1], [], [])),
        ):
            manager.watch()
        ctl.assert_called_once_with("is-active", manager.JOB)
        self.assertTrue(pending.exists())
        self.assertTrue(output.getvalue().endswith("\r\033[2K"))

    def test_uninstall_requires_confirmation(self):
        with patch.object(manager, "clean") as clean, patch("builtins.input", side_effect=["3", "нет"]):
            manager.dispatch("uninstall", self.s)
            clean.assert_not_called()
        with patch.object(manager, "remove") as remove:
            manager.dispatch("remove", self.s)
            remove.assert_called_once_with(self.s)

    def test_github_revision_and_source(self):
        archive_file = self.root / "source.tar.gz"
        commit = "a" * 40
        with tarfile.open(archive_file, "w:gz", pax_headers={"comment": commit}) as tar:
            tar.addfile(tarfile.TarInfo("repo/file"))
        self.assertEqual(host.archive_revision(archive_file), commit)
        with patch.object(host, "ETC", self.root):
            (self.root / "test.revision").write_text(commit)
            unit = host.service(dict(self.s, source="owner/fork@dev"))
            self.assertIn("Environment=FREE_VPN_SOURCE=owner/fork@dev", unit)
            self.assertIn("Environment=FREE_VPN_REVISION=" + commit, unit)
            self.assertNotIn("/private/archive", host.service(dict(self.s, source="/private/archive")))
            with self.assertRaises(ValueError):
                host.service(dict(self.s, source="invalid source"))

    def test_address(self):
        for bad in ["-oProxyCommand=a", "https://a.com", "1.1.1.256", "a..com", "a.com/xx"]:
            with self.assertRaises(ValueError):
                host.host(bad)
        self.assertEqual(host.host("[2001:db8::1]"), "2001:db8::1")
        self.assertEqual(host.public(dict(self.s, tls="test", host="::1")), "https://[::1]:8443")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", self.s["local"]))
            self.assertFalse(host.available(self.s["local"]))
        (self.data / "panel_settings.json").write_text('{"security":{"panelAccessPath":"abc#123"}}')
        self.assertEqual(host.login_path(self.s), "/abc%23123")

    def test_occupied_port(self):
        with patch.object(host, "available", return_value=False), patch.object(host, "certbot") as cb:
            host.certificate(self.s)
            cb.assert_not_called()
            self.assertFalse(self.s["tls"])

    def test_snapshot(self):
        (self.data / "sessions").mkdir()
        (self.data / "sessions/session").write_text("private")
        (self.data / "data.json").write_text('{"users":[]}')
        (self.data / "files").mkdir()
        (self.data / "files/blob").write_bytes(os.urandom(2048))
        dest = self.root / "backup"
        archive.snapshot(self.data, host.env(self.s), dest, self.password, "1")
        self.assertNotIn(host.env(self.s)["APP_SECRET"].encode(), dest.read_bytes())
        work = self.root / "work"
        archive.verify(dest, work, self.password)
        self.assertEqual(archive.manifest(self.data), archive.manifest(work / "panel"))
        self.assertFalse((work / "panel/sessions").exists())
        with self.assertRaises(InvalidTag):
            archive.verify(dest, self.root / "wrong", "wrong password")
        with dest.open("r+b") as f:
            f.seek(48)
            b = f.read(1)
            f.seek(48)
            f.write(bytes([b[0] ^ 1]))
        with self.assertRaises(InvalidTag):
            archive.verify(dest, self.root / "corrupt", self.password)

    def test_fail_closed(self):
        values = host.env(self.s)
        with self.assertRaises(ValueError):
            archive.snapshot(
                self.data, dict(values, SURVEY_FILES_DIR="/external"), self.root / "copy", "x", "1"
            )
        with tarfile.open(self.root / "tar", "w") as tar:
            tar.addfile(tarfile.TarInfo("../outside"))
        with self.assertRaises(ValueError):
            archive.unpack(self.root / "tar", self.data)
        (self.data / "link").symlink_to(self.root)
        with self.assertRaises(ValueError):
            archive.manifest(self.data)

    def test_rollback(self):
        with patch.object(manager, "activate", side_effect=[ValueError(), None]) as act:
            with self.assertRaises(ValueError):
                manager.switch("old", "new")
            self.assertEqual(act.call_args_list, [call("new"), call("old")])

    def test_preserve_local(self):
        with patch.object(manager, "changed", return_value=True), patch.object(manager, "build") as build:
            with self.assertRaises(ValueError):
                manager.update(dict(release="edited"))
            build.assert_not_called()

    @unittest.skipUnless(os.getenv("MANAGED_SMOKE"), "requires managed frontend build and Chromium")
    def test_login(self):
        root = Path(__file__).resolve().parents[2]
        runtime = self.root / "run"
        runtime.mkdir()
        env = dict(
            PATH=os.environ["PATH"],
            HOME=str(self.root),
            FREE_VPN_RUNTIME=str(runtime),
            RKN_CHECK_ENABLED="0",
            DOTENV_CONFIG_PATH=str(host.envfile(self.s)),
        )
        proc = subprocess.Popen(["node", "dist/index.js"], env=env, cwd=root / "backend")
        try:
            for _ in range(80):
                if proc.poll() is not None:
                    self.fail("Server stopped")
                try:
                    host.check(self.s, host.PASSWORD.read_text())
                    break
                except OSError as err:
                    if hasattr(err, "code"):
                        print(err.url, err.code)
                        raise
                    time.sleep(0.25)
            else:
                self.fail("Not ready")
            self.assertFalse((runtime / "confirmed").exists())
            for key, expected in [(host.PASSWORD.read_bytes(), 0), (b"incorrect", 1)]:
                result = subprocess.run(
                    ["node", "scripts/verify-restore.mjs"],
                    env=env,
                    input=key,
                    cwd=root / "backend",
                    timeout=10,
                )
                self.assertEqual(result.returncode, expected)
            subprocess.run(
                [
                    "node",
                    "--input-type=module",
                    "-e",
                    """
import { chromium } from '@playwright/test';
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route('**/*', route => route.request().url().startsWith(process.env.BASE)
    ? route.continue() : route.abort());
  await page.goto(process.env.BASE + '/login');
  await page.getByLabel('Логин').fill('admin');
  await page.getByLabel('Пароль').fill(process.env.PASS);
  const marker = page.waitForResponse(r => r.url().endsWith('/api/auth/setup-confirm'));
  await page.getByRole('button', {name:'Войти'}).click();
  if ((await marker).status() !== 204) throw Error('not confirmed');
} finally { await browser.close(); }
""",
                ],
                cwd=root / "frontend",
                env={**os.environ, "BASE": host.public(self.s), "PASS": host.PASSWORD.read_text()},
                check=True,
                timeout=50,
            )
            self.assertEqual((runtime / "confirmed").read_text(), "local")
        finally:
            proc.terminate()
            proc.wait(timeout=10)


if __name__ == "__main__":
    unittest.main()
