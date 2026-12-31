import { useState } from "react";
import type { PanelSettings } from "../../../panelSettingsTypes";
import type { MsgState, PatchDraft } from "../types";
import SettingsCard from "../SettingsCard";
import SettingsToggleRow from "../../SettingsToggleRow";
import { FieldLabel } from "../../SettingHint";
import { PANEL_HINTS } from "../../../panelSettingsHints";
import { settingDomId } from "../../../panelSettingsSearchCatalog";
import { useSettingsSearchHighlight } from "../useSettingsSearchHighlight";
import { testDeepseekConnection } from "../../../api";
import { useAdminI18n } from "../../../i18n/adminI18n";

const RECOMMENDED_DEEPSEEK_PROMPT =
  "Ты — дружелюбный и заботливый помощник службы поддержки VPN-сервиса. " +
  "Твоя аудитория — обычные люди, которые не разбираются в технических тонкостях и VPN.\n\n" +
  "Правила общения:\n" +
  "1. Отвечай максимально просто, понятно, вежливо и кратко, без сложных терминов (не упоминай порты, протоколы, сложные конфигурации, если пользователь просто не может подключиться).\n" +
  "2. Пошагово подскажи базовые действия: проверить, работает ли интернет без VPN, сменить локацию/сервер в приложении, перезапустить приложение или проверить срок действия подписки.\n" +
  "3. Тон — теплый, уважительный и помогающий.\n" +
  "4. Не обещай того, что требует ручного вмешательства администратора (например, возврат средств или смена реквизитов). В таких случаях скажи, что вопрос передан специалисту.";

type DeepseekModelPreset = {
  id: string;
  name: string;
  title: string;
  badge: string;
  badgeColor: string;
  speed: string;
  desc: string;
};

const DEEPSEEK_PRESETS: DeepseekModelPreset[] = [
  {
    id: "deepseek-chat",
    name: "deepseek-chat (DeepSeek-V3 — быстрая и умная)",
    title: "DeepSeek-V3 (Chat)",
    badge: "Рекомендуется для поддержки",
    badgeColor: "var(--color-success, #22c55e)",
    speed: "⚡ Отклик ~0.5–1.5 сек",
    desc: "Флагманская универсальная модель. Отлично ведёт диалог, даёт чёткие, дружелюбные и краткие ответы без задержек. Оптимальна для чата поддержки в WebApp, ответов в Telegram-боте и решения 99% клиентских вопросов.",
  },
  {
    id: "deepseek-reasoner",
    name: "deepseek-reasoner (DeepSeek-R1 — цепочка рассуждений)",
    title: "DeepSeek-R1 (Reasoning)",
    badge: "Пошаговая логика",
    badgeColor: "#3b82f6",
    speed: "⏳ Генерация 3–8 сек",
    desc: "Модель глубоких рассуждений (Chain-of-Thought). Перед формулировкой ответа пошагово анализирует сетевые сбои, логи и нестандартные технические кейсы. Отвечает основательно и точно, но требует чуть больше времени.",
  },
  {
    id: "custom",
    name: "Другая модель (ввести вручную)...",
    title: "Пользовательская модель",
    badge: "Кастомная",
    badgeColor: "#8b5cf6",
    speed: "Зависит от API",
    desc: "Укажите имя модели вручную, если используете собственный прокси-сервер или совместимый эндпоинт.",
  },
];

