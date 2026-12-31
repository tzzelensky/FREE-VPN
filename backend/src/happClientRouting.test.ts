import assert from "node:assert/strict";
import { buildHappClientRoutingRules } from "./happClientRouting.js";
import {
  sanitizeHappProfileForReality,
  shareLinkToHappProfile,
  stripIneffectiveRoutingRules,
} from "./happSubscriptionJson.js";

const EFFECTIVE_FIELDS = [
  "domain",
  "ip",
  "port",
  "sourcePort",
  "network",
  "sourceIp",
  "user",
  "inboundTag",
  "protocol",
  "attrs",
];

function hasEffectiveFields(rule: Record<string, unknown>): boolean {
  return EFFECTIVE_FIELDS.some((f) => {
    const v = rule[f];
    if (v == null) return false;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === "string") return v.trim().length > 0;
    return true;
  });
}

// 1. Генерируемые правила: ни одно не должно быть без эффективных полей
// (новые ядра Xray в Happ отклоняют профиль целиком: "this rule has no effective fields").
{
  const rules = buildHappClientRoutingRules("proxy");
  assert.ok(rules.length > 0, "правила маршрутизации не пустые");
  for (const r of rules) {
    assert.ok(hasEffectiveFields(r), `правило без эффективных полей: ${JSON.stringify(r)}`);
  }
  assert.ok(
    rules.some((r) => r.network === "tcp,udp" && r.outboundTag === "proxy"),
    "catch-all tcp,udp → proxy на месте",
  );
}

// 2. Санитайзер вырезает пустые catch-all из сохранённых профилей (client_json),
//    оставляя валидные правила.
{
  const profile = {
    routing: {
      domainStrategy: "AsIs",
      rules: [
        { type: "field", ip: ["10.0.0.0/8"], outboundTag: "block" },
        { type: "field", outboundTag: "proxy" },
        { type: "field", domain: [], outboundTag: "direct" },
        { type: "field", network: "tcp,udp", outboundTag: "proxy" },
      ],
    },
  };
  stripIneffectiveRoutingRules(profile as Record<string, unknown>);
  const rules = (profile.routing as { rules: Array<Record<string, unknown>> }).rules;
  assert.equal(rules.length, 2, "вырезаны пустое catch-all и пустой domain[]");
  assert.ok(rules.every((r) => hasEffectiveFields(r)), "все оставшиеся правила эффективны");
}

// 3. Профиль без routing / с не-массивом rules не ломается.
{
  const bare = { remarks: "x" } as Record<string, unknown>;
  stripIneffectiveRoutingRules(bare);
  assert.equal(bare.routing, undefined);
  const weird = { routing: { rules: "nope" } } as unknown as Record<string, unknown>;
  stripIneffectiveRoutingRules(weird);
  assert.equal((weird.routing as { rules: string }).rules, "nope");
}

// 4. Полный профиль из vless:// Reality не содержит неэффективных правил.
{
  const uri =
    "vless://11111111-2222-4333-8444-555555555555@example.com:443" +
    "?security=reality&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&fp=chrome" +
    "&sni=www.microsoft.com&sid=0123456789abcdef&type=tcp&flow=xtls-rprx-vision#t";
  const profile = shareLinkToHappProfile(uri);
  assert.ok(profile, "профиль построен");
  const rules = (profile!.routing as { rules: Array<Record<string, unknown>> }).rules;
  assert.ok(rules.every((r) => hasEffectiveFields(r)), "ни одного правила без эффективных полей");
  // sanitizeHappProfileForReality тоже чистит routing
  const dirty = JSON.parse(JSON.stringify(profile)) as Record<string, unknown>;
  ((dirty.routing as { rules: unknown[] }).rules as unknown[]).push({ type: "field", outboundTag: "proxy" });
  sanitizeHappProfileForReality(dirty);
  const cleaned = (dirty.routing as { rules: Array<Record<string, unknown>> }).rules;
  assert.ok(cleaned.every((r) => hasEffectiveFields(r)), "sanitize чистит добавленное пустое правило");
}

console.log("happClientRouting.test.ts: OK");
