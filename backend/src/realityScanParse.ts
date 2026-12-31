/** Разбор вывода RealiTLScanner и проверок кандидатов на роль Reality dest/SNI (без SSH и БД). */

export const SCANNER_VERSION = "v0.2.3";
export const SCANNER_SHA256: Record<"amd64" | "arm64", string> = {
  amd64: "a55595446de9f1c2e6c5c3cd766a7320a11115947df48f101749bb62c8055592",
  arm64: "27bdd3e53d4391c66c8df3391d3c3fb5eb2dc356125f2fb33ac58fcaaf8f88b3",
};
export const SCAN_TOTAL_24 = 256;

export type RealityCandidate = {
  ip: string;
  origin: string;
  tls: string;
  alpn: string;
  curve: string;
  cert_length: string;
  domain: string;
  issuer: string;
  geo: string;
  /** own_ip, ip_domain, wildcard, vpn_like, not_tls13, not_h2, weak_curve */
  flags: string[];
  usable: boolean;
  score: number;
};

export type RealityVerifyResult = {
  ip: string;
  domain: string;
  checked_at: string;
  tls13: boolean;
  h2: boolean;
  group: string;
  cert_valid: boolean;
  http_code: number | null;
  redirect: string;
  redirect_foreign: boolean;
  latency_ms: number | null;
  dns_ips: string[];
  dns_matches: boolean;
  ok: boolean;
  problems: string[];
  warnings: string[];
  score: number;
};

export type RealityScanJob = {
  id: string;
  source: "node" | "csv";
  cidr: string;
  node_ip: string;
  pid: number | null;
  status: "running" | "done" | "failed" | "cancelled";
  progress: number;
  total: number;
  started_at: string;
  finished_at: string | null;
  error: string | null;
  log_tail: string;
};

export type RealityScanState = {
  job: RealityScanJob | null;
  candidates: RealityCandidate[];
  verified: Record<string, RealityVerifyResult>;
  /** SNI до первого применения из подбора — для «Вернуть прежний SNI». */
  previous_sni: string | null;
  applied_sni: string | null;
  applied_at: string | null;
};

