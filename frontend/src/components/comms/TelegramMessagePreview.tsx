import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { IconMoon, IconSun } from "./commsIcons";

function readPanelTheme(): "dark" | "light" {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

export type PreviewInlineButton = {
  label: string;
  isUrl?: boolean;
};

type Props = {
  botName?: string;
  headerMark?: string;
  text: string;
  mediaUrl?: string | null;
  isVideo?: boolean;
  buttons?: PreviewInlineButton[];
  ratingButtons?: boolean;
  sampleVars?: Record<string, string>;
  sampleLabel?: string;
  onSampleSwitch?: () => void;
  compact?: boolean;
};

const DEFAULT_SAMPLE_VARS: Record<string, string> = {
  username: "@alex_vpn",
  panel_url: "https://panel.example/mysub",
  tariff_name: "Базовый 30 дней",
  expiry_date: "14.01.2027",
  days_before_end: "3 дня",
  gb_before_end: "18.4 ГБ",
  subscription: "Alex-Main",
  days_phrase: "через 3 дня",
  days_before: "3",
  threshold_gb: "5",
  remaining_gb: "3.2",
};

const TOKEN_RE =
  /(<a\s+href=(?:"[^"]*"|'[^']*')[^>]*>[\s\S]*?<\/a>|<b>[\s\S]*?<\/b>|<strong>[\s\S]*?<\/strong>|<i>[\s\S]*?<\/i>|<em>[\s\S]*?<\/em>|<u>[\s\S]*?<\/u>|<s>[\s\S]*?<\/s>|<code>[\s\S]*?<\/code>|<pre>[\s\S]*?<\/pre>|\{\{[a-z0-9_]+\}\}|\{[a-z0-9_]+\})/gi;

function renderTextWithVars(
  raw: string,
  applySamples: boolean,
  vars: Record<string, string>,
  keyPrefix: string,
): ReactNode[] {
  const parts: ReactNode[] = [];
  let last = 0;
  const re = new RegExp(TOKEN_RE.source, "gi");
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = re.exec(raw)) !== null) {
    if (m.index > last) {
      parts.push(<Fragment key={`${keyPrefix}-t-${idx++}`}>{raw.slice(last, m.index)}</Fragment>);
    }
    const token = m[0];
    if (token.startsWith("{{") || token.startsWith("{")) {
      const name = token.replace(/^\{\{?|\}\}?$/g, "");
      if (applySamples && vars[name]) {
        parts.push(
          <span key={`${keyPrefix}-v-${idx++}`} className="comms-tg-var-resolved">
            {vars[name]}
          </span>,
        );
      } else {
        parts.push(
          <span key={`${keyPrefix}-v-${idx++}`} className="comms-tg-var-token">
            {token}
          </span>,
        );
      }
    } else if (/^<(b|strong)>/i.test(token)) {
      const inner = token.replace(/^<(?:b|strong)>|<\/(?:b|strong)>$/gi, "");
      parts.push(
        <strong key={`${keyPrefix}-b-${idx++}`}>
          {renderTextWithVars(inner, applySamples, vars, `${keyPrefix}-bi-${idx}`)}
        </strong>,
      );
    } else if (/^<(i|em)>/i.test(token)) {
      const inner = token.replace(/^<(?:i|em)>|<\/(?:i|em)>$/gi, "");
      parts.push(
        <em key={`${keyPrefix}-i-${idx++}`}>
          {renderTextWithVars(inner, applySamples, vars, `${keyPrefix}-ii-${idx}`)}
        </em>,
      );
    } else if (/^<u>/i.test(token)) {
      const inner = token.replace(/^<u>|<\/u>$/gi, "");
      parts.push(
        <u key={`${keyPrefix}-u-${idx++}`}>
          {renderTextWithVars(inner, applySamples, vars, `${keyPrefix}-ui-${idx}`)}
        </u>,
      );
    } else if (/^<s>/i.test(token)) {
      const inner = token.replace(/^<s>|<\/s>$/gi, "");
      parts.push(
        <s key={`${keyPrefix}-s-${idx++}`}>
          {renderTextWithVars(inner, applySamples, vars, `${keyPrefix}-si-${idx}`)}
        </s>,
      );
    } else if (/^<code>/i.test(token)) {
      const inner = token.replace(/^<code>|<\/code>$/gi, "");
      parts.push(
        <code key={`${keyPrefix}-c-${idx++}`} className="comms-tg-inline-code">
          {inner}
        </code>,
      );
    } else if (/^<pre>/i.test(token)) {
      const inner = token.replace(/^<pre>|<\/pre>$/gi, "");
      parts.push(
        <pre key={`${keyPrefix}-p-${idx++}`} className="comms-tg-pre">
          {inner}
        </pre>,
      );
    } else if (/^<a\s/i.test(token)) {
      const hrefM = /href=(?:"([^"]*)"|'([^']*)')/i.exec(token);
      const href = hrefM?.[1] || hrefM?.[2] || "#";
      const inner = token.replace(/^<a\s[^>]*>|<\/a>$/gi, "");
      parts.push(
        <span key={`${keyPrefix}-a-${idx++}`} className="comms-tg-link" title={href}>
          {inner}
        </span>,
      );
    }
    last = m.index + token.length;
  }

  if (last < raw.length) {
    parts.push(<Fragment key={`${keyPrefix}-e-${idx++}`}>{raw.slice(last)}</Fragment>);
  }
  return parts;
}

