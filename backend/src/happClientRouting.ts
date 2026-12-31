/** Компактный RU→direct для Happ (YouTube/остальное идёт в proxy). */
export const HAPP_PRIVATE_IP_CIDRS = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "100.64.0.0/10",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
] as const;

/** Домены/паттерны РФ-сервисов — без прокси (как в рабочих Happ-профилях). */
export const HAPP_RU_DIRECT_DOMAINS = [
  "regexp:.*\\.ru$",
  "regexp:.*\\.xn--p1ai$",
  "regexp:.*\\.su$",
  "domain:vk.com",
  "domain:vk.me",
  "domain:vk.ru",
  "domain:vkvideo.ru",
  "domain:userapi.com",
  "domain:mycdn.me",
  "domain:okcdn.ru",
  "domain:ok.ru",
  "domain:mail.ru",
  "domain:imgsmail.ru",
  "domain:yastatic.net",
  "domain:yastat.net",
  "domain:yandex.net",
  "domain:yandex.com",
  "domain:ya.ru",
  "domain:rutube.ru",
  "domain:rutubeimg.com",
  "domain:kinopoisk.ru",
  "domain:kinopoisk.tv",
  "domain:ivi.ru",
  "domain:okko.tv",
  "domain:premier.one",
  "domain:more.tv",
  "domain:gosuslugi.ru",
  "domain:mos.ru",
  "domain:sberbank.ru",
  "domain:tbank.ru",
  "domain:tinkoff.ru",
  "domain:vtb.ru",
  "domain:alfabank.ru",
  "domain:ozon.ru",
  "domain:wildberries.ru",
  "domain:wb.ru",
  "domain:wbbasket.net",
  "domain:wbstatic.net",
  "domain:avito.ru",
  "domain:avito.st",
  "domain:2gis.ru",
  "domain:hh.ru",
  "domain:dzen.ru",
  "domain:turbopages.org",
  "domain:webvisor.com",
  "domain:webvisor.org",
  "domain:donationalerts.com",
  "domain:kaspersky.com",
  "domain:timeweb.cloud",
] as const;

export const HAPP_DEFAULT_TUNNEL_DNS_SERVERS = [
  "https://1.1.1.1/dns-query",
  "https://8.8.8.8/dns-query",
] as const;

export function buildHappClientRoutingRules(proxyTag = "proxy"): Record<string, unknown>[] {
  return [
    {
      type: "field",
      ip: [...HAPP_PRIVATE_IP_CIDRS],
      outboundTag: "block",
    },
    {
      type: "field",
      ip: ["::/0"],
      outboundTag: "block",
    },
    {
      type: "field",
      protocol: ["bittorrent"],
      outboundTag: "block",
    },
    {
      type: "field",
      network: "udp",
      port: 443,
      outboundTag: "block",
    },
    {
      type: "field",
      port: 53,
      network: "tcp,udp",
      outboundTag: proxyTag,
    },
    {
      type: "field",
      domain: [...HAPP_RU_DIRECT_DOMAINS],
      outboundTag: "direct",
    },
    {
      type: "field",
      network: "tcp,udp",
      outboundTag: proxyTag,
    },
    // Пустого catch-all { type, outboundTag } быть не должно: новые ядра Xray (Happ)
    // отклоняют правило без эффективных полей — "this rule has no effective fields".
  ];
}

export function buildHappClientDns(opts?: {
  queryStrategy?: string;
  forceQueryStrategy?: "UseIP" | "UseIPv4" | "UseIPv6" | "UseIPv4v6";
  servers?: string[];
}): Record<string, unknown> {
  const servers = (opts?.servers ?? []).map((s) => String(s ?? "").trim()).filter(Boolean);
  // Для прямых профилей панели сохраняем UseIP; для каскада через IPv4-only РУ-мост передаётся UseIPv4.
  const queryStrategy = opts?.forceQueryStrategy ?? "UseIP";
  return {
    queryStrategy,
    servers: servers.length ? servers : [...HAPP_DEFAULT_TUNNEL_DNS_SERVERS],
  };
}
