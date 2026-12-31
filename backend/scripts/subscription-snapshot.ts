import "dotenv/config";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { configVaultLinksForUser } from "../src/configVaultDb.js";
import { listUsers } from "../src/db.js";
import { buildHappJsonSubscriptionBody } from "../src/happSubscriptionJson.js";
import { resolveSubscriptionBase64, resolveSubscriptionLinks } from "../src/subscriptionResolve.js";
import { subscriptionWhitelistEntriesForUser } from "../src/whitelistVaultDb.js";

/**
 * Снимок того, что каждый клиент получает по подписке, без HTTP-запроса (хиты устройств не пишутся).
 *   --out=file.json       сохранить снимок
 *   --compare=file.json   сравнить с прошлым снимком; код 1, если ссылки, Happ JSON, vault или белые списки разошлись
 * Тело base64 содержит остаток дней/трафика и может меняться со временем — его расхождение только печатается.
 */
const STABLE = ["links", "happ", "vault", "whitelist"] as const;
type Entry = Record<(typeof STABLE)[number] | "body", string> & { name: string; sub_token: string };

const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

function snapshot(): Record<string, Entry> {
  const out: Record<string, Entry> = {};
  for (const user of listUsers()) {
    const ctx = { apply_device_limit: false as const };
    const links = resolveSubscriptionLinks(user, ctx);
    out[String(user.id)] = {
      name: user.name,
      sub_token: user.sub_token,
      links: sha(links),
      happ: sha(buildHappJsonSubscriptionBody(user, links)?.body ?? null),
      vault: sha(configVaultLinksForUser(user)),
      whitelist: sha(subscriptionWhitelistEntriesForUser(user)),
      body: sha(resolveSubscriptionBase64(user, ctx)),
    };
  }
  return out;
}

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const snap = snapshot();
const out = arg("out");
if (out) fs.writeFileSync(out, JSON.stringify(snap, null, 1));
console.log(JSON.stringify({ users: Object.keys(snap).length, total: sha(snap) }));

const prevPath = arg("compare");
if (prevPath) {
  const prev = JSON.parse(fs.readFileSync(prevPath, "utf8")) as Record<string, Entry>;
  let failed = false;
  for (const id of new Set([...Object.keys(prev), ...Object.keys(snap)])) {
    const a = prev[id];
    const b = snap[id];
    if (!a || !b) {
      failed = true;
      console.log(JSON.stringify({ id, problem: a ? "пропал клиент" : "новый клиент" }));
      continue;
    }
    const diff = STABLE.filter((k) => a[k] !== b[k]);
    if (diff.length) failed = true;
    if (diff.length || a.body !== b.body || a.sub_token !== b.sub_token) {
      console.log(JSON.stringify({ id, name: b.name, diff, body_changed: a.body !== b.body, token_changed: a.sub_token !== b.sub_token }));
      if (a.sub_token !== b.sub_token) failed = true;
    }
  }
  console.log(failed ? "ПОДПИСКИ РАЗОШЛИСЬ" : "подписки совпадают");
  process.exit(failed ? 1 : 0);
}
process.exit(0);