export function emptyScanState(): RealityScanState {
  return { job: null, candidates: [], verified: {}, previous_sni: null, applied_sni: null, applied_at: null };
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isIpv4(s: string): boolean {
  const m = IPV4.exec(s.trim());
  return !!m && m.slice(1).every((x) => Number(x) <= 255);
}

/** Подсеть /24 узла: сканер с одиночным IP уходит в бесконечный режим, поэтому всегда диапазон. */
export function cidr24(ip: string): string {
  if (!isIpv4(ip)) throw new Error(`Нужен IPv4 узла, получено: ${ip || "пусто"}`);
  const [a, b, c] = ip.trim().split(".");
  return `${a}.${b}.${c}.0/24`;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const VPN_LIKE = /(vpn|proxy|xray|v2ray|v2fly|reality|hiddify|marzban|x-ui|3x-ui|trojan|hy2|hysteria|vless|vmess|shadowsocks|outline|wireguard)/i;
const STRONG_GROUPS = /^(x25519|x25519mlkem768)$/i;

export function assessCandidate(
  raw: Omit<RealityCandidate, "flags" | "usable" | "score">,
  ownIp: string,
): RealityCandidate {
  const flags: string[] = [];
  const domain = raw.domain.trim().toLowerCase();
  if (raw.ip === ownIp) flags.push("own_ip");
  if (!domain || isIpv4(domain)) flags.push("ip_domain");
  if (domain.startsWith("*.")) flags.push("wildcard");
  if (VPN_LIKE.test(domain) || VPN_LIKE.test(raw.origin)) flags.push("vpn_like");
  if (raw.tls && !/1\.3/.test(raw.tls)) flags.push("not_tls13");
  if (raw.alpn && raw.alpn !== "h2") flags.push("not_h2");
  if (raw.curve && !STRONG_GROUPS.test(raw.curve)) flags.push("weak_curve");
  const blocking = flags.filter((f) => f !== "weak_curve");
  let score = 50;
  if (raw.curve && STRONG_GROUPS.test(raw.curve)) score += 10;
  if (/mlkem/i.test(raw.curve)) score += 5;
  if (domain.split(".").length >= 2 && !/\d{1,3}-\d{1,3}-\d{1,3}/.test(domain)) score += 5;
  score -= blocking.length * 40;
  return { ...raw, domain, flags, usable: blocking.length === 0, score };
}

/** CSV сканера: старый формат (IP,ORIGIN,CERT_DOMAIN,CERT_ISSUER,GEO_CODE) и новый с TLS/ALPN/CURVE. */
export function parseScanCsv(text: string, ownIp: string): RealityCandidate[] {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const header = splitCsvLine(lines[0]).map((h) => h.toUpperCase());
  if (!header.includes("IP") || !header.includes("CERT_DOMAIN")) {
    throw new Error("Это не CSV RealiTLScanner: нет колонок IP и CERT_DOMAIN");
  }
  const col = (row: string[], name: string) => {
    const i = header.indexOf(name);
    return i >= 0 ? (row[i] ?? "") : "";
  };
  const seen = new Set<string>();
  const out: RealityCandidate[] = [];
  for (const line of lines.slice(1)) {
    const row = splitCsvLine(line);
    const ip = col(row, "IP");
    if (!isIpv4(ip)) continue;
    const domain = col(row, "CERT_DOMAIN");
    const key = `${ip}|${domain.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(
      assessCandidate(
        {
          ip,
          origin: col(row, "ORIGIN"),
          tls: col(row, "TLS"),
          alpn: col(row, "ALPN"),
          curve: col(row, "CURVE"),
          cert_length: col(row, "CERT_LENGTH"),
          domain,
          issuer: col(row, "CERT_ISSUER"),
          geo: col(row, "GEO_CODE"),
        },
        ownIp,
      ),
    );
  }
  return out;
}

export function sortCandidates(list: RealityCandidate[], verified: Record<string, RealityVerifyResult>): RealityCandidate[] {
  const rank = (c: RealityCandidate) => {
    const v = verified[c.domain];
    return (c.usable ? 1000 : 0) + (v ? (v.ok ? 500 : -200) + v.score : 0) + c.score;
  };
  return [...list].sort((a, b) => rank(b) - rank(a) || a.ip.localeCompare(b.ip, "en", { numeric: true }));
}

/** Поля статуса задания из вывода команды status на узле. */
export function parseScanStatus(stdout: string): {
  state: "running" | "exited" | "gone";
  exit_code: number | null;
  progress: number;
  log_tail: string;
  csv: string | null;
} {
  const text = String(stdout ?? "");
  const [head, csvPart] = text.split(/^== csv$/m);
  const [meta, logPart = ""] = head.split(/^== log$/m);
  const exit = /^EXIT (\d+)/m.exec(meta);
  const state = exit ? "exited" : /^RUNNING$/m.test(meta) ? "running" : "gone";
  const progress = Number(/^PROGRESS (\d+)/m.exec(meta)?.[1] ?? 0);
  return {
    state,
    exit_code: exit ? Number(exit[1]) : null,
    progress: Math.min(SCAN_TOTAL_24, progress),
    log_tail: logPart.trim(),
    csv: csvPart != null ? csvPart.replace(/^\n/, "") : null,
  };
}

function registrable(host: string): string {
  return host.toLowerCase().split(".").slice(-2).join(".");
}

/**
 * Вывод проверки с узла: секции `== openssl` (строки s_client), `== curl` (`<code> <appconnect_s> <redirect>` и `rc=N`),
 * `== dns` (IPv4 домена по строке).
 */
export function parseVerifyOutput(ip: string, domain: string, stdout: string, now = new Date()): RealityVerifyResult {
  const sections: Record<string, string> = {};
  let cur = "";
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    const m = /^== (\w+)$/.exec(line.trim());
    if (m) {
      cur = m[1];
      sections[cur] = "";
    } else if (cur) sections[cur] += `${line}\n`;
  }
  const ossl = sections.openssl ?? "";
  const tls13 = /TLSv1\.3/.test(ossl);
  const h2 = /ALPN protocol:\s*h2\b/.test(ossl);
  const group =
    /Negotiated TLS1\.3 group:\s*(\S+)/.exec(ossl)?.[1] ?? /Server Temp Key:\s*([^,\s]+)/.exec(ossl)?.[1] ?? "";

  const curlText = sections.curl ?? "";
  const rc = Number(/rc=(\d+)/.exec(curlText)?.[1] ?? -1);
  const curlLine = curlText.split("\n").find((l) => /^\d{3}\s/.test(l.trim())) ?? "";
  const [codeRaw, appRaw, redirectRaw = ""] = curlLine.trim().split(/\s+/);
  const code = Number(codeRaw);
  const http_code = Number.isFinite(code) && code > 0 ? code : null;
  const app = Number(appRaw);
  const latency_ms = Number.isFinite(app) && app > 0 ? Math.round(app * 1000) : null;
  const redirect = redirectRaw.trim();
  let redirect_foreign = false;
  if (redirect) {
    try {
      redirect_foreign = registrable(new URL(redirect).hostname) !== registrable(domain);
    } catch {
      redirect_foreign = true;
    }
  }
  const cert_valid = rc === 0;
  const dns_ips = (sections.dns ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(isIpv4);
  const dns_matches = dns_ips.includes(ip);
  const subnet = ip.split(".").slice(0, 3).join(".");
  const dns_same_subnet = dns_ips.some((d) => d.split(".").slice(0, 3).join(".") === subnet);

  const problems: string[] = [];
  if (!tls13) problems.push("нет TLS 1.3");
  if (!h2) problems.push("нет HTTP/2 (ALPN h2)");
  if (!cert_valid) problems.push(rc === 60 || rc === 51 ? "сертификат не проходит проверку" : `HTTPS-запрос не прошёл (curl ${rc})`);
  if (http_code != null && (http_code < 200 || http_code >= 400)) problems.push(`ответ HTTP ${http_code}`);
  if (redirect_foreign) problems.push(`редирект на чужой домен: ${redirect}`);
  // dest = "<домен>:443" резолвится по DNS: если домен живёт не в этой подсети, маскировки «под соседа» нет,
  // а сам IP — обычно чужой Reality/прокси, выдающий себя за известный сайт.
  if (!dns_same_subnet) {
    problems.push(
      dns_ips.length
        ? `DNS домена ведёт не в эту подсеть (${dns_ips.slice(0, 3).join(", ")}) — похоже на чужой прокси под видом сайта`
        : "домен не резолвится в DNS",
    );
  }
  const ok =
    tls13 && h2 && cert_valid && http_code != null && http_code < 400 && !redirect_foreign && dns_same_subnet;
  const warnings: string[] = [];
  if (group && !STRONG_GROUPS.test(group)) warnings.push(`кривая ${group} вместо X25519`);
  if (dns_same_subnet && !dns_matches) warnings.push("DNS домена указывает на соседний IP этой подсети");

  let score = ok ? 50 : 0;
  if (dns_matches) score += 20;
  if (STRONG_GROUPS.test(group)) score += 10;
  if (http_code != null && http_code < 300) score += 10;
  if (latency_ms != null) score += latency_ms < 50 ? 10 : latency_ms < 150 ? 5 : 0;

  return {
    ip,
    domain,
    checked_at: now.toISOString(),
    tls13,
    h2,
    group,
    cert_valid,
    http_code,
    redirect,
    redirect_foreign,
    latency_ms,
    dns_ips,
    dns_matches,
    ok,
    problems,
    warnings,
    score,
  };
}

/** Домен годится в serverNames: обычное DNS-имя без wildcard. */
export function isValidSniDomain(s: string): boolean {
  const d = String(s ?? "").trim().toLowerCase();
  if (!d || d.length > 253 || d.startsWith("*.") || isIpv4(d)) return false;
  return /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(d);
}