export default function TelegramMessagePreview({
  botName = "Сервис",
  headerMark,
  text,
  mediaUrl,
  isVideo,
  buttons = [],
  ratingButtons = false,
  sampleVars,
  sampleLabel,
  onSampleSwitch,
  compact = false,
}: Props) {
  const [tgTheme, setTgTheme] = useState<"dark" | "light">(() => readPanelTheme());
  const [applySample, setApplySample] = useState(true);

  useEffect(() => {
    setTgTheme(readPanelTheme());
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      setTgTheme(readPanelTheme());
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const mergedVars = useMemo(
    () => ({ ...DEFAULT_SAMPLE_VARS, ...(sampleVars ?? {}) }),
    [sampleVars],
  );

  const hasVars = useMemo(() => /\{\{?[a-z0-9_]+\}?\}/i.test(text), [text]);
  const cleanBody = text.trim();
  const cleanMark = headerMark?.trim() || "";
  const initials = (botName.trim()[0] || "H").toUpperCase();

  return (
    <div className={`comms-tg-shell comms-tg-shell--${tgTheme}${compact ? " comms-tg-shell--compact" : ""}`}>
      {!compact ? (
        <div className="comms-tg-chrome">
          <div className="comms-tg-bot-id">
            <span className="comms-tg-avatar" aria-hidden="true">
              {initials}
            </span>
            <div className="comms-tg-bot-meta">
              <strong>{botName}</strong>
              <span>{sampleLabel || "бот · предпросмотр"}</span>
            </div>
          </div>
          <div className="comms-tg-chrome-controls">
            {hasVars ? (
              <button
                type="button"
                className={`comms-tg-mini-btn${applySample ? " active" : ""}`}
                onClick={() => {
                  if (onSampleSwitch) onSampleSwitch();
                  else setApplySample((v) => !v);
                }}
                title="Переключить подстановку тестовых данных"
              >
                {applySample ? "Данные" : "{{vars}}"}
              </button>
            ) : null}
            <button
              type="button"
              className="comms-tg-mini-btn"
              onClick={() => setTgTheme((t) => (t === "dark" ? "light" : "dark"))}
              title={tgTheme === "dark" ? "Светлый фон Telegram" : "Тёмный фон Telegram"}
            >
              {tgTheme === "dark" ? <IconSun size={14} /> : <IconMoon size={14} />}
            </button>
          </div>
        </div>
      ) : null}

      <div className="comms-tg-canvas">
        <div className="comms-tg-bubble">
          {mediaUrl ? (
            <div className="comms-tg-media">
              {isVideo ? (
                <video src={mediaUrl} controls muted playsInline className="comms-tg-media-el" />
              ) : (
                <img src={mediaUrl} alt="Вложение" className="comms-tg-media-el" />
              )}
            </div>
          ) : null}

          <div className="comms-tg-body">
            {cleanMark ? (
              <p className="comms-tg-mark">
                <strong>{cleanMark}</strong>
              </p>
            ) : null}
            {cleanBody ? (
              <div className="comms-tg-text">
                {renderTextWithVars(cleanBody, applySample, mergedVars, "tg")}
              </div>
            ) : (
              <span className="comms-tg-placeholder">Текст сообщения появится здесь</span>
            )}
          </div>
          <span className="comms-tg-time">14:20</span>
        </div>

        {buttons.length > 0 ? (
          <div className="comms-tg-kb">
            {buttons.map((b, i) => (
              <div key={`${b.label}-${i}`} className="comms-tg-kb-btn">
                <span>{b.label}</span>
                {b.isUrl ? <span className="comms-tg-kb-arrow">↗</span> : null}
              </div>
            ))}
          </div>
        ) : null}

        {ratingButtons ? (
          <div className="comms-tg-kb-row">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="comms-tg-kb-btn comms-tg-kb-btn--rate">
                {n}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
