import { managedUpdateCheck } from "../managedUpdates.js";
import { Router } from "express";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { requireAuth } from "../middleware/requireAuth.js";

const execFileAsync = promisify(execFile);
const router = Router();
router.use(requireAuth);

const UPDATE_CHECK_CACHE_TTL_MS = 5 * 60_000;
let cachedUpdateCheck: { at: number; currentVersion: string; payload: Record<string, unknown> } | null = null;
let inFlightUpdateCheck: Promise<{ status: number; payload: Record<string, unknown> }> | null = null;

function resolveAppRoot(): string {
  const fromEnv = (process.env.APP_ROOT ?? "").trim();
  if (fromEnv) return fromEnv;
  const cwd = process.cwd();
  const parent = path.dirname(cwd);
  if (fs.existsSync(path.join(parent, ".git")) || fs.existsSync(path.join(parent, "frontend"))) {
    return parent;
  }
  if (fs.existsSync(path.join(cwd, ".git"))) return cwd;
  return parent;
}

function readFrontendPanelVersion(appRoot: string): string {
  const file = path.join(appRoot, "frontend", "src", "panelVersion.ts");
  try {
    const text = fs.readFileSync(file, "utf8");
    const major = /PANEL_VERSION_MAJOR\s*=\s*(\d+)/.exec(text)?.[1];
    const minor = /PANEL_VERSION_MINOR\s*=\s*(\d+)/.exec(text)?.[1];
    if (major && minor) return `${major}.${String(Number(minor)).padStart(2, "0")}`;
  } catch {
    /* ignore */
  }
  return process.env.npm_package_version ?? "1.0.0";
}

const UPDATE_DISCARD_PATHS = [
  "backend/src/openapi/adminOpenApi.json",
  "frontend/tsconfig.tsbuildinfo",
];

async function discardLocalChangesForUpdate(appRoot: string): Promise<void> {
  const existing = UPDATE_DISCARD_PATHS.filter((rel) => fs.existsSync(path.join(appRoot, rel)));
  if (existing.length === 0) return;
  try {
    await git(appRoot, ["restore", "--source=HEAD", "--", ...existing]);
    return;
  } catch {
    /* git restore недоступен на старых git */
  }
  for (const rel of existing) {
    try {
      await git(appRoot, ["checkout", "--", rel]);
    } catch {
      /* ignore */
    }
  }
}

async function git(appRoot: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd: appRoot,
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return String(stdout ?? "").trim();
}

function requireSignedPanelUpdates(): boolean {
  const raw = String(process.env.PANEL_UPDATE_REQUIRE_SIGNED ?? "").trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "no" || raw === "off") return false;
  if (raw === "1" || raw === "true" || raw === "yes" || raw === "on") return true;
  // Default: on in production, off in test/dev
  return process.env.NODE_ENV === "production" && !process.env.VITEST;
}

/** Fail if tag is unsigned / untrusted when PANEL_UPDATE_REQUIRE_SIGNED is enabled. */
export async function assertTagSignature(appRoot: string, tag: string): Promise<void> {
  if (!requireSignedPanelUpdates()) return;
  try {
    await git(appRoot, ["verify-tag", tag]);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    throw Object.assign(new Error(`unsigned_or_untrusted_tag: ${tag}`), {
      code: "unsigned_or_untrusted_tag",
      detail,
    });
  }
}

function hasGitRepo(appRoot: string): boolean {
  return fs.existsSync(path.join(appRoot, ".git"));
}

/** Parse v1.2 / v1.2.3 style tags → comparable tuple. */
export function parseVersionTag(tag: string): number[] | null {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/i.exec(String(tag).trim());
  if (!m) return null;
  return [Number(m[1]) || 0, Number(m[2]) || 0, Number(m[3]) || 0];
}

