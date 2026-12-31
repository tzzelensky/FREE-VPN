/**
 * Запуск: npx tsx src/realityScanParse.test.ts
 */
import {
  cidr24,
  isValidSniDomain,
  parseScanCsv,
  parseScanStatus,
  parseVerifyOutput,
  sortCandidates,
} from "./realityScanParse.js";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

assert(cidr24("192.0.2.41") === "192.0.2.0/24", "cidr24");
let threw = false;
try {
  cidr24("example.com");
} catch {
  threw = true;
}
assert(threw, "cidr24 без IPv4 должен падать");

const csv = [
  "IP,ORIGIN,TLS,ALPN,CURVE,CERT_LENGTH,CERT_SIGNATURE,CERT_PUBLICKEY,CERT_DOMAIN,CERT_ISSUER,GEO_CODE",
  '192.0.2.10,192.0.2.10,TLS 1.3,h2,X25519MLKEM768,3,SHA256-RSA,RSA,shop.example.nl,"Let\'s Encrypt",NL',
  '192.0.2.11,192.0.2.11,TLS 1.3,h2,X25519,3,SHA256-RSA,RSA,my-vpn-node.net,"Let\'s Encrypt",NL',
  "192.0.2.41,192.0.2.41,TLS 1.3,h2,X25519,3,SHA256-RSA,RSA,self.example.org,Org,NL",
  "192.0.2.12,192.0.2.12,TLS 1.2,h2,P-256,3,SHA256-RSA,RSA,old.example.org,Org,NL",
  "192.0.2.13,192.0.2.13,TLS 1.3,http/1.1,X25519,3,SHA256-RSA,RSA,*.wild.example.com,Org,NL",
  '192.0.2.10,192.0.2.10,TLS 1.3,h2,X25519MLKEM768,3,SHA256-RSA,RSA,shop.example.nl,"Let\'s Encrypt",NL',
  "not-an-ip,x,TLS 1.3,h2,X25519,3,a,b,c.example.com,Org,NL",
].join("\n");

const cands = parseScanCsv(csv, "192.0.2.41");
assert(cands.length === 5, `дубль и не-IP отброшены: ${cands.length}`);
const by = (d: string) => cands.find((c) => c.domain === d)!;
assert(by("shop.example.nl").usable && by("shop.example.nl").flags.length === 0, "чистый кандидат годен");
assert(by("shop.example.nl").issuer === "Let's Encrypt", "кавычки в CSV");
assert(by("my-vpn-node.net").flags.includes("vpn_like") && !by("my-vpn-node.net").usable, "vpn_like отсеян");
assert(by("self.example.org").flags.includes("own_ip"), "own_ip");
assert(by("old.example.org").flags.includes("not_tls13") && by("old.example.org").flags.includes("weak_curve"), "tls1.2");
assert(by("*.wild.example.com").flags.includes("wildcard") && by("*.wild.example.com").flags.includes("not_h2"), "wildcard/h2");

const legacy = parseScanCsv('IP,ORIGIN,CERT_DOMAIN,CERT_ISSUER,GEO_CODE\n1.2.3.4,1.2.3.4,a.example.com,"Org",DE', "");
assert(legacy.length === 1 && legacy[0].usable, "старый формат CSV");

threw = false;
try {
  parseScanCsv("foo,bar\n1,2", "");
} catch {
  threw = true;
}
assert(threw, "CSV без IP/CERT_DOMAIN — ошибка");

const sorted = sortCandidates(cands, {});
assert(sorted[0].domain === "shop.example.nl", `первым годный: ${sorted[0].domain}`);

const st = parseScanStatus("RUNNING\nPROGRESS 42\n== log\nline1\nline2\n");
assert(st.state === "running" && st.progress === 42 && st.csv === null && st.log_tail.includes("line2"), "status running");
const done = parseScanStatus("EXIT 0\nPROGRESS 999\n== log\nx\n== csv\nIP,CERT_DOMAIN\n1.2.3.4,a.b\n");
assert(done.state === "exited" && done.exit_code === 0 && done.progress === 256, "status exited");
assert(done.csv?.startsWith("IP,CERT_DOMAIN") === true, "csv-секция");
assert(parseScanStatus("").state === "gone", "пустой вывод — процесс пропал");

const okOut = [
  "== openssl",
  "New, TLSv1.3, Cipher is TLS_AES_128_GCM_SHA256",
  "Negotiated TLS1.3 group: X25519",
  "ALPN protocol: h2",
  "== curl",
  "200 0.031 ",
  "rc=0",
  "== dns",
  "192.0.2.10",
].join("\n");
const v = parseVerifyOutput("192.0.2.10", "shop.example.nl", okOut);
assert(v.ok && v.tls13 && v.h2 && v.cert_valid && v.dns_matches, "verify ok");
assert(v.http_code === 200 && v.latency_ms === 31 && v.group === "X25519", "verify поля");
assert(v.warnings.length === 0 && v.problems.length === 0, "verify без замечаний");

const badOut = [
  "== openssl",
  "New, TLSv1.3, Cipher is TLS_AES_128_GCM_SHA256",
  "ALPN protocol: h2",
  "== curl",
  "301 0.2 https://other-site.com/",
  "rc=0",
  "== dns",
  "9.9.9.9",
].join("\n");
const bad = parseVerifyOutput("192.0.2.10", "shop.example.nl", badOut);
assert(!bad.ok && bad.redirect_foreign, "редирект на чужой домен — не годен");
assert(bad.problems.some((p) => p.includes("не в эту подсеть")), "DNS вне подсети — проблема");

const fake = parseVerifyOutput("192.0.2.49", "www.cloudflare.com", okOut.replace("192.0.2.10", "104.16.124.96"));
assert(!fake.ok && fake.problems.some((p) => p.includes("чужой прокси")), "чужой Reality под видом известного сайта");

const neighbour = parseVerifyOutput("192.0.2.11", "shop.example.nl", okOut);
assert(neighbour.ok && !neighbour.dns_matches, "DNS на соседний IP той же /24 — годен");
assert(neighbour.warnings.some((w) => w.includes("соседний IP")), "предупреждение про соседний IP");

const sameSite = parseVerifyOutput(
  "192.0.2.10",
  "example.com",
  okOut.replace("200 0.031 ", "301 0.05 https://www.example.com/"),
);
assert(sameSite.ok && !sameSite.redirect_foreign, "редирект внутри домена допустим");

const certBad = parseVerifyOutput("192.0.2.10", "example.com", okOut.replace("rc=0", "rc=60"));
assert(!certBad.ok && certBad.problems.some((p) => p.includes("сертификат")), "невалидный сертификат");

assert(isValidSniDomain("www.apple.com"), "домен годен");
assert(!isValidSniDomain("*.apple.com") && !isValidSniDomain("1.2.3.4") && !isValidSniDomain("bad domain"), "плохие SNI");

console.log("realityScanParse.test: ok");
