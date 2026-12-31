import type { Client } from "ssh2";
import { listServersOrdered, type ServerRow } from "../db.js";
import { getPanelSettings } from "../panelSettings.js";
import { shellQuote, withSsh, type SshConfig } from "../ssh.js";

/** Хост узла панели, через который ходим в Gemini (из настроек панели или GEMINI_SSH_HOST). */
export function resolveGeminiSshHopHost(): string {
  const fromSettings = String(getPanelSettings().telegram.geminiSshHost ?? "").trim();
  if (fromSettings) return fromSettings;
  return String(process.env.GEMINI_SSH_HOST ?? "").trim();
}

const REQUEST_TIMEOUT_MS = 55_000;

const REMOTE_PY = [
  "import sys,urllib.request,urllib.error",
  "url=sys.argv[1]",
  "timeout=int(sys.argv[2]) if len(sys.argv)>2 else 50",
  "raw=sys.stdin.buffer.read()",
  "i=raw.find(b'\\n')",
  "key=raw[:i].decode()",
  "body=raw[i+1:]",
  "req=urllib.request.Request(url,data=body,method='POST',headers={'Content-Type':'application/json','x-goog-api-key':key})",
  "try:",
  " r=urllib.request.urlopen(req,timeout=timeout); status=r.status; data=r.read()",
  "except urllib.error.HTTPError as e:",
  " status=e.code; data=e.read()",
  "except Exception as e:",
  " sys.stderr.write(str(e)); sys.exit(1)",
  "sys.stdout.buffer.write(('HTTPSTATUS:%d\\n'%status).encode()); sys.stdout.buffer.write(data)",
].join("\n");


function hopServer(): ServerRow {
  const host = resolveGeminiSshHopHost();
  if (!host) {
    throw new Error("gemini_ssh_hop_not_configured");
  }
  const row = listServersOrdered().find((s) => s.host.trim() === host);
  if (!row) {
    throw new Error("gemini_ssh_hop_not_found");
  }
  return row;
}

function hopSshConfig(row: ServerRow): SshConfig {
  return {
    host: row.host.trim(),
    port: row.ssh_port > 0 ? row.ssh_port : 22,
    username: row.ssh_user.trim() || "root",
    passwordEnc: row.ssh_password_enc,
    privateKeyEnc: row.ssh_key_enc,
    authMethod: row.ssh_auth_method === "key" ? "key" : "password",
    hostKeySha256: row.ssh_host_key_sha256 ?? "",
    serverId: row.id,
    readyTimeoutMs: 20_000,
  };
}

function validateHttpUrl(raw: string): string {
  const u = new URL(raw);
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new Error("gemini_ssh_hop_invalid_url_scheme");
  }
  return u.toString();
}

function headerValue(raw: RequestInit["headers"], name: string): string {
  if (!raw) return "";
  const want = name.toLowerCase();
  const entries =
    raw instanceof Headers
      ? [...raw.entries()]
      : Array.isArray(raw)
        ? raw
        : Object.entries(raw as Record<string, string>);
  for (const [k, v] of entries) {
    if (String(k).toLowerCase() === want) return String(v ?? "");
  }
  return "";
}

function execStdin(
  conn: Client,
  cmd: string,
  stdin: Buffer,
  timeoutMs: number,
): Promise<{ code: number | null; stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("gemini_ssh_hop_timeout"));
    }, timeoutMs);
    conn.exec(cmd, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }
      const chunks: Buffer[] = [];
      let stderr = "";
      stream.on("data", (d: Buffer) => chunks.push(d));
      stream.stderr.on("data", (d: Buffer) => {
        stderr += d.toString();
      });
      stream.on("close", (code: number | null) => {
        clearTimeout(timer);
        resolve({ code, stdout: Buffer.concat(chunks), stderr });
      });
      stream.on("error", (e: Error) => {
        clearTimeout(timer);
        reject(e);
      });
      stream.end(stdin);
    });
  });
}

function parseHopStdout(stdout: Buffer): { status: number; body: Buffer } {
  const nl = stdout.indexOf(0x0a);
  if (nl < 0) {
    throw new Error(stdout.toString("utf8").trim().slice(0, 240) || "gemini_ssh_hop_bad_response");
  }
  const first = stdout.subarray(0, nl).toString("utf8").trim();
  const m = /^HTTPSTATUS:(\d+)$/.exec(first);
  if (!m) {
    throw new Error((first || "gemini_ssh_hop_bad_response").slice(0, 240));
  }
  return { status: Number(m[1]), body: stdout.subarray(nl + 1) };
}

async function fetchViaHop(conn: Client, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const safeUrl = validateHttpUrl(url);
  const apiKey = headerValue(init.headers, "x-goog-api-key");
  if (!apiKey) throw new Error("gemini_not_configured");
  const body =
    typeof init.body === "string" ? Buffer.from(init.body, "utf8") : Buffer.from(String(init.body ?? ""), "utf8");
  const stdin = Buffer.concat([Buffer.from(`${apiKey}\n`, "utf8"), body]);
  const b64 = Buffer.from(REMOTE_PY, "utf8").toString("base64");
  const pyTimeout = Math.max(20, Math.floor(timeoutMs / 1000) - 5);
  const cmd = `python3 -c 'exec(__import__("base64").b64decode("${b64}").decode())' ${shellQuote(safeUrl)} ${pyTimeout}`;
  const { code, stdout, stderr } = await execStdin(conn, cmd, stdin, timeoutMs);
  if (!stdout.length) {
    throw new Error((stderr || `ssh_exec_exit_${code ?? "null"}`).slice(0, 240));
  }
  const { status, body: resBody } = parseHopStdout(stdout);
  if (!status) {
    throw new Error((stderr || stdout.toString("utf8")).trim().slice(0, 240) || "gemini_ssh_hop_bad_response");
  }
  return new Response(new Uint8Array(resBody), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function geminiFetchViaSshHop(
  url: string,
  init: RequestInit,
  timeoutMs?: number,
): Promise<Response> {
  const waitMs = timeoutMs ?? REQUEST_TIMEOUT_MS;
  const cfg = hopSshConfig(hopServer());
  return withSsh(cfg, (conn) => fetchViaHop(conn, url, init, waitMs));
}
