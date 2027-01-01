import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

const official = "tzzelensky/FREE-VPN@main";
const shaPattern = /^[0-9a-f]{40}$/;

async function github(endpoint: string) {
  const response = await fetch("https://api.github.com/repos/" + endpoint, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "FREE-VPN-panel" },
    signal: AbortSignal.timeout(12_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

// Older managers unpacked GitHub archives without saving the commit.
// Compare tracked files locally. No local paths, file contents or hashes leave the host.
async function matchesTree(root: string, repo: string, sha: string): Promise<boolean> {
  const data = await github(repo + "/git/trees/" + sha + "?recursive=1");
  if (data.truncated || !Array.isArray(data.tree) || !data.tree.length) throw new Error("invalid_tree");
  let compared = 0;
  for (const entry of data.tree) {
    if (entry.type !== "blob" || entry.path === "backend/src/openapi/adminOpenApi.json") continue;
    if (typeof entry.path !== "string" || entry.path.startsWith("/") || entry.path.split("/").includes("..")
        || !shaPattern.test(entry.sha)) throw new Error("invalid_tree");
    const file = await readFile(path.join(root, entry.path)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!file) return false;
    const hash = createHash("sha1").update("blob " + file.length + "\0").update(file).digest("hex");
    if (hash !== entry.sha) return false;
    compared++;
  }
  if (!compared) throw new Error("empty_tree");
  return true;
}

export async function managedUpdateCheck(root: string, currentVersion: string) {
  const source = process.env.FREE_VPN_SOURCE || official;
  const revision = process.env.FREE_VPN_REVISION ?? "";
  const installed = shaPattern.test(revision) ? revision : null;
  const archive = source === "archive";
  const target = archive ? official : source;
  const result = (values: Record<string, unknown>) => ({
    status: 200,
    payload: {
      managed: true, ok: true, gitAvailable: true, currentVersion, branch: null,
      localSha: installed?.slice(0, 12) ?? null, remoteSha: null, latestTag: null,
      updateAvailable: false, behindCount: 0, ...values,
    },
  });
  try {
    if (!/^[\w-]+\/[\w.-]+@[\w./-]+$/.test(target) || target.includes("..")) throw new Error("invalid_source");
    const [repo, branch] = target.split("@");
    const remote = await github(repo + "/commits/" + encodeURIComponent(branch));
    const sha = remote.sha;
    if (typeof sha !== "string" || !shaPattern.test(sha)) throw new Error("invalid_commit");
    const same = installed ? installed === sha : await matchesTree(root, repo, sha);
    const label = repo + " · " + branch;
    return result({
      branch, remoteSha: sha.slice(0, 12), localSha: same ? sha.slice(0, 12) : installed?.slice(0, 12) ?? null,
      updateAvailable: !same, behindCount: same ? 0 : 1,
      message: same ? label + " · Версия совпадает с GitHub."
        : label + " · На GitHub другая версия. Для установки выполните sudo free-vpn и выберите 1 → "
          + (archive || !process.env.FREE_VPN_SOURCE ? "2 (официальный репозиторий)." : "1 (текущий источник)."),
    });
  } catch (error) {
    const status = error instanceof Error ? error.message : "";
    const message = status === "404" ? "GitHub не нашёл репозиторий или ветку."
      : status === "403" || status === "429" ? "GitHub ограничил запросы. Повторите проверку позже."
      : "Не удалось получить версию с GitHub. Повторите проверку позже.";
    return result({ ok: false, message });
  }
}