export function compareVersionTuples(a: number[], b: number[]): number {
  for (let i = 0; i < 3; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * List annotated tags matching v* (objecttype=tag), pick newest by semver.
 * Does not use origin/main tip. Lightweight tags are ignored.
 */
export async function resolveLatestUpdateTag(appRoot: string): Promise<{
  tag: string | null;
  sha: string | null;
  tags: string[];
}> {
  await git(appRoot, ["fetch", "--prune", "--tags", "origin"]);
  let raw = "";
  try {
    // %(objecttype) is "tag" for annotated, "commit" for lightweight
    raw = await git(appRoot, [
      "for-each-ref",
      "--format=%(objecttype)\t%(refname:short)",
      "refs/tags/v*",
    ]);
  } catch {
    raw = "";
  }
  const tags = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [objectType, name] = line.split("\t");
      if (objectType !== "tag" || !name) return null;
      return parseVersionTag(name) ? name : null;
    })
    .filter((t): t is string => Boolean(t));
  if (tags.length === 0) {
    return { tag: null, sha: null, tags: [] };
  }
  tags.sort((x, y) => {
    const vx = parseVersionTag(x)!;
    const vy = parseVersionTag(y)!;
    return compareVersionTuples(vy, vx);
  });
  const tag = tags[0]!;
  let sha = "";
  try {
    sha = await git(appRoot, ["rev-parse", `${tag}^{commit}`]);
  } catch {
    sha = await git(appRoot, ["rev-parse", tag]);
  }
  return { tag, sha, tags };
}