export default function AiAgentsTab({
  draft,
  patchDraft,
  deepseekConfigured,
  deepseekMasked,
  deepseekKeyEdit,
  setDeepseekKeyEdit,
  showDeepseekKey,
  revealedDeepseekKey,
  deepseekRevealBusy,
  clearDeepseekKey,
  setClearDeepseekKey,
  onToggleShowDeepseek,
  setDirty,
  setMsg,
  busy,
  focusSettingId = null,
}: {
  draft: PanelSettings;
  patchDraft: PatchDraft;
  deepseekConfigured: boolean;
  deepseekMasked: string;
  deepseekKeyEdit: string;
  setDeepseekKeyEdit: (v: string) => void;
  showDeepseekKey: boolean;
  revealedDeepseekKey: string | null;
  deepseekRevealBusy: boolean;
  clearDeepseekKey: boolean;
  setClearDeepseekKey: (v: boolean) => void;
  onToggleShowDeepseek: () => void;
  setDirty: (v: boolean) => void;
  setMsg: (m: MsgState) => void;
  busy: boolean;
  focusSettingId?: string | null;
}) {
  const { t } = useAdminI18n();
  useSettingsSearchHighlight(focusSettingId);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs?: number } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const aiAgents = draft.aiAgents ?? {
    deepseekModel: "deepseek-chat",
    deepseekBaseUrl: "https://api.deepseek.com",
    deepseekPrompt: RECOMMENDED_DEEPSEEK_PROMPT,
  };

  const isBotAssistantOn = draft.telegram?.aiAssistantEnabled !== false;

  const currentModelId = aiAgents.deepseekModel || "deepseek-chat";
  const isCustomModel = currentModelId !== "deepseek-chat" && currentModelId !== "deepseek-reasoner";
  const activePreset = isCustomModel
    ? DEEPSEEK_PRESETS[2]
    : currentModelId === "deepseek-reasoner"
      ? DEEPSEEK_PRESETS[1]
      : DEEPSEEK_PRESETS[0];

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const activeKey = deepseekKeyEdit.trim() || (revealedDeepseekKey ?? "");
      const res = await testDeepseekConnection({
        apiKey: activeKey || undefined,
        model: aiAgents.deepseekModel,
        baseUrl: aiAgents.deepseekBaseUrl,
      });
      if (res.ok) {
        setTestResult({
          ok: true,
          latencyMs: res.latencyMs ?? 0,
          message: t("Соединение успешно! ({model})", { model: res.model ?? aiAgents.deepseekModel }),
        });
      } else {
        setTestResult({
          ok: false,
          message: res.error || t("Ошибка подключения к DeepSeek API"),
        });
      }
    } catch (e) {
      setTestResult({
        ok: false,
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTesting(false);
    }
  }

  function flashCopied() {
    setCopiedKey(true);
    window.setTimeout(() => setCopiedKey(false), 1600);
  }

  return (
    <div className="panel-settings-tab-content panel-settings-tab-content--animate" style={{ maxWidth: "780px" }}>
      {/* 1. Управление AI-помощником в боте */}
      <SettingsCard
        title={t("ИИ-ассистент в Telegram-боте")}
        sub={t("Помощь DeepSeek / Gemini клиентам по кнопке «Спросить AI» в боте")}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
          <div id={settingDomId("aiAssistantEnabled")}>
            <SettingsToggleRow
              settingId="aiAssistantEnabled"
              label="AI-помощник в боте"
              hint={PANEL_HINTS.aiAssistantEnabled}
              on={isBotAssistantOn}
              onToggle={() => {
                patchDraft((d) => ({
                  ...d,
                  telegram: {
                    ...d.telegram,
                    aiAssistantEnabled: !isBotAssistantOn,
                  },
                }));
                setDirty(true);
              }}
            />
          </div>
        </div>
      </SettingsCard>

      {/* 2. Ключ API DeepSeek */}
      <SettingsCard title={t("Ключ API DeepSeek")} sub={t("Используется для AI-помощника в боте и генерации")}>
        <div className="form-field">
          <FieldLabel label="DeepSeek API Key" hint="API-ключ DeepSeek (sk-...), используется для чата поддержки и AI-помощника в боте." />
          <div className="panel-token-row" style={{ display: "flex", gap: "6px", alignItems: "center" }}>
            <input
              type={showDeepseekKey || (!deepseekConfigured && !clearDeepseekKey) ? "text" : "password"}
              style={{ flex: 1 }}
              value={
                clearDeepseekKey
                  ? ""
                  : deepseekKeyEdit
                    ? deepseekKeyEdit
                    : deepseekConfigured
                      ? showDeepseekKey
                        ? (revealedDeepseekKey ?? "")
                        : "••••••••••••••••"
                      : ""
              }
              placeholder={
                clearDeepseekKey
                  ? t("Ключ будет удален после сохранения")
                  : deepseekConfigured
                    ? t("Оставьте пустым, чтобы не менять")
                    : t("Вставьте API-ключ (sk-...)")
              }
              disabled={clearDeepseekKey}
              onChange={(e) => {
                setClearDeepseekKey(false);
                setDeepseekKeyEdit(e.target.value);
                setDirty(true);
              }}
            />

            {/* Показать / Скрыть */}
            <button
              type="button"
              className="ghost"
              style={{ padding: "7px 10px", minWidth: "34px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}
              title={showDeepseekKey ? t("Скрыть ключ") : t("Показать ключ")}
              disabled={
                clearDeepseekKey ||
                ((!deepseekConfigured || clearDeepseekKey) && !deepseekKeyEdit) ||
                deepseekRevealBusy
              }
              onClick={onToggleShowDeepseek}
            >
              {deepseekRevealBusy ? (
                "…"
              ) : showDeepseekKey ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                  <line x1="1" y1="1" x2="23" y2="23" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>

            {/* Скопировать */}
            <button
              type="button"
              className={`ghost${copiedKey ? " is-copied" : ""}`}
              style={{ padding: "7px 10px", minWidth: "34px", display: "inline-flex", alignItems: "center", justifyContent: "center" }}
              title={copiedKey ? t("Скопировано!") : t("Скопировать ключ")}
              onClick={() => {
                const toCopy = deepseekKeyEdit.trim() || (showDeepseekKey ? (revealedDeepseekKey ?? "").trim() : "");
                if (!toCopy) {
                  setMsg({ type: "err", text: t("Нажмите «Показать» для копирования или введите новый ключ.") });
                  return;
                }
                void navigator.clipboard.writeText(toCopy).then(
                  () => flashCopied(),
                  () => setMsg({ type: "err", text: t("Не удалось скопировать ключ.") }),
                );
              }}
            >
              {copiedKey ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--color-success, #22c55e)" }}>
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              )}
            </button>

            {/* Иконка проверки подключения */}
            <button
              type="button"
              className="ghost"
              style={{
                padding: "7px 10px",
                minWidth: "34px",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                color: testing ? "var(--apple-blue, #0071e3)" : undefined,
              }}
              title={t("Проверить подключение к DeepSeek API")}
              disabled={testing || busy || clearDeepseekKey || (!deepseekConfigured && !deepseekKeyEdit.trim())}
              onClick={() => void handleTestConnection()}
            >
              {testing ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ animation: "spin 0.75s linear infinite" }}>
                  <line x1="12" y1="2" x2="12" y2="6" />
                  <line x1="12" y1="18" x2="12" y2="22" />
                  <line x1="4.93" y1="4.93" x2="7.76" y2="7.76" />
                  <line x1="16.24" y1="16.24" x2="19.07" y2="19.07" />
                  <line x1="2" y1="12" x2="6" y2="12" />
                  <line x1="18" y1="12" x2="22" y2="12" />
                  <line x1="4.93" y1="19.07" x2="7.76" y2="16.24" />
                  <line x1="16.24" y1="7.76" x2="19.07" y2="4.93" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                </svg>
              )}
            </button>

            {/* Иконка корзины (удалить ключ) */}
            {deepseekConfigured ? (
              <button
                type="button"
                className="ghost"
                style={{
                  padding: "7px 10px",
                  minWidth: "34px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: clearDeepseekKey ? "var(--color-danger, #ef4444)" : "var(--text-muted, #94a3b8)",
                  background: clearDeepseekKey ? "rgba(239, 68, 68, 0.12)" : undefined,
                  borderColor: clearDeepseekKey ? "rgba(239, 68, 68, 0.3)" : undefined,
                }}
                title={clearDeepseekKey ? t("Отменить удаление ключа") : t("Удалить ключ при сохранении")}
                onClick={() => {
                  const next = !clearDeepseekKey;
                  setClearDeepseekKey(next);
                  if (next) setDeepseekKeyEdit("");
                  setDirty(true);
                }}
              >
                {clearDeepseekKey ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="1 4 1 10 7 10" />
                    <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                  </svg>
                ) : (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    <line x1="10" y1="11" x2="10" y2="17" />
                    <line x1="14" y1="11" x2="14" y2="17" />
                  </svg>
                )}
              </button>
            ) : null}
          </div>

          {/* Информационные плашки под полем ключа */}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", marginTop: "0.35rem" }}>
            {deepseekConfigured && !clearDeepseekKey && !deepseekKeyEdit && deepseekMasked ? (
              <span style={{ fontSize: "0.78rem", color: "var(--text-muted, #94a3b8)" }}>
                {t("Текущий ключ:")} <code>{deepseekMasked}</code>
              </span>
            ) : null}

            {clearDeepseekKey ? (
              <span
                style={{
                  fontSize: "0.78rem",
                  color: "var(--color-danger, #ef4444)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                {t("🗑️ Ключ будет удалён при сохранении")}
                <button
                  type="button"
                  className="ghost"
                  style={{ fontSize: "0.75rem", padding: "1px 5px", textDecoration: "underline" }}
                  onClick={() => {
                    setClearDeepseekKey(false);
                    setDirty(true);
                  }}
                >
                  {t("Отмена")}
                </button>
              </span>
            ) : null}

            {testResult ? (
              <span
                style={{
                  fontSize: "0.78rem",
                  padding: "2px 8px",
                  borderRadius: "999px",
                  fontWeight: 500,
                  background: testResult.ok ? "rgba(34, 197, 94, 0.12)" : "rgba(239, 68, 68, 0.12)",
                  color: testResult.ok ? "var(--color-success, #22c55e)" : "var(--color-danger, #ef4444)",
                  border: `1px solid ${testResult.ok ? "rgba(34, 197, 94, 0.25)" : "rgba(239, 68, 68, 0.25)"}`,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                {testResult.ok
                  ? `✓ ${testResult.latencyMs} ${t("мс")} · ${t("Подключено")}`
                  : `✕ ${testResult.message}`}
              </span>
            ) : null}
          </div>
        </div>
      </SettingsCard>

      {/* 3. Параметры модели DeepSeek */}
      <SettingsCard title={t("Модель DeepSeek")} sub={t("Выбор модели искусственного интеллекта и её возможностей")}>
        <div className="form-field" style={{ marginBottom: "0.6rem" }}>
          <FieldLabel label="Языковая модель" hint="Выберите модель DeepSeek. Для чата поддержки и быстрых ответов в боте рекомендуется deepseek-chat." />
          <select
            value={isCustomModel ? "custom" : currentModelId}
            onChange={(e) => {
              const val = e.target.value;
              patchDraft((d) => ({
                ...d,
                aiAgents: {
                  ...(d.aiAgents ?? aiAgents),
                  deepseekModel: val === "custom" ? (aiAgents.deepseekModel || "custom-model") : val,
                },
              }));
              setDirty(true);
            }}
          >
            {DEEPSEEK_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {t(p.name)}
              </option>
            ))}
          </select>

          {isCustomModel ? (
            <div style={{ marginTop: "0.45rem" }}>
              <input
                type="text"
                value={aiAgents.deepseekModel}
                placeholder={t("например deepseek-chat или gpt-4o-mini")}
                onChange={(e) => {
                  patchDraft((d) => ({
                    ...d,
                    aiAgents: {
                      ...(d.aiAgents ?? aiAgents),
                      deepseekModel: e.target.value.trim(),
                    },
                  }));
                  setDirty(true);
                }}
              />
            </div>
          ) : null}

          {/* Карточка с описанием возможностей выбранной модели */}
          <div
            style={{
              marginTop: "0.55rem",
              padding: "0.6rem 0.85rem",
              borderRadius: "8px",
              background: "var(--bg-card-subtle, rgba(255, 255, 255, 0.03))",
              border: "1px solid var(--border-color, rgba(255, 255, 255, 0.08))",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "0.3rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ fontWeight: 600, fontSize: "0.83rem", color: "var(--text-main, #f8fafc)" }}>
                  {t(activePreset.title)}
                </span>
                <span
                  style={{
                    fontSize: "0.7rem",
                    fontWeight: 600,
                    padding: "1px 7px",
                    borderRadius: "999px",
                    background: `color-mix(in srgb, ${activePreset.badgeColor} 15%, transparent)`,
                    color: activePreset.badgeColor,
                    border: `1px solid color-mix(in srgb, ${activePreset.badgeColor} 30%, transparent)`,
                  }}
                >
                  {t(activePreset.badge)}
                </span>
              </div>
              <span style={{ fontSize: "0.74rem", color: "var(--text-muted, #94a3b8)" }}>
                {t(activePreset.speed)}
              </span>
            </div>
            <p style={{ margin: 0, fontSize: "0.79rem", lineHeight: 1.45, color: "var(--text-muted, #94a3b8)" }}>
              {t(activePreset.desc)}
            </p>
          </div>
        </div>

        <div className="form-field">
          <FieldLabel label="Базовый URL API" hint="Эндпоинт DeepSeek API (по умолчанию https://api.deepseek.com). Можно указать свой совместимый прокси." />
          <input
            type="text"
            value={aiAgents.deepseekBaseUrl}
            placeholder="https://api.deepseek.com"
            onChange={(e) => {
              patchDraft((d) => ({
                ...d,
                aiAgents: {
                  ...(d.aiAgents ?? aiAgents),
                  deepseekBaseUrl: e.target.value.trim(),
                },
              }));
              setDirty(true);
            }}
          />
        </div>
      </SettingsCard>

      {/* 4. Системный промпт */}
      <SettingsCard
        title={t("Системный промпт для поддержки")}
        sub={t("Инструкция для ИИ: характер, стиль и правила консультации клиентов")}
      >
        <div className="form-field">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.35rem" }}>
            <FieldLabel label="Текст промпта" hint="Задаёт правила и тон общения ИИ в чате поддержки и Telegram-боте." />
            <button
              type="button"
              className="ghost"
              style={{ fontSize: "0.78rem", padding: "0.15rem 0.45rem" }}
              onClick={() => {
                patchDraft((d) => ({
                  ...d,
                  aiAgents: {
                    ...(d.aiAgents ?? aiAgents),
                    deepseekPrompt: RECOMMENDED_DEEPSEEK_PROMPT,
                  },
                }));
                setDirty(true);
              }}
            >
              {t("Сбросить к рекомендуемому")}
            </button>
          </div>
          <textarea
            rows={6}
            value={aiAgents.deepseekPrompt}
            placeholder={t("Опишите, как ИИ должен отвечать пользователям...")}
            onChange={(e) => {
              patchDraft((d) => ({
                ...d,
                aiAgents: {
                  ...(d.aiAgents ?? aiAgents),
                  deepseekPrompt: e.target.value,
                },
              }));
              setDirty(true);
            }}
          />
          <span style={{ fontSize: "0.75rem", color: "var(--text-muted, #94a3b8)", marginTop: "0.25rem", display: "block" }}>
            {t("Символов: {count}", { count: aiAgents.deepseekPrompt.length })}
          </span>
        </div>
      </SettingsCard>
    </div>
  );
}
