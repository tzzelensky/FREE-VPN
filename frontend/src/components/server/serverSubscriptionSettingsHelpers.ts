import {
  SUBSCRIPTION_FINGERPRINTS,
  SUBSCRIPTION_FLOWS,
  SUBSCRIPTION_SNI_PRESETS,
  SUBSCRIPTION_XHTTP_MODES,
  type ServerSubscriptionSettingsDto,
  type ServerSubscriptionSettingsVlessDto,
} from "../../api";
import { adminT } from "../../i18n/adminI18n";

export type FieldErrors = Record<string, string>;

export const MUX_DEFAULTS: ServerSubscriptionSettingsDto["mux"] = {
  enabled: false,
  concurrency: -1,
  xudp_concurrency: 8,
  xudp_proxy_udp443: "",
};

export const SNIFF_DEFAULTS: ServerSubscriptionSettingsDto["sniffing"] = {
  enabled: true,
  dest_override: ["http", "tls", "quic"],
};

export function sniPresetValue(sni: string): string {
  const v = sni.trim();
  if (SUBSCRIPTION_SNI_PRESETS.slice(0, -1).includes(v as (typeof SUBSCRIPTION_SNI_PRESETS)[number])) return v;
  return v ? "custom" : "www.microsoft.com";
}

export function maskSecret(value: string): string {
  const v = value.trim();
  if (v.length <= 8) return "****";
  return `${v.slice(0, 4)}****${v.slice(-4)}`;
}

export function defaultVlessBlock(flow: ServerSubscriptionSettingsDto["flow"] = ""): ServerSubscriptionSettingsVlessDto {
  return {
    flow,
    encryption: "none",
    auth_mode: "",
    decrypt_value: "",
    encrypt_value: "",
  };
}

export function ensureSettingsVless(s: ServerSubscriptionSettingsDto): ServerSubscriptionSettingsDto {
  const flow = s.flow ?? "";
  const grpc = s.grpc ?? { service_name: "", authority: "", multi_mode: false };
  const xhttp = s.xhttp ?? { path: "/", host: "", mode: "auto" as const, extra: "" };
  return syncLocalVless({
    ...s,
    vless: s.vless ?? defaultVlessBlock(flow),
    sniffing: s.sniffing ?? { ...SNIFF_DEFAULTS },
    grpc: {
      service_name: grpc.service_name ?? "",
      authority: grpc.authority ?? "",
      multi_mode:
        typeof (grpc as { multi_mode?: boolean }).multi_mode === "boolean"
          ? (grpc as { multi_mode: boolean }).multi_mode
          : Boolean((grpc as { mode?: boolean }).mode),
    },
    ws: s.ws ?? { path: "", host: "" },
    xhttp: {
      path: (xhttp.path ?? "/").trim() || "/",
      host: xhttp.host ?? "",
      mode: (SUBSCRIPTION_XHTTP_MODES as readonly string[]).includes(xhttp.mode) ? xhttp.mode : "auto",
      extra: xhttp.extra ?? "",
    },
  });
}

export function resolveLocalEncryption(vless: ServerSubscriptionSettingsVlessDto, fallback = "none"): string {
  const enc = (vless.encryption ?? "").trim();
  if (enc && enc !== "none") return enc;
  const ev = (vless.encrypt_value ?? "").trim();
  if (ev) return ev;
  return fallback;
}

export function syncLocalVless(settings: ServerSubscriptionSettingsDto): ServerSubscriptionSettingsDto {
  const vless = {
    ...(settings.vless ?? defaultVlessBlock(settings.flow)),
    flow: settings.flow,
  };
  const encryption = resolveLocalEncryption(vless, "none");
  let flow = settings.flow ?? "";
  if (encryption.startsWith("mlkem")) {
    flow = "";
  } else if (flow === "xtls-rprx-vision" && settings.network !== "tcp") {
    flow = "";
  } else if (!flow && settings.security === "reality" && settings.network === "tcp" && encryption === "none") {
    flow = "xtls-rprx-vision";
  }
  return {
    ...settings,
    flow,
    vless: { ...vless, flow, encryption },
    encryption,
  };
}

