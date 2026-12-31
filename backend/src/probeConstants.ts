export const DEFAULT_REALITY_SNI =
  String(process.env.DEFAULT_REALITY_SNI ?? "").trim() || "www.oracle.com";

export const DEFAULT_CASCADE_SNI =
  String(process.env.DEFAULT_CASCADE_SNI ?? "").trim() || "addons.mozilla.org";

export const CHROME_PROBE_USER_AGENT =
  String(process.env.PROBE_BROWSER_USER_AGENT ?? "").trim() ||
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

export const HAPP_PROBE_USER_AGENT =
  String(process.env.HAPP_PROBE_USER_AGENT ?? "").trim() || "Happ/3.2.0";

export const HAPP_PROBE_MOBILE_USER_AGENT =
  String(process.env.HAPP_PROBE_MOBILE_USER_AGENT ?? "").trim() ||
  "Happ/3.2.0 (iOS 17.5.1; iPhone15,2)";

export const INCY_PROBE_MOBILE_USER_AGENT =
  String(process.env.INCY_PROBE_MOBILE_USER_AGENT ?? "").trim() ||
  "Incy/2.4.1 (Android 14; Mobile; rv:120.0)";