async function runUpdateCheck(appRoot: string, currentVersion: string): Promise<{ status: number; payload: Record<string, unknown> }> {
  if (process.env.FREE_VPN_RUNTIME) return managedUpdateCheck(appRoot, currentVersion);
  if (!hasGitRepo(appRoot) || !(await git(appRoot, ["remote"]).catch(() => "")).split("\n").includes("origin")) {
    return {
      status: 200,
      payload: {
        ok: true,
        gitAvailable: false,
        updateAvailable: false,
        localSha: null,
        remoteSha: null,
        behindCount: 0,
        branch: null,
        latestTag: null,
        currentVersion,
        message: "Обновление через git недоступно (нет репозитория или не задан origin).",
      },
    };
  }
  try {
    const localSha = await git(appRoot, ["rev-parse", "HEAD"]);
    const branch =
      (await git(appRoot, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "HEAD")) || "HEAD";
    const latest = await resolveLatestUpdateTag(appRoot);
    if (!latest.tag || !latest.sha) {
      return {
        status: 200,
        payload: {
          ok: true,
          gitAvailable: true,
          updateAvailable: false,
          localSha: localSha.slice(0, 12),
          remoteSha: null,
          behindCount: 0,
          branch,
          latestTag: null,
          currentVersion,
          message:
            "Обновления только с annotated/semver тегов v*. На origin нет подходящих тегов — tip main не используется.",
        },
      };
    }
    const updateAvailable = latest.sha !== localSha;
    return {
      status: 200,
      payload: {
        ok: true,
        gitAvailable: true,
        updateAvailable,
        localSha: localSha.slice(0, 12),
        remoteSha: latest.sha.slice(0, 12),
        behindCount: updateAvailable ? 1 : 0,
        branch,
        latestTag: latest.tag,
        currentVersion,
        message: updateAvailable
          ? `Доступен релиз ${latest.tag}`
          : `Установлена актуальная версия (тег ${latest.tag}).`,
      },
    };
  } catch (e) {
    return {
      status: 500,
      payload: {
        ok: false,
        gitAvailable: true,
        updateAvailable: false,
        localSha: null,
        remoteSha: null,
        behindCount: 0,
        branch: null,
        latestTag: null,
        currentVersion,
        error: "update_check_failed",
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

router.get("/check", async (req, res) => {
  const appRoot = resolveAppRoot();
  const currentVersion = readFrontendPanelVersion(appRoot);
  const force = req.query.force === "1" || req.query.force === "true";

  if (
    !force &&
    cachedUpdateCheck &&
    cachedUpdateCheck.currentVersion === currentVersion &&
    Date.now() - cachedUpdateCheck.at < UPDATE_CHECK_CACHE_TTL_MS
  ) {
    res.json(cachedUpdateCheck.payload);
    return;
  }

  if (!inFlightUpdateCheck || force) {
    const p = runUpdateCheck(appRoot, currentVersion).finally(() => {
      if (inFlightUpdateCheck === p) inFlightUpdateCheck = null;
    });
    inFlightUpdateCheck = p;
  }

  const result = await inFlightUpdateCheck;
  if (result.status === 200 && result.payload.ok) {
    cachedUpdateCheck = { at: Date.now(), currentVersion, payload: result.payload };
  }
  if (result.status !== 200) {
    res.status(result.status).json(result.payload);
    return;
  }
  res.json(result.payload);
});

router.post("/apply", async (_req, res) => {
  if ((process.env.VITEST || process.env.NODE_ENV === "test") && process.env.ALLOW_PANEL_UPDATE_IN_TEST !== "1") {
    res.status(400).json({
      error: "disabled_in_test",
      message: "Применение обновлений отключено в тестовой среде.",
    });
    return;
  }
  const appRoot = resolveAppRoot();
  if (!hasGitRepo(appRoot) || !(await git(appRoot, ["remote"]).catch(() => "")).split("\n").includes("origin")) {
    res.status(400).json({
      error: "git_unavailable",
      message: "Обновление через git недоступно.",
    });
    return;
  }
  try {
    const localSha = await git(appRoot, ["rev-parse", "HEAD"]);
    const latest = await resolveLatestUpdateTag(appRoot);
    if (!latest.tag || !latest.sha) {
      res.status(400).json({
        error: "no_release_tags",
        message: "Нет semver-тегов v* для обновления. Pull с main отключён.",
      });
      return;
    }
    if (latest.sha === localSha) {
      res.status(400).json({ error: "already_up_to_date", message: "Обновлений нет." });
      return;
    }

    try {
      await assertTagSignature(appRoot, latest.tag);
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === "unsigned_or_untrusted_tag") {
        res.status(400).json({
          error: "unsigned_or_untrusted_tag",
          message:
            `Тег ${latest.tag} не проходит git verify-tag. Настройте allowed signers / GPG и подписывайте релизы.`,
          detail: (e as { detail?: string }).detail,
        });
        return;
      }
      throw e;
    }

    await discardLocalChangesForUpdate(appRoot);

    // Checkout the release tag only (never origin/main tip).
    await git(appRoot, ["checkout", "--force", latest.tag]);

    const newVersion = readFrontendPanelVersion(appRoot);
    res.json({
      ok: true,
      behindApplied: 1,
      currentVersion: newVersion,
      latestTag: latest.tag,
      message: `Обновление до ${latest.tag} скачано. Идёт сборка и перезапуск…`,
      restarting: true,
    });

    void runUpdateBuildAndRestart(appRoot).catch((e) => {
      console.error("[panel-update] background apply failed:", e instanceof Error ? e.message : e);
    });
  } catch (e) {
    res.status(500).json({
      error: "update_apply_failed",
      message: e instanceof Error ? e.message : String(e),
    });
  }
});

async function runUpdateBuildAndRestart(appRoot: string): Promise<void> {
  const runNpm = async (subdir: string) => {
    await execFileAsync(
      "bash",
      ["-lc", `cd '${appRoot}/${subdir}' && npm ci && npm run build`],
      {
        timeout: 15 * 60_000,
        maxBuffer: 16 * 1024 * 1024,
        env: process.env,
      },
    );
  };
  await runNpm("backend");
  await runNpm("frontend");
  await new Promise<void>((resolve) => {
    execFile(
      "bash",
      [
        "-lc",
        "sudo -n /bin/systemctl restart vpn-admin-api 2>/dev/null || sudo -n /usr/bin/systemctl restart vpn-admin-api 2>/dev/null || true",
      ],
      { timeout: 30_000 },
      (err) => {
        if (err) console.error("[panel-update] restart failed:", err.message);
        resolve();
      },
    );
  });
}

export default router;