export function authModeLabel(mode: ServerSubscriptionSettingsVlessDto["auth_mode"]): string {
  if (mode === "x25519") return adminT("Аутентификация X25519");
  if (mode === "ml-kem-768") return adminT("Аутентификация ML-KEM-768");
  return adminT("не выбрано");
}

export function resolveLocalFlow(settings: ServerSubscriptionSettingsDto): string {
  const explicit = (settings.flow ?? settings.vless?.flow ?? "").trim();
  if (explicit) return explicit;
  const enc = resolveLocalEncryption(settings.vless ?? defaultVlessBlock(settings.flow), "none");
  if (settings.security === "reality" && settings.network === "tcp" && enc === "none") {
    return "xtls-rprx-vision";
  }
  return "";
}

export function buildLocalOutcomeLines(settings: ServerSubscriptionSettingsDto, serverHost: string): string[] {
  const vless = settings.vless ?? defaultVlessBlock(settings.flow);
  const encryption = resolveLocalEncryption(vless, "none");
  const flow = resolveLocalFlow(settings);
  const address =
    settings.address_mode === "custom" && settings.address_override.trim()
      ? settings.address_override.trim()
      : serverHost;
  return [
    `Address: ${address}`,
    adminT("Порт: {port}", { port: settings.vless_port }),
    `uTLS: ${settings.reality.fingerprint}`,
    `Flow: ${flow || "none"}`,
    `Encryption: ${encryption}`,
    `authMode: ${settings.vless?.auth_mode || "none"}`,
    `SNI: ${settings.reality.server_name}`,
    `shortId: ${settings.reality.short_id || "—"}`,
    `spiderX: ${settings.reality.spider_x || "/"}`,
    `allowInsecure: ${settings.reality.allow_insecure}`,
    `show: ${settings.reality.show}`,
    `network: ${settings.network}`,
    `security: ${settings.security}`,
    `MUX enabled: ${settings.mux.enabled}`,
    `sniffing: ${settings.sniffing?.enabled ?? true}`,
    `dns.queryStrategy: ${settings.dns.query_strategy}`,
    `remarks: ${settings.remarks}`,
  ];
}

