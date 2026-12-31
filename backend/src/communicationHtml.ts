import { escHtml } from "./telegram/format.js";

const SIMPLE_TELEGRAM_TAGS = new Set([
  "b",
  "strong",
  "i",
  "em",
  "u",
  "ins",
  "s",
  "strike",
  "del",
  "code",
  "pre",
  "blockquote",
  "tg-spoiler",
]);

const DANGEROUS_BLOCK_RE = /<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const DANGEROUS_SELF_RE = /<\/?(script|style|iframe|object|embed)\b[^>]*>/gi;
const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*)?\/?>/g;
const ENTITY_RE = /&(?:lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g;

/** Экранирует сырой текст, сохраняя уже существующие HTML-сущности Telegram. */
function escapePlainSegment(segment: string): string {
  if (!segment) return "";
  let out = "";
  let last = 0;
  ENTITY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ENTITY_RE.exec(segment)) !== null) {
    if (m.index > last) {
      out += escHtml(segment.slice(last, m.index));
    }
    out += m[0];
    last = m.index + m[0].length;
  }
  if (last < segment.length) {
    out += escHtml(segment.slice(last));
  }
  return out;
}

function extractSafeHref(attrChunk: string): string | null {
  const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrChunk);
  const raw = (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
  if (!raw) return null;
  if (!/^(?:https?:\/\/|tg:\/\/)/i.test(raw)) return null;
  return raw.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function hasSpoilerClass(attrChunk: string): boolean {
  const m = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrChunk);
  const cls = (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
  return cls.split(/\s+/).includes("tg-spoiler");
}

/**
 * Санитайзер HTML для Telegram Bot API (`parse_mode: "HTML"`):
 * - удаляет `<script>/<style>/<iframe>/<object>/<embed>`;
 * - разрешает только безопасные теги Telegram (`<b>`, `<i>`, `<code>`, `<pre>`, `<u>`, `<s>`, `<blockquote>`, `<tg-spoiler>`, `<a href="https://...">`, `<span class="tg-spoiler">`);
 * - экранирует неизвестные теги и неэкранированные `<`/`>`/`&`;
 * - балансирует открытые/закрытые теги, чтобы Telegram не отклонил сообщение.
 */
export function sanitizeTelegramHtml(raw: string): string {
  const input = String(raw ?? "")
    .replace(/\r\n/g, "\n")
    .replace(DANGEROUS_BLOCK_RE, "")
    .replace(DANGEROUS_SELF_RE, "");

  const stack: Array<{ tag: string; emitted: boolean }> = [];
  let out = "";
  let last = 0;
  TAG_RE.lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = TAG_RE.exec(input)) !== null) {
    if (m.index > last) {
      out += escapePlainSegment(input.slice(last, m.index));
    }
    const isClose = m[1] === "/";
    const tag = m[2]!.toLowerCase();
    const attrs = m[3] ?? "";

    if (tag === "br" && !isClose) {
      out += "\n";
      last = m.index + m[0].length;
      continue;
    }

    if (SIMPLE_TELEGRAM_TAGS.has(tag)) {
      if (!isClose) {
        stack.push({ tag, emitted: true });
        out += `<${tag}>`;
      } else {
        const idx = stack.map((x) => x.tag).lastIndexOf(tag);
        if (idx !== -1) {
          while (stack.length - 1 > idx) {
            const inner = stack.pop()!;
            if (inner.emitted) out += `</${inner.tag}>`;
          }
          const popped = stack.pop()!;
          if (popped.emitted) out += `</${tag}>`;
        }
      }
      last = m.index + m[0].length;
      continue;
    }

    if (tag === "a") {
      if (!isClose) {
        const safeHref = extractSafeHref(attrs);
        if (safeHref) {
          stack.push({ tag: "a", emitted: true });
          out += `<a href="${safeHref}">`;
        } else {
          stack.push({ tag: "a", emitted: false });
        }
      } else {
        const idx = stack.map((x) => x.tag).lastIndexOf("a");
        if (idx !== -1) {
          while (stack.length - 1 > idx) {
            const inner = stack.pop()!;
            if (inner.emitted) out += `</${inner.tag}>`;
          }
          const popped = stack.pop()!;
          if (popped.emitted) out += "</a>";
        }
      }
      last = m.index + m[0].length;
      continue;
    }

    if (tag === "span") {
      if (!isClose) {
        if (hasSpoilerClass(attrs)) {
          stack.push({ tag: "span", emitted: true });
          out += `<span class="tg-spoiler">`;
        } else {
          stack.push({ tag: "span", emitted: false });
        }
      } else {
        const idx = stack.map((x) => x.tag).lastIndexOf("span");
        if (idx !== -1) {
          while (stack.length - 1 > idx) {
            const inner = stack.pop()!;
            if (inner.emitted) out += `</${inner.tag}>`;
          }
          const popped = stack.pop()!;
          if (popped.emitted) out += "</span>";
        }
      }
      last = m.index + m[0].length;
      continue;
    }

    // Неизвестные теги (в т.ч. `<VIP>`, `<img ...>`) экранируем как обычный текст.
    out += escHtml(m[0]);
    last = m.index + m[0].length;
  }

  if (last < input.length) {
    out += escapePlainSegment(input.slice(last));
  }

  while (stack.length > 0) {
    const popped = stack.pop()!;
    if (popped.emitted) out += `</${popped.tag}>`;
  }

  return out;
}
