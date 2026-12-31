import { createHash } from "node:crypto";
import type { Client } from "ssh2";
import type { ServerRow } from "./db.js";
import { cidr24, isIpv4, SCANNER_SHA256, SCANNER_VERSION } from "./realityScanParse.js";
import type { ServerSubscriptionSettings } from "./serverSubscriptionSettings.js";
import {
  applySubscriptionSettingsToServer,
  serverToSshConfig,
  shellQuote,
  sshExecOn,
  withSsh,
  type ApplySubscriptionResult,
  type SshConfig,
} from "./ssh.js";
import { testHooksEnabled } from "./testHooks.js";

export const SCANNER_DIR = "/usr/local/lib/vpnpanel";
export const SCAN_WORK_DIR = "/var/tmp/vpnpanel-reality-scan";
const SCAN_MAX_SECONDS = 900;

export type ScanStartOptions = { jobId: string; threads: number; timeoutSec: number };

/** Всё, что подбор SNI делает на узле по SSH. */
export type RealityScanRemote = {
  start(server: ServerRow, opts: ScanStartOptions): Promise<{ pid: number; cidr: string; node_ip: string }>;
  status(server: ServerRow, jobId: string, pid: number | null): Promise<string>;
  cancel(server: ServerRow, jobId: string, pid: number | null): Promise<void>;
  /** Сырой вывод: секции `== openssl`, `== curl`, `== dns` (см. parseVerifyOutput). */
  verify(server: ServerRow, ip: string, domain: string): Promise<string>;
  applySettings(
    server: ServerRow,
    opts: { configPath: string; settings: ServerSubscriptionSettings; clientEntries: Parameters<typeof applySubscriptionSettingsToServer>[1]["clientEntries"] },
  ): Promise<ApplySubscriptionResult>;
};

export function sshCfgOf(row: ServerRow): SshConfig {
  return serverToSshConfig(row);
}

function binaryPath(): string {
  return `${SCANNER_DIR}/RealiTLScanner-${SCANNER_VERSION}`;
}

function releaseUrl(arch: "amd64" | "arm64"): string {
  return `https://github.com/XTLS/RealiTLScanner/releases/download/${SCANNER_VERSION}/RealiTLScanner-linux-${arch}`;
}

async function run(conn: Client, cmd: string): Promise<string> {
  const r = await sshExecOn(conn, cmd);
  return `${r.stdout}${r.stderr ? `\n${r.stderr}` : ""}`.trim();
}

function uploadBuffer(conn: Client, remotePath: string, data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      sftp.writeFile(remotePath, data, (e2) => (e2 ? reject(e2) : resolve()));
    });
  });
}