export function validateSettings(settings: ServerSubscriptionSettingsDto): FieldErrors {
  const errors: FieldErrors = {};
  const vless = settings.vless ?? defaultVlessBlock(settings.flow);
  if (!settings.remarks.trim()) errors.remarks = adminT("Укажите название в подписке");
  if (!Number.isFinite(settings.vless_port) || settings.vless_port < 1 || settings.vless_port > 65535) {
    errors.vless_port = adminT("Порт должен быть от 1 до 65535");
  }
  if (settings.address_mode === "custom" && !settings.address_override.trim()) {
    errors.address_override = adminT("Укажите адрес или выберите «из поля сервера»");
  }
  const authMode = vless.auth_mode ?? "";
  const encryptValue = (vless.encrypt_value ?? "").trim();
  const resolvedEnc = resolveLocalEncryption(vless, "none");
  if (resolvedEnc.startsWith("mlkem")) {
    const dec = (vless.decrypt_value ?? "").trim();
    if (!dec.startsWith("mlkem")) {
      errors["vless.decrypt_value"] = adminT("Укажите decryption для inbound или сгенерируйте пару");
    }
    if (settings.flow) {
      errors.flow = adminT("При PQ-шифровании flow должен быть пустым");
    }
  } else if (authMode === "x25519" || authMode === "ml-kem-768") {
    if (!encryptValue || encryptValue === "none") {
      errors["vless.encrypt_value"] = adminT("Введите значение шифрования или сгенерируйте его");
    }
  }
  if (!settings.network) errors.network = adminT("Выберите network");
  if (!settings.security) errors.security = adminT("Выберите security");
  if (!SUBSCRIPTION_FLOWS.includes(settings.flow)) {
    errors.flow = adminT("Недопустимый flow");
  }
  if (settings.flow === "xtls-rprx-vision" && settings.network !== "tcp") {
    errors.network = adminT("flow xtls-rprx-vision требует network tcp");
  }
  if (settings.network === "xhttp") {
    const path = (settings.xhttp?.path ?? "/").trim() || "/";
    if (!path.startsWith("/")) errors["xhttp.path"] = adminT("XHTTP path должен начинаться с /");
    const mode = settings.xhttp?.mode ?? "auto";
    if (!(SUBSCRIPTION_XHTTP_MODES as readonly string[]).includes(mode)) {
      errors["xhttp.mode"] = adminT("Недопустимый XHTTP mode");
    }
    const extra = (settings.xhttp?.extra ?? "").trim();
    if (extra) {
      try {
        const o = JSON.parse(extra) as unknown;
        if (!o || typeof o !== "object" || Array.isArray(o)) {
          errors["xhttp.extra"] = adminT("extra должен быть JSON-объектом");
        }
      } catch {
        errors["xhttp.extra"] = adminT("Некорректный JSON в extra");
      }
    }
  }
  if (!["UseIP", "UseIPv4", "UseIPv6", "UseIPv4v6"].includes(settings.dns.query_strategy)) {
    errors["dns.query_strategy"] = adminT("Недопустимый queryStrategy");
  }
  if (!SUBSCRIPTION_FINGERPRINTS.includes(settings.reality.fingerprint as (typeof SUBSCRIPTION_FINGERPRINTS)[number])) {
    errors["reality.fingerprint"] = adminT("Недопустимый fingerprint");
  }
  if (settings.security === "reality") {
    if (!settings.reality.public_key.trim()) errors["reality.public_key"] = adminT("Укажите Reality pbk");
    if (!settings.reality.server_name.trim()) errors["reality.server_name"] = adminT("Укажите Reality SNI");
    if (!settings.reality.short_id.trim()) errors["reality.short_id"] = adminT("Укажите Reality shortId");
  }
  const spx = settings.reality.spider_x.trim() || "/";
  if (!spx.startsWith("/")) errors["reality.spider_x"] = adminT("spiderX должен начинаться с /");
  return errors;
}

export function parseApiErrors(raw: string): FieldErrors | null {
  try {
    const parsed = JSON.parse(raw) as { errors?: { field: string; message: string }[] };
    if (!parsed.errors?.length) return null;
    const map: FieldErrors = {};
    for (const x of parsed.errors) map[x.field] = x.message;
    return map;
  } catch {
    return null;
  }
}

export type SubTab = "main" | "vless" | "transport" | "security" | "client" | "preview";

export const SUB_TABS: { id: SubTab; label: string }[] = [
  { id: "main", label: "Основное" },
  { id: "vless", label: "VLESS" },
  { id: "transport", label: "Транспорт" },
  { id: "security", label: "Безопасность" },
  { id: "client", label: "Клиент" },
  { id: "preview", label: "Предпросмотр" },
];

export const SUB_TAB_STORAGE_KEY = "server-sub-tab";

export function readStoredTab(): SubTab {
  try {
    const v = localStorage.getItem(SUB_TAB_STORAGE_KEY);
    if (SUB_TABS.some((t) => t.id === v)) return v as SubTab;
  } catch {
    /* ignore */
  }
  return "main";
}

export function tabForField(field: string): SubTab {
  if (field.startsWith("vless.") || field === "flow") return "vless";
  if (
    field === "network" ||
    field.startsWith("tcp.") ||
    field.startsWith("grpc.") ||
    field.startsWith("ws.") ||
    field.startsWith("xhttp.")
  ) {
    return "transport";
  }
  if (field === "security" || field.startsWith("reality.")) return "security";
  if (field.startsWith("dns.") || field.startsWith("mux.") || field.startsWith("sniffing.")) return "client";
  return "main";
}
