export const HYSTERIA2_CONFIG_DIR =
  String(process.env.HYSTERIA2_CONFIG_DIR ?? "").trim() || "/etc/vpnpanel-hysteria2";
export const HYSTERIA2_CONFIG_PATH = `${HYSTERIA2_CONFIG_DIR}/config.yaml`;
export const HYSTERIA2_CERT_PATH = `${HYSTERIA2_CONFIG_DIR}/server.crt`;
export const HYSTERIA2_KEY_PATH = `${HYSTERIA2_CONFIG_DIR}/server.key`;
export const HYSTERIA2_BIN_PATH =
  String(process.env.HYSTERIA2_BIN_PATH ?? "").trim() || "/usr/local/bin/hysteria";
export const HYSTERIA2_SERVICE_NAME =
  String(process.env.HYSTERIA2_SERVICE_NAME ?? "").trim() || "vpnpanel-hysteria2";
export const HYSTERIA2_DEFAULT_PORT = 36712;
export const HYSTERIA2_STATS_LISTEN = "127.0.0.1:18080";
export const HYSTERIA2_DEFAULT_SNI =
  String(process.env.HYSTERIA2_DEFAULT_SNI ?? "").trim() || "www.cloudflare.com";

export const HYSTERIA2_VERSION =
  String(process.env.HYSTERIA2_VERSION ?? "").trim() || "v2.6.1";

/** Релиз binary (linux amd64). Переопределяется через HYSTERIA2_RELEASE_URL и HYSTERIA2_RELEASE_SHA256. */
export const HYSTERIA2_RELEASE_URL =
  String(process.env.HYSTERIA2_RELEASE_URL ?? "").trim() ||
  `https://github.com/apernet/hysteria/releases/download/app/${HYSTERIA2_VERSION}/hysteria-linux-amd64`;

export const HYSTERIA2_RELEASE_SHA256 =
  String(process.env.HYSTERIA2_RELEASE_SHA256 ?? "").trim().toLowerCase();