/** Бинарник сканера на узле: релиз с GitHub со сверкой sha256; если узел не достаёт GitHub — качает панель и заливает по SFTP. */
async function ensureScannerBinary(conn: Client): Promise<string> {
  const arch = (await run(conn, "uname -m")).trim();
  const a = arch === "x86_64" || arch === "amd64" ? "amd64" : arch === "aarch64" || arch === "arm64" ? "arm64" : null;
  if (!a) throw new Error(`Архитектура узла ${arch} не поддерживается сканером`);
  const sha = SCANNER_SHA256[a];
  const bin = binaryPath();
  const check = (p: string) => `echo ${shellQuote(`${sha}  ${p}`)} | sha256sum -c --status`;
  if ((await run(conn, `[ -x ${shellQuote(bin)} ] && ${check(bin)} && echo READY`)).includes("READY")) return bin;
  const tmp = `${bin}.tmp`;
  const url = shellQuote(releaseUrl(a));
  const fetched = await run(
    conn,
    `mkdir -p ${SCANNER_DIR} && rm -f ${shellQuote(tmp)} && ` +
      `(curl -fsSL --max-time 120 -o ${shellQuote(tmp)} ${url} || wget -q -T 120 -O ${shellQuote(tmp)} ${url}) && ` +
      `${check(tmp)} && echo FETCHED`,
  );
  if (!fetched.includes("FETCHED")) {
    const res = await fetch(releaseUrl(a));
    if (!res.ok) throw new Error(`Не удалось скачать RealiTLScanner: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (createHash("sha256").update(buf).digest("hex") !== sha) throw new Error("sha256 скачанного RealiTLScanner не совпал");
    await run(conn, `mkdir -p ${SCANNER_DIR}`);
    await uploadBuffer(conn, tmp, buf);
    if (!(await run(conn, `${check(tmp)} && echo UPLOADED`)).includes("UPLOADED")) {
      throw new Error("sha256 залитого RealiTLScanner не совпал");
    }
  }
  await run(conn, `chmod 755 ${shellQuote(tmp)} && mv -f ${shellQuote(tmp)} ${shellQuote(bin)}`);
  return bin;
}

async function nodeIpv4(conn: Client, host: string): Promise<string> {
  if (isIpv4(host)) return host.trim();
  const out = await run(conn, `getent ahostsv4 ${shellQuote(host)} | awk '{print $1}' | head -1`);
  const ip = out.split(/\s+/)[0] ?? "";
  if (!isIpv4(ip)) throw new Error(`Не удалось определить IPv4 узла ${host}`);
  return ip;
}

function jobFile(jobId: string, ext: string): string {
  return `${SCAN_WORK_DIR}/${jobId.replace(/[^a-zA-Z0-9_-]/g, "")}.${ext}`;
}

export function buildScanCommand(bin: string, cidr: string, jobId: string, threads: number, timeoutSec: number): string {
  const csv = jobFile(jobId, "csv");
  const log = jobFile(jobId, "log");
  const exit = jobFile(jobId, "exit");
  const inner =
    `timeout ${SCAN_MAX_SECONDS} ${shellQuote(bin)} -addr ${shellQuote(cidr)} -port 443 ` +
    `-thread ${threads} -timeout ${timeoutSec} -v -out ${shellQuote(csv)} > ${shellQuote(log)} 2>&1; echo $? > ${shellQuote(exit)}`;
  return (
    `mkdir -p ${SCAN_WORK_DIR} && rm -f ${shellQuote(csv)} ${shellQuote(log)} ${shellQuote(exit)} && ` +
    `(setsid sh -c ${shellQuote(inner)} > /dev/null 2>&1 < /dev/null & echo $!)`
  );
}

export function buildStatusCommand(jobId: string, pid: number | null): string {
  const csv = jobFile(jobId, "csv");
  const log = jobFile(jobId, "log");
  const exit = jobFile(jobId, "exit");
  const alive = pid ? `kill -0 ${Math.floor(pid)} 2>/dev/null` : "false";
  return [
    `if [ -f ${shellQuote(exit)} ]; then echo "EXIT $(cat ${shellQuote(exit)})"; elif ${alive}; then echo RUNNING; else echo GONE; fi`,
    `n=$(grep -cE 'Cannot dial|TLS handshake failed|Connected to target|Failed to get IP' ${shellQuote(log)} 2>/dev/null); echo "PROGRESS \${n:-0}"`,
    `echo "== log"; tail -n 3 ${shellQuote(log)} 2>/dev/null`,
    `if [ -f ${shellQuote(exit)} ]; then echo "== csv"; cat ${shellQuote(csv)} 2>/dev/null; fi`,
  ].join("; ");
}

export function buildVerifyCommand(ip: string, domain: string): string {
  const d = shellQuote(domain);
  return [
    `echo "== openssl"`,
    `echo | timeout 10 openssl s_client -connect ${shellQuote(`${ip}:443`)} -servername ${d} -alpn h2 -tls1_3 2>&1 | grep -E 'TLSv1|ALPN protocol|Server Temp Key|Negotiated TLS1.3 group|Verify return code'`,
    `echo "== curl"`,
    `curl -so /dev/null --max-time 10 --resolve ${shellQuote(`${domain}:443:${ip}`)} -w '%{http_code} %{time_appconnect} %{redirect_url}\\n' ${shellQuote(`https://${domain}/`)}; echo "rc=$?"`,
    `echo "== dns"`,
    `getent ahostsv4 ${d} | awk '{print $1}' | sort -u`,
  ].join("; ");
}

const realRemote: RealityScanRemote = {
  async start(server, opts) {
    return withSsh(sshCfgOf(server), async (conn) => {
      const bin = await ensureScannerBinary(conn);
      const node_ip = await nodeIpv4(conn, server.host);
      const cidr = cidr24(node_ip);
      const out = await run(conn, buildScanCommand(bin, cidr, opts.jobId, opts.threads, opts.timeoutSec));
      const pid = Number(out.split(/\s+/).pop());
      if (!Number.isFinite(pid) || pid <= 0) throw new Error(`Сканер не запустился: ${out.slice(0, 300)}`);
      return { pid, cidr, node_ip };
    });
  },
  async status(server, jobId, pid) {
    return withSsh(sshCfgOf(server), (conn) => run(conn, buildStatusCommand(jobId, pid)));
  },
  async cancel(server, jobId, pid) {
    await withSsh(sshCfgOf(server), (conn) =>
      run(
        conn,
        `${pid ? `kill -TERM -- -${Math.floor(pid)} 2>/dev/null; ` : ""}echo 143 > ${shellQuote(jobFile(jobId, "exit"))}`,
      ),
    );
  },
  async verify(server, ip, domain) {
    return withSsh(sshCfgOf(server), (conn) => run(conn, buildVerifyCommand(ip, domain)));
  },
  async applySettings(server, opts) {
    return applySubscriptionSettingsToServer(sshCfgOf(server), opts);
  },
};

export type FakeRealityRemoteConfig = {
  node_ip: string;
  csv: string;
  /** Сколько опросов статуса задание остаётся «в работе». */
  running_polls: number;
  exit_code: number;
  start_error: string;
  /** Вывод проверки по домену; без записи — verify_default. */
  verify_outputs: Record<string, string>;
  verify_default: string;
  apply_ok: boolean;
};

export type FakeRealityRemoteCall = { op: string; args: Record<string, unknown>; at: string };

export function goodVerifyOutput(ip: string, code = 200): string {
  return [
    "== openssl",
    "New, TLSv1.3, Cipher is TLS_AES_128_GCM_SHA256",
    "Server Temp Key: X25519, 253 bits",
    "ALPN protocol: h2",
    "Verify return code: 0 (ok)",
    "== curl",
    `${code} 0.031 `,
    "rc=0",
    "== dns",
    ip,
  ].join("\n");
}

function defaultFakeConfig(): FakeRealityRemoteConfig {
  return {
    node_ip: "192.0.2.10",
    csv: "IP,ORIGIN,TLS,ALPN,CURVE,CERT_LENGTH,CERT_SIGNATURE,CERT_PUBLICKEY,CERT_DOMAIN,CERT_ISSUER,GEO_CODE\n",
    running_polls: 0,
    exit_code: 0,
    start_error: "",
    verify_outputs: {},
    verify_default: "",
    apply_ok: true,
  };
}

let fakeConfig = defaultFakeConfig();
let fakeCalls: FakeRealityRemoteCall[] = [];
let fakePolls = 0;

function record(op: string, args: Record<string, unknown>): void {
  fakeCalls.push({ op, args, at: new Date().toISOString() });
}

const fakeRemote: RealityScanRemote = {
  async start(server, opts) {
    record("start", { server_id: server.id, job_id: opts.jobId, threads: opts.threads, timeout_sec: opts.timeoutSec });
    if (fakeConfig.start_error) throw new Error(fakeConfig.start_error);
    fakePolls = fakeConfig.running_polls;
    return { pid: 4242, cidr: cidr24(fakeConfig.node_ip), node_ip: fakeConfig.node_ip };
  },
  async status(server, jobId) {
    record("status", { server_id: server.id, job_id: jobId });
    if (fakePolls > 0) {
      fakePolls--;
      return `RUNNING\nPROGRESS 128\n== log\nlevel=DEBUG msg="Cannot dial" target=192.0.2.77:443`;
    }
    return `EXIT ${fakeConfig.exit_code}\nPROGRESS 256\n== log\nlevel=INFO msg="Scanning completed"\n== csv\n${fakeConfig.csv}`;
  },
  async cancel(server, jobId) {
    record("cancel", { server_id: server.id, job_id: jobId });
    fakePolls = 0;
  },
  async verify(server, ip, domain) {
    record("verify", { server_id: server.id, ip, domain });
    return fakeConfig.verify_outputs[domain] ?? (fakeConfig.verify_default || goodVerifyOutput(ip));
  },
  async applySettings(server, opts) {
    record("apply", { server_id: server.id, server_name: opts.settings.reality.server_name, config_path: opts.configPath });
    if (!fakeConfig.apply_ok) return { ok: false, detail: "fake apply failed" };
    return {
      ok: true,
      detail: "fake apply",
      appliedPort: opts.settings.vless_port,
      publicKey: opts.settings.reality.public_key,
      privateKey: opts.settings.reality.private_key,
    };
  },
};

export function realityScanRemote(): RealityScanRemote {
  return testHooksEnabled() ? fakeRemote : realRemote;
}

export function configureFakeRealityRemote(patch: Partial<FakeRealityRemoteConfig>): FakeRealityRemoteConfig {
  fakeConfig = { ...fakeConfig, ...patch };
  return fakeConfig;
}

export function resetFakeRealityRemote(): void {
  fakeConfig = defaultFakeConfig();
  fakeCalls = [];
  fakePolls = 0;
}

export function listFakeRealityRemoteCalls(): FakeRealityRemoteCall[] {
  return fakeCalls.slice();
}
