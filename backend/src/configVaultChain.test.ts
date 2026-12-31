import assert from "node:assert/strict";
import { shareLinkToHappProfile } from "./happSubscriptionJson.js";
import { applyChainSocksToProfile } from "./configVaultViaConfig.js";

// 1. VLESS-профиль: proxy-аутбаунд переключается на цепочку (dialerProxy), SOCKS-апстрим добавлен.
{
  const uri =
    "vless://11111111-2222-4333-8444-555555555555@example.com:443?security=reality&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&fp=chrome&sni=www.microsoft.com&sid=0123456789abcdef&type=tcp&flow=xtls-rprx-vision#t";
  const profile = shareLinkToHappProfile(uri)!;
  const ok = applyChainSocksToProfile(profile, { host: "127.0.0.1", port: 10855, user: "u", pass: "p" });
  assert.equal(ok, true, "цепочка применена к vless");
  const outbounds = profile.outbounds as Array<Record<string, unknown>>;
  const proxy = outbounds.find((o) => o.tag === "proxy")!;
  const stream = proxy.streamSettings as Record<string, unknown>;
  const sockopt = stream.sockopt as Record<string, unknown>;
  assert.equal(sockopt.dialerProxy, "chain-socks", "dialerProxy указывает на chain-socks");
  const chain = outbounds.find((o) => o.tag === "chain-socks")!;
  assert.equal(chain.protocol, "socks");
  const servers = (chain.settings as Record<string, unknown>).servers as Array<Record<string, unknown>>;
  assert.equal(servers[0]!.address, "127.0.0.1");
  assert.equal(servers[0]!.port, 10855);
}

// 2. HY2: UDP через SOCKS5 не гонится — цепочка отклоняется, профиль не тронут.
{
  const hy = shareLinkToHappProfile("hysteria2://22222222-3333-4444-8555-666666666666@hy.example.com:443?sni=hy.example.com#h")!;
  const before = JSON.stringify(hy);
  const ok = applyChainSocksToProfile(hy, { host: "127.0.0.1", port: 10855 });
  assert.equal(ok, false, "hy2 без цепочки");
  assert.equal(JSON.stringify(hy), before, "hy2-профиль не изменился");
}

// 3. Профиль без proxy-аутбаунда — отказ без падения.
{
  const bare = { remarks: "x", outbounds: [{ protocol: "freedom", tag: "direct" }] } as Record<string, unknown>;
  assert.equal(applyChainSocksToProfile(bare, { host: "127.0.0.1", port: 1 }), false);
}

console.log("configVaultChain.test.ts: OK");
