import { useMemo, useState, type ReactNode } from "react";
import { explainSystemLogWithAi, type SystemLogEntryDto } from "../../api";
import { useAdminI18n } from "../../i18n/adminI18n";
import type { FacetKey } from "./SystemLogsFacets";

type Props = {
  entry: SystemLogEntryDto;
  onFilter: (key: FacetKey, value: string) => void;
  onExplanationSaved: (id: number, explanation: string, model: string, explainedAt: string) => void;
};

function renderHighlightedJson(value: unknown): ReactNode[] {
  const json = JSON.stringify(value, null, 2);
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?)/g;
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = re.exec(json)) !== null) {
    if (m.index > last) out.push(json.slice(last, m.index));
    if (m[1] !== undefined && m[2] !== undefined) {
      out.push(<span key={idx++} className="elk-json-key">{m[1]}</span>);
      out.push(m[2]);
    } else if (m[1] !== undefined) {
      out.push(<span key={idx++} className="elk-json-str">{m[1]}</span>);
    } else if (m[3] !== undefined) {
      out.push(<span key={idx++} className="elk-json-bool">{m[3]}</span>);
    } else if (m[4] !== undefined) {
      out.push(<span key={idx++} className="elk-json-num">{m[4]}</span>);
    }
    last = m.index + m[0].length;
  }
  if (last < json.length) out.push(json.slice(last));
  return out;
}

export function SystemLogsRowDetail({ entry, onFilter, onExplanationSaved }: Props) {
  const { t, lang } = useAdminI18n();
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  const [tab, setTab] = useState<"table" | "json">("table");
  const [copied, setCopied] = useState(false);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<{
    explanation: string;
    model: string;
    explainedAt: string;
    cached: boolean;
  } | null>(() =>
    entry.aiExplanation && entry.aiExplainedAt
      ? {
          explanation: entry.aiExplanation,
          model: entry.aiExplanationModel ?? "deepseek",
          explainedAt: entry.aiExplainedAt,
          cached: true,
        }
      : null,
  );

  const jsonObj = useMemo(
    () => ({
      id: entry.id,
      created_at: entry.createdAt,
      level: entry.level,
      category: entry.category,
      source: entry.source,
      action: entry.action,
      actor_type: entry.actorType,
      actor_id: entry.actorId,
      method: entry.method,
      path: entry.path,
      status_code: entry.statusCode,
      duration_ms: entry.durationMs,
      ip: entry.ip,
      request_id: entry.requestId,
      message: entry.message,
      meta: entry.meta,
    }),
    [entry],
  );

  const fields: Array<{ key: string; value: string; filter?: [FacetKey, string] }> = [
    { key: "id", value: String(entry.id) },
    { key: "created_at", value: new Date(entry.createdAt).toLocaleString(locale) },
    { key: "level", value: entry.level, filter: ["level", entry.level] },
    { key: "category", value: entry.category, filter: ["category", entry.category] },
    { key: "source", value: entry.source, filter: ["source", entry.source] },
    { key: "action", value: entry.action },
    { key: "message", value: entry.message },
    ...(entry.method ? [{ key: "method", value: entry.method, filter: ["method", entry.method] as [FacetKey, string] }] : []),
    ...(entry.path ? [{ key: "path", value: entry.path }] : []),
    ...(entry.statusCode != null
      ? [
          {
            key: "status_code",
            value: String(entry.statusCode),
            filter: ["status", `${Math.floor(entry.statusCode / 100)}xx`] as [FacetKey, string],
          },
        ]
      : []),
    ...(entry.durationMs != null ? [{ key: "duration_ms", value: `${entry.durationMs} мс` }] : []),
    ...(entry.actorType ? [{ key: "actor_type", value: entry.actorType }] : []),
    ...(entry.actorId ? [{ key: "actor_id", value: entry.actorId }] : []),
    ...(entry.ip ? [{ key: "ip", value: entry.ip }] : []),
    ...(entry.requestId ? [{ key: "request_id", value: entry.requestId }] : []),
    ...(entry.metaRaw ? [{ key: "meta", value: entry.metaRaw }] : []),
  ];

  async function handleExplain(force = false) {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await explainSystemLogWithAi(entry.id, { force });
      setAiResult({
        explanation: res.explanation,
        model: res.model,
        explainedAt: res.explainedAt,
        cached: res.cached,
      });
      onExplanationSaved(entry.id, res.explanation, res.model, res.explainedAt);
    } catch (e) {
      setAiError(e instanceof Error ? e.message : String(e));
    } finally {
      setAiLoading(false);
    }
  }

  function copyValue(val: string) {
    void navigator.clipboard.writeText(val).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  }

  return (
    <div className="elk-expand">
      <div className="elk-expand__bar">
        <div className="elk-expand__tabs" role="tablist" aria-label={t("Формат просмотра события")}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "table"}
            className={`elk-expand__tab${tab === "table" ? " is-active" : ""}`}
            onClick={() => setTab("table")}
          >
            {t("Таблица")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "json"}
            className={`elk-expand__tab${tab === "json" ? " is-active" : ""}`}
            onClick={() => setTab("json")}
          >
            JSON
          </button>
        </div>

        <div className="elk-expand__actions">
          <button
            type="button"
            className="elk-ai-btn"
            disabled={aiLoading}
            onClick={() => void handleExplain(Boolean(aiResult))}
          >
            <span aria-hidden>✦</span>
            {aiLoading
              ? t("Анализирую…")
              : aiResult
                ? t("Обновить от ИИ")
                : t("Объяснение от ИИ")}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => copyValue(JSON.stringify(jsonObj, null, 2))}
          >
            {copied ? t("✓ Скопировано") : t("Копировать JSON")}
          </button>
        </div>
      </div>

      {aiError ? (
        <div className="elk-ai-box is-error" role="alert">
          <div className="elk-ai-box__head">
            <span>{t("Ошибка объяснения от ИИ")}</span>
          </div>
          <div className="elk-ai-box__body">{aiError}</div>
        </div>
      ) : null}

      {aiResult ? (
        <div className="elk-ai-box">
          <div className="elk-ai-box__head">
            <span>✦ {t("Объяснение от ИИ")} (DeepSeek)</span>
            <span className="elk-ai-box__meta">
              {aiResult.model} · {aiResult.cached ? t("из кэша") : t("новый разбор")}
            </span>
          </div>
          <div className="elk-ai-box__body">{aiResult.explanation}</div>
        </div>
      ) : null}

      {tab === "table" ? (
        <table className="elk-kv-table">
          <tbody>
            {fields.map((f) => (
              <tr key={f.key}>
                <td className="elk-kv-key">{f.key}</td>
                <td className="elk-kv-val">{f.value}</td>
                <td className="elk-kv-ops">
                  {f.filter ? (
                    <button
                      type="button"
                      className="elk-mini-op"
                      title={t("Фильтровать по значению")}
                      onClick={() => onFilter(f.filter![0], f.filter![1])}
                    >
                      +
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="elk-mini-op"
                    title={t("Копировать значение")}
                    onClick={() => copyValue(f.value)}
                  >
                    ⧉
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <pre className="elk-json-pre">{renderHighlightedJson(jsonObj)}</pre>
      )}
    </div>
  );
}
