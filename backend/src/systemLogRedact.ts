const SENSITIVE_KEY_RE =
  /(?:pass(?:word)?|secret|token|cookie|auth(?:orization)?|api[_-]?key|init[_-]?data|session(?:_id|id|string)?|signature|private[_-]?key|mnemonic|x-goog-api-key|crypt[_-]?line|obfs[_-]?password|receipt_bytes|image_base64|pdf_base64|file_base64)/i;

const DATA_URL_RE = /^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,([A-Za-z0-9+/=\s]+)$/;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const TG_TOKEN_RE = /\b\d{6,12}:[A-Za-z0-9_-]{25,}\b/g;
const GOOGLE_KEY_RE = /\b(?:AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_-]{20,})\b/g;
const SK_KEY_RE = /\bsk-[0-9A-Za-z_-]{16,}\b/g;

export const MAX_META_JSON_BYTES = 8 * 1024;
const MAX_STRING_LEN = 500;
const MAX_DEPTH = 4;
const MAX_ARRAY_LEN = 25;
const MAX_OBJECT_KEYS = 40;

export function redactText(raw: unknown, maxLen = MAX_STRING_LEN): string {
  const s = String(raw ?? "");
  if (!s) return "";
  const dataMatch = DATA_URL_RE.exec(s);
  if (dataMatch) {
    return `[data-url omitted, mime=${dataMatch[1] || "unknown"}, chars=${dataMatch[2]?.length ?? 0}]`;
  }
  const masked = s
    .replace(BEARER_RE, "$1[REDACTED]")
    .replace(TG_TOKEN_RE, "[TG_TOKEN_REDACTED]")
    .replace(GOOGLE_KEY_RE, "[API_KEY_REDACTED]")
    .replace(SK_KEY_RE, "[API_KEY_REDACTED]");
  if (masked.length > maxLen) {
    return `${masked.slice(0, maxLen)}…`;
  }
  return masked;
}

export function sanitizeMetaValue(value: unknown, depth = 0, seen?: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return redactText(value);
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message, 400),
    };
  }
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) {
    return `[buffer ${value.length} bytes]`;
  }
  if (typeof value !== "object") {
    return redactText(String(value));
  }
  if (depth >= MAX_DEPTH) return "[truncated]";

  const refs = seen ?? new WeakSet<object>();
  if (refs.has(value)) return "[circular]";
  refs.add(value);

  try {
    if (Array.isArray(value)) {
      const slice = value.slice(0, MAX_ARRAY_LEN).map((item) => sanitizeMetaValue(item, depth + 1, refs));
      if (value.length > MAX_ARRAY_LEN) {
        slice.push(`[+${value.length - MAX_ARRAY_LEN} more]`);
      }
      return slice;
    }

    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    let count = 0;
    for (const [k, v] of entries) {
      if (count >= MAX_OBJECT_KEYS) {
        out.__truncated_keys = entries.length - MAX_OBJECT_KEYS;
        break;
      }
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeMetaValue(v, depth + 1, refs);
      }
      count += 1;
    }
    return out;
  } finally {
    refs.delete(value);
  }
}

export function serializeSafeMeta(meta: unknown): string | null {
  if (meta === undefined || meta === null) return null;
  try {
    const clean = sanitizeMetaValue(meta);
    let json = JSON.stringify(clean);
    if (!json || json === "{}" || json === "null") return null;
    if (Buffer.byteLength(json, "utf8") > MAX_META_JSON_BYTES) {
      const summary = {
        _truncated: true,
        original_bytes: Buffer.byteLength(json, "utf8"),
        preview: json.slice(0, 2000),
      };
      json = JSON.stringify(summary);
    }
    return json;
  } catch {
    return null;
  }
}

/** Best-effort filtering before sending free-form text to external support models. */
export function redactExternalText(raw: unknown): string {
  return redactText(raw, 4000)
    .replace(/\b[a-z][\w+.-]*:\/\/[^\s]+/gi, "[link]")
    .replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, "[uuid]")
    .replace(/[\w.+-]+@[\w.-]+|@[\w]{3,}/g, "[contact]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[ip]")
    .replace(/\+?\d(?:[ ()-]?\d){5,}/g, "[number]");
}
