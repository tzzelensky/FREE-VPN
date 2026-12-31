import { useCallback, useEffect, useMemo, useState } from "react";
import {
  loadAutoCommunicationsConfig,
  loadTriggerMailings,
  runExpiryAutoBroadcastsNow,
  saveAutoCommunicationsConfig,
  saveTriggerMailings,
  sendTriggerMailingTest,
  type AutoCommunicationsConfigDto,
  type TriggerButtonDto,
  type TriggerCampaignDto,
  type TriggerMailingsStateDto,
  type TriggerMessageStepDto,
} from "../../api";
import { usePanelSettings } from "../../panelSettingsContext";
import { setExpiryDaysBefore } from "../../expiryNotify";
import Spinner from "../Spinner";
import {
  CAMPAIGN_LOGIC_META,
  DELAY_PRESETS_MINUTES,
  EXPIRY_AFTER_PRESETS,
  EXPIRY_BEFORE_PRESETS,
  INACTIVITY_PRESETS,
  calcConversion,
  scheduleLabel,
} from "../mailings/triggerMailingMeta";
import { TriggerInlineButtonsCard } from "../mailings/TriggerInlineButtonsCard";
import { prepareCompressedPhoto } from "./photoUtils";
import { IconCheck, IconChevronRight, IconPaperclip, IconPlus, IconRefresh, IconSend, IconTrash, IconX, IconZap } from "./commsIcons";
import RichTelegramTextarea, { type VariableChip } from "./RichTelegramTextarea";
import TelegramMessagePreview from "./TelegramMessagePreview";

type ActiveSelection =
  | { kind: "auto_traffic" }
  | { kind: "auto_expiry" }
  | { kind: "campaign"; id: string };

const TRAFFIC_VARS: VariableChip[] = [
  { token: "{subscription}", label: "Подписка" },
  { token: "{remaining_gb}", label: "Остаток ГБ" },
  { token: "{threshold_gb}", label: "Порог ГБ" },
];

const EXPIRY_VARS: VariableChip[] = [
  { token: "{subscription}", label: "Подписка" },
  { token: "{days_phrase}", label: "Через N дн." },
  { token: "{days_before}", label: "Дней порог" },
];

export default function AutoAndTriggersPanel({
  brandName,
  onFlash,
}: {
  brandName: string;
  onFlash: (msg: { type: "ok" | "err"; text: string } | null) => void;
}) {
  const { settings: panelSettings } = usePanelSettings();
  const adminIds = panelSettings?.telegram?.adminIds ?? [];
  const defaultTestChatId = adminIds[0] ? String(adminIds[0]) : "";

  const [autoCfg, setAutoCfg] = useState<AutoCommunicationsConfigDto | null>(null);
  const [initialAutoJson, setInitialAutoJson] = useState("");
  const [trigState, setTrigState] = useState<TriggerMailingsStateDto | null>(null);
  const [initialTrigJson, setInitialTrigJson] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningExpiry, setRunningExpiry] = useState(false);

  const [selection, setSelection] = useState<ActiveSelection>({ kind: "campaign", id: "welcome_series" });
  const [stepId, setStepId] = useState<string>("");
  const [expiryPreviewKey, setExpiryPreviewKey] = useState<"d3" | "d2" | "d1" | "expired">("d3");
  const [testUserId, setTestUserId] = useState(defaultTestChatId);
  const [testBusy, setTestBusy] = useState(false);

  const reloadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [a, t] = await Promise.all([loadAutoCommunicationsConfig(), loadTriggerMailings()]);
      const cleanCampaigns = (t.config.campaigns ?? []).filter((c) => c.id !== "promotions");
      const normalizedTrig: TriggerMailingsStateDto = {
        ...t,
        config: { ...t.config, campaigns: cleanCampaigns },
      };
      setAutoCfg(a);
      setInitialAutoJson(JSON.stringify(a));
      setExpiryDaysBefore(a.expiry.days_before);
      setTrigState(normalizedTrig);
      setInitialTrigJson(JSON.stringify(normalizedTrig.config));

      setSelection((prev) => {
        if (prev.kind === "campaign" && !cleanCampaigns.some((c) => c.id === prev.id)) {
          return cleanCampaigns[0] ? { kind: "campaign", id: cleanCampaigns[0].id } : { kind: "auto_traffic" };
        }
        return prev;
      });
    } catch (e) {
      onFlash({ type: "err", text: String(e) });
    } finally {
      setLoading(false);
    }
  }, [onFlash]);

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  useEffect(() => {
    if (!testUserId && defaultTestChatId) setTestUserId(defaultTestChatId);
  }, [defaultTestChatId, testUserId]);

  const campaigns = useMemo(() => trigState?.config.campaigns ?? [], [trigState]);
  const activeCampaign = useMemo(
    () => (selection.kind === "campaign" ? campaigns.find((c) => c.id === selection.id) ?? null : null),
    [campaigns, selection],
  );

  useEffect(() => {
    if (!activeCampaign) {
      setStepId("");
      return;
    }
    if (!activeCampaign.steps.some((s) => s.id === stepId)) {
      setStepId(activeCampaign.steps[0]?.id ?? "");
    }
  }, [activeCampaign, stepId]);

  const activeStep = useMemo(
    () => activeCampaign?.steps.find((s) => s.id === stepId) ?? null,
    [activeCampaign, stepId],
  );

  const autoDirty = autoCfg ? JSON.stringify(autoCfg) !== initialAutoJson : false;
  const trigDirty = trigState ? JSON.stringify(trigState.config) !== initialTrigJson : false;
  const isDirty = autoDirty || trigDirty;

  const expiryTriggerActive = Boolean(
    trigState?.config.globally_enabled &&
      campaigns.find((c) => c.id === "subscription_expiry")?.enabled,
  );

  async function saveAll() {
    if (!isDirty || saving) return;
    setSaving(true);
    onFlash(null);
    try {
      if (autoDirty && autoCfg) {
        const savedAuto = await saveAutoCommunicationsConfig(autoCfg);
        setAutoCfg(savedAuto);
        setInitialAutoJson(JSON.stringify(savedAuto));
        setExpiryDaysBefore(savedAuto.expiry.days_before);
      }
      if (trigDirty && trigState) {
        const savedTrig = await saveTriggerMailings(trigState.config);
        setTrigState(savedTrig);
        setInitialTrigJson(JSON.stringify(savedTrig.config));
      }
      onFlash({ type: "ok", text: "Настройки авто-уведомлений и триггеров сохранены." });
    } catch (e) {
      onFlash({ type: "err", text: String(e) });
    } finally {
      setSaving(false);
    }
  }

  function updateCampaign(id: string, patch: Partial<TriggerCampaignDto>) {
    setTrigState((prev) =>
      prev
        ? {
            ...prev,
            config: {
              ...prev.config,
              campaigns: prev.config.campaigns.map((c) => (c.id === id ? { ...c, ...patch } : c)),
            },
          }
        : prev,
    );
  }

  function updateStep(campaignId: string, targetStepId: string, patch: Partial<TriggerMessageStepDto>) {
    setTrigState((prev) =>
      prev
        ? {
            ...prev,
            config: {
              ...prev.config,
              campaigns: prev.config.campaigns.map((c) =>
                c.id === campaignId
                  ? {
                      ...c,
                      steps: c.steps.map((s) => (s.id === targetStepId ? { ...s, ...patch } : s)),
                    }
                  : c,
              ),
            },
          }
        : prev,
    );
  }

  function addStep(c: TriggerCampaignDto) {
    const newId = `step_${Date.now().toString(36)}`;
    const defaultKind: TriggerMessageStepDto["schedule_kind"] =
      c.id === "subscription_expiry"
        ? "days_before_expiry"
        : c.id === "user_return"
          ? "days_after_expiry"
          : c.id === "inactivity"
            ? "days_inactive"
            : "delay_minutes";
    const newStep: TriggerMessageStepDto = {
      id: newId,
      name: `Шаг ${c.steps.length + 1}`,
      enabled: true,
      schedule_kind: defaultKind,
      schedule_value: defaultKind === "delay_minutes" ? 60 : 3,
      text_html: "Напоминаем о вашем VPN-доступе.",
      buttons: [{ text: "Продлить подписку", kind: "callback", callback: "pay" }],
    };
    updateCampaign(c.id, { steps: [...c.steps, newStep] });
    setStepId(newId);
  }

  function removeStep(c: TriggerCampaignDto, targetId: string) {
    if (c.steps.length <= 1) return;
    if (!window.confirm("Удалить этот шаг из цепочки?")) return;
    const nextSteps = c.steps.filter((s) => s.id !== targetId);
    updateCampaign(c.id, { steps: nextSteps });
    setStepId(nextSteps[0]?.id ?? "");
  }

  async function handleStepBannerUpload(c: TriggerCampaignDto, s: TriggerMessageStepDto, file: File) {
    try {
      const prepared = await prepareCompressedPhoto(file);
      updateStep(c.id, s.id, { image_data_url: prepared.base64 });
      if (prepared.note) onFlash({ type: "ok", text: prepared.note });
    } catch (e) {
      onFlash({ type: "err", text: e instanceof Error ? e.message : String(e) });
    }
  }

  async function handleRunExpiryNow() {
    setRunningExpiry(true);
    try {
      await runExpiryAutoBroadcastsNow();
      onFlash({ type: "ok", text: "Проверка сроков подписки выполнена." });
    } catch (e) {
      onFlash({ type: "err", text: String(e) });
    } finally {
      setRunningExpiry(false);
    }
  }

  async function handleTestStep() {
    if (!activeCampaign || !activeStep) return;
    const tgChatId = Number(testUserId.trim());
    if (!Number.isFinite(tgChatId) || tgChatId <= 0) {
      onFlash({ type: "err", text: "Укажите корректный Telegram ID для теста." });
      return;
    }
    setTestBusy(true);
    try {
      if (trigDirty && trigState) {
        const saved = await saveTriggerMailings(trigState.config);
        setTrigState(saved);
        setInitialTrigJson(JSON.stringify(saved.config));
      }
      const res = await sendTriggerMailingTest({
        campaign_id: activeCampaign.id,
        step_id: activeStep.id,
        tg_chat_id: tgChatId,
      });
      if (res.ok) onFlash({ type: "ok", text: `Тест шага «${activeStep.name}» отправлен в Telegram (${tgChatId}).` });
      else onFlash({ type: "err", text: res.error || "Ошибка тестовой отправки" });
    } catch (e) {
      onFlash({ type: "err", text: String(e) });
    } finally {
      setTestBusy(false);
    }
  }

  if (loading || !autoCfg || !trigState) {
    return (
      <section className="comms-glass-card comms-center-state">
        <Spinner />
        <p className="comms-muted-note">Загрузка сценариев авто-уведомлений и триггеров…</p>
      </section>
    );
  }

  const campaignVars: VariableChip[] = activeCampaign
    ? (CAMPAIGN_LOGIC_META[activeCampaign.id]?.allowedVariables ?? []).map((v) => ({
        token: v.tag,
        label: v.label,
      }))
    : [];

  const activeStats =
    activeCampaign && activeStep ? trigState.stats?.[activeCampaign.id]?.[activeStep.id] : undefined;

  return (
    <div className="comms-auto-trig-shell">
      {/* Единый header-бар управления и сохранения */}
      <section className="comms-glass-card comms-auto-topbar">
        <div className="comms-auto-topbar-left">
          <div className="comms-global-switch">
            <button
              type="button"
              className={`toggle${trigState.config.globally_enabled ? " on" : ""}`}
              aria-pressed={trigState.config.globally_enabled}
              onClick={() =>
                setTrigState((prev) =>
                  prev
                    ? { ...prev, config: { ...prev.config, globally_enabled: !prev.config.globally_enabled } }
                    : prev,
                )
              }
            />
            <div>
              <strong>Триггерные воронки {trigState.config.globally_enabled ? "включены" : "на паузе"}</strong>
              <span className="comms-muted-note">Системные авто-уведомления и цепочки событий</span>
            </div>
          </div>
        </div>
        <div className="comms-auto-topbar-actions">
          <button type="button" className="btn ghost" onClick={() => void reloadAll()} disabled={saving}>
            <IconRefresh size={14} />
            <span>Обновить</span>
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!isDirty || saving}
            onClick={() => void saveAll()}
          >
            {saving ? <Spinner /> : <IconCheck size={15} />}
            <span>{saving ? "Сохраняем…" : isDirty ? "Сохранить изменения" : "Сохранено"}</span>
          </button>
        </div>
      </section>

      <div className="comms-auto-grid">
        {/* Левая панель выбора сценария */}
        <aside className="comms-glass-card comms-scenario-rail">
          <div className="comms-rail-group">
            <span className="comms-rail-heading">Системные авто-уведомления</span>
            <button
              type="button"
              className={`comms-rail-item${selection.kind === "auto_traffic" ? " active" : ""}`}
              onClick={() => setSelection({ kind: "auto_traffic" })}
            >
              <span className={`comms-status-dot${autoCfg.traffic.enabled ? " on" : ""}`} />
              <span className="comms-rail-title">Остаток трафика</span>
            </button>
            <button
              type="button"
              className={`comms-rail-item${selection.kind === "auto_expiry" ? " active" : ""}`}
              onClick={() => setSelection({ kind: "auto_expiry" })}
            >
              <span className={`comms-status-dot${autoCfg.expiry.enabled ? " on" : ""}`} />
              <span className="comms-rail-title">Срок подписки</span>
            </button>
          </div>

          <div className="comms-rail-group">
            <span className="comms-rail-heading">Триггерные цепочки ({campaigns.length})</span>
            {campaigns.map((c) => {
              const active = selection.kind === "campaign" && selection.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`comms-rail-item${active ? " active" : ""}`}
                  onClick={() => setSelection({ kind: "campaign", id: c.id })}
                >
                  <span className={`comms-status-dot${c.enabled && trigState.config.globally_enabled ? " on" : ""}`} />
                  <span className="comms-rail-title">{c.title}</span>
                  <span className="comms-rail-count tabular-nums">{c.steps.length}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Правая рабочая область */}
        <div className="comms-auto-workspace">
          {selection.kind === "auto_traffic" ? (
            <section className="comms-glass-card comms-auto-detail">
              <div className="comms-glass-step-head">
                <IconZap size={16} />
                <h3>Авто-уведомления: остаток трафика</h3>
                <button
                  type="button"
                  className={`toggle${autoCfg.traffic.enabled ? " on" : ""}`}
                  aria-pressed={autoCfg.traffic.enabled}
                  onClick={() =>
                    setAutoCfg({ ...autoCfg, traffic: { ...autoCfg.traffic, enabled: !autoCfg.traffic.enabled } })
                  }
                />
              </div>

              <div className="comms-field-row">
                <label className="comms-field">
                  <span>Порог предупреждения (ГБ)</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    className="input"
                    value={autoCfg.traffic.low_gb_threshold}
                    onChange={(e) =>
                      setAutoCfg({
                        ...autoCfg,
                        traffic: { ...autoCfg.traffic, low_gb_threshold: Math.max(1, Number(e.target.value) || 1) },
                      })
                    }
                  />
                </label>
                <label className="comms-field">
                  <span>Интервал проверки (мин)</span>
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    className="input"
                    value={autoCfg.traffic.interval_minutes}
                    onChange={(e) =>
                      setAutoCfg({
                        ...autoCfg,
                        traffic: { ...autoCfg.traffic, interval_minutes: Math.max(5, Number(e.target.value) || 5) },
                      })
                    }
                  />
                </label>
              </div>

              <div className="comms-auto-preview-split">
                <div className="comms-auto-editors">
                  <label className="comms-field-label">Сообщение: трафик заканчивается</label>
                  <RichTelegramTextarea
                    rows={4}
                    value={autoCfg.traffic.low_message}
                    onChange={(v) => setAutoCfg({ ...autoCfg, traffic: { ...autoCfg.traffic, low_message: v } })}
                    variables={TRAFFIC_VARS}
                    allowPromoPicker={false}
                    onStatus={onFlash}
                  />

                  <label className="comms-field-label">Сообщение: трафик исчерпан</label>
                  <RichTelegramTextarea
                    rows={4}
                    value={autoCfg.traffic.empty_message}
                    onChange={(v) => setAutoCfg({ ...autoCfg, traffic: { ...autoCfg.traffic, empty_message: v } })}
                    variables={TRAFFIC_VARS}
                    allowPromoPicker={false}
                    onStatus={onFlash}
                  />
                </div>
                <TelegramMessagePreview
                  botName={brandName}
                  text={autoCfg.traffic.low_message}
                  buttons={[{ label: "Докупить ГБ" }]}
                />
              </div>
            </section>
          ) : null}

          {selection.kind === "auto_expiry" ? (
            <section className="comms-glass-card comms-auto-detail">
              <div className="comms-glass-step-head">
                <IconZap size={16} />
                <h3>Авто-уведомления: срок подписки</h3>
                <button
                  type="button"
                  className={`toggle${autoCfg.expiry.enabled ? " on" : ""}`}
                  aria-pressed={autoCfg.expiry.enabled}
                  onClick={() =>
                    setAutoCfg({ ...autoCfg, expiry: { ...autoCfg.expiry, enabled: !autoCfg.expiry.enabled } })
                  }
                />
              </div>

              {expiryTriggerActive ? (
                <div className="flash ok">
                  Триггер «Скоро закончится подписка» включён: автоматические дубли от системного напоминания отключены автоматически, чтобы клиент не получал 2 одинаковых сообщения.
                </div>
              ) : null}

              <div className="comms-field-row">
                <label className="comms-field">
                  <span>Предупреждать за (дней)</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    className="input"
                    value={autoCfg.expiry.days_before}
                    onChange={(e) =>
                      setAutoCfg({
                        ...autoCfg,
                        expiry: { ...autoCfg.expiry, days_before: Math.max(1, Number(e.target.value) || 1) },
                      })
                    }
                  />
                </label>
                <label className="comms-field">
                  <span>Час отправки (0-23)</span>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    className="input"
                    value={autoCfg.expiry.notify_hour}
                    onChange={(e) =>
                      setAutoCfg({
                        ...autoCfg,
                        expiry: {
                          ...autoCfg.expiry,
                          notify_hour: Math.min(23, Math.max(0, Number(e.target.value) || 0)),
                        },
                      })
                    }
                  />
                </label>
                <div className="comms-field comms-field--action">
                  <span>Ручная проверка</span>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={runningExpiry}
                    onClick={() => void handleRunExpiryNow()}
                  >
                    {runningExpiry ? <Spinner /> : <IconSend size={14} />}
                    <span>Проверить сейчас</span>
                  </button>
                </div>
              </div>

              <div className="comms-auto-preview-split">
                <div className="comms-auto-editors">
                  <label className="comms-field-label">Сообщение: за 3 дня до окончания</label>
                  <div onFocus={() => setExpiryPreviewKey("d3")}>
                    <RichTelegramTextarea
                      rows={4}
                      value={autoCfg.expiry.warn_3_days_message ?? autoCfg.expiry.warn_days_message}
                      onChange={(v) =>
                        setAutoCfg({ ...autoCfg, expiry: { ...autoCfg.expiry, warn_3_days_message: v } })
                      }
                      variables={EXPIRY_VARS}
                      allowPromoPicker={false}
                      onStatus={onFlash}
                    />
                  </div>
                  <label className="comms-field-label">Сообщение: за 2 дня до окончания</label>
                  <div onFocus={() => setExpiryPreviewKey("d2")}>
                    <RichTelegramTextarea
                      rows={4}
                      value={autoCfg.expiry.warn_2_days_message ?? autoCfg.expiry.warn_days_message}
                      onChange={(v) =>
                        setAutoCfg({ ...autoCfg, expiry: { ...autoCfg.expiry, warn_2_days_message: v } })
                      }
                      variables={EXPIRY_VARS}
                      allowPromoPicker={false}
                      onStatus={onFlash}
                    />
                  </div>
                  <label className="comms-field-label">Сообщение: за 1 день до окончания (предупреждение об удалении)</label>
                  <div onFocus={() => setExpiryPreviewKey("d1")}>
                    <RichTelegramTextarea
                      rows={4}
                      value={autoCfg.expiry.warn_1_day_message ?? autoCfg.expiry.warn_days_message}
                      onChange={(v) =>
                        setAutoCfg({ ...autoCfg, expiry: { ...autoCfg.expiry, warn_1_day_message: v } })
                      }
                      variables={EXPIRY_VARS}
                      allowPromoPicker={false}
                      onStatus={onFlash}
                    />
                  </div>
                  <label className="comms-field-label">Сообщение: подписка истекла</label>
                  <div onFocus={() => setExpiryPreviewKey("expired")}>
                    <RichTelegramTextarea
                      rows={4}
                      value={autoCfg.expiry.expired_message}
                      onChange={(v) => setAutoCfg({ ...autoCfg, expiry: { ...autoCfg.expiry, expired_message: v } })}
                      variables={EXPIRY_VARS}
                      allowPromoPicker={false}
                      onStatus={onFlash}
                    />
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                    {(
                      [
                        ["d3", "3 дня"],
                        ["d2", "2 дня"],
                        ["d1", "1 день"],
                        ["expired", "Истекла"],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        className={`pill${expiryPreviewKey === k ? " ok" : ""}`}
                        style={{ cursor: "pointer" }}
                        onClick={() => setExpiryPreviewKey(k)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <TelegramMessagePreview
                    botName={brandName}
                    text={
                      expiryPreviewKey === "d3"
                        ? autoCfg.expiry.warn_3_days_message ?? autoCfg.expiry.warn_days_message
                        : expiryPreviewKey === "d2"
                          ? autoCfg.expiry.warn_2_days_message ?? autoCfg.expiry.warn_days_message
                          : expiryPreviewKey === "d1"
                            ? autoCfg.expiry.warn_1_day_message ?? autoCfg.expiry.warn_days_message
                            : autoCfg.expiry.expired_message
                    }
                    buttons={[{ label: "Оплата подписки" }]}
                  />
                </div>
              </div>
            </section>
          ) : null}

          {selection.kind === "campaign" && activeCampaign ? (
            <>
              <section className="comms-glass-card">
                <div className="comms-glass-step-head">
                  <h3>{activeCampaign.title}</h3>
                  <button
                    type="button"
                    className={`toggle${activeCampaign.enabled ? " on" : ""}`}
                    aria-pressed={activeCampaign.enabled}
                    onClick={() => updateCampaign(activeCampaign.id, { enabled: !activeCampaign.enabled })}
                  />
                </div>
                <p className="comms-muted-note">{activeCampaign.description}</p>

                <div className="comms-steps-pipeline">
                  {activeCampaign.steps.map((s, idx) => (
                    <div key={s.id} className="comms-step-node-wrap">
                      {idx > 0 ? (
                        <span className="comms-step-arrow" aria-hidden="true">
                          <IconChevronRight size={14} />
                        </span>
                      ) : null}
                      <button
                        type="button"
                        className={`comms-step-node${stepId === s.id ? " active" : ""}${!s.enabled ? " muted" : ""}`}
                        onClick={() => setStepId(s.id)}
                      >
                        <span className={`comms-status-dot${s.enabled ? " on" : ""}`} />
                        <span>{s.name}</span>
                        <span className="comms-step-delay tabular-nums">{scheduleLabel(s)}</span>
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn ghost comms-add-step-btn"
                    onClick={() => addStep(activeCampaign)}
                  >
                    <IconPlus size={14} />
                    <span>Шаг</span>
                  </button>
                </div>
              </section>

              {activeStep ? (
                <div className="comms-auto-preview-split">
                  <div className="comms-auto-editors">
                    <section className="comms-glass-card">
                      <div className="comms-glass-step-head">
                        <h3>Настройка шага</h3>
                        <div className="comms-inline-actions">
                          <button
                            type="button"
                            className={`toggle${activeStep.enabled ? " on" : ""}`}
                            aria-pressed={activeStep.enabled}
                            onClick={() =>
                              updateStep(activeCampaign.id, activeStep.id, { enabled: !activeStep.enabled })
                            }
                          />
                          {activeCampaign.steps.length > 1 ? (
                            <button
                              type="button"
                              className="comms-icon-btn"
                              title="Удалить шаг"
                              onClick={() => removeStep(activeCampaign, activeStep.id)}
                            >
                              <IconTrash size={14} />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="comms-field-row">
                        <label className="comms-field">
                          <span>Название шага</span>
                          <input
                            className="input"
                            value={activeStep.name}
                            onChange={(e) =>
                              updateStep(activeCampaign.id, activeStep.id, { name: e.target.value })
                            }
                          />
                        </label>
                        <label className="comms-field">
                          <span>Задержка / смещение</span>
                          <select
                            className="input"
                            value={String(activeStep.schedule_value)}
                            onChange={(e) =>
                              updateStep(activeCampaign.id, activeStep.id, {
                                schedule_value: Number(e.target.value) || 0,
                              })
                            }
                          >
                            {(activeStep.schedule_kind === "days_before_expiry"
                              ? EXPIRY_BEFORE_PRESETS
                              : activeStep.schedule_kind === "days_after_expiry"
                                ? EXPIRY_AFTER_PRESETS
                                : activeStep.schedule_kind === "days_inactive"
                                  ? INACTIVITY_PRESETS
                                  : DELAY_PRESETS_MINUTES
                            ).map((p) => (
                              <option key={p.value} value={p.value}>
                                {p.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <RichTelegramTextarea
                        value={activeStep.text_html}
                        onChange={(v) => updateStep(activeCampaign.id, activeStep.id, { text_html: v })}
                        variables={campaignVars}
                        allowHtmlToolbar
                        allowPromoPicker
                        onStatus={onFlash}
                      />

                      <div className="comms-media-row">
                        <label className="comms-media-drop">
                          <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleStepBannerUpload(activeCampaign, activeStep, f);
                              e.target.value = "";
                            }}
                          />
                          <IconPaperclip size={15} />
                          <span>
                            {activeStep.image_data_url
                              ? "Заменить баннер (автосжатие включено)"
                              : "Прикрепить баннер к шагу"}
                          </span>
                        </label>
                        {activeStep.image_data_url ? (
                          <button
                            type="button"
                            className="comms-icon-btn"
                            title="Удалить баннер"
                            onClick={() =>
                              updateStep(activeCampaign.id, activeStep.id, { image_data_url: undefined })
                            }
                          >
                            <IconX size={14} />
                          </button>
                        ) : null}
                      </div>
                    </section>

                    <TriggerInlineButtonsCard
                      buttons={activeStep.buttons}
                      onAddButton={() =>
                        updateStep(activeCampaign.id, activeStep.id, {
                          buttons: [...activeStep.buttons, { text: "Оплатить", kind: "callback", callback: "pay" }],
                        })
                      }
                      onUpdateButton={(idx, patch) => {
                        const next = activeStep.buttons.map((b: TriggerButtonDto, i: number) =>
                          i === idx ? { ...b, ...patch } : b,
                        );
                        updateStep(activeCampaign.id, activeStep.id, { buttons: next });
                      }}
                      onRemoveButton={(idx) => {
                        updateStep(activeCampaign.id, activeStep.id, {
                          buttons: activeStep.buttons.filter((_b, i) => i !== idx),
                        });
                      }}
                    />
                  </div>

                  <aside className="comms-auto-preview-col">
                    <div className="comms-glass-card">
                      <div className="comms-glass-step-head">
                        <h3>Предпросмотр</h3>
                      </div>
                      <TelegramMessagePreview
                        botName={brandName}
                        text={activeStep.text_html}
                        mediaUrl={activeStep.image_data_url ?? null}
                        buttons={activeStep.buttons.map((b) => ({ label: b.text, isUrl: b.kind === "url" }))}
                      />

                      <div className="comms-test-box">
                        <input
                          type="text"
                          className="input"
                          value={testUserId}
                          onChange={(e) => setTestUserId(e.target.value)}
                          placeholder="Telegram ID для теста"
                        />
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={testBusy}
                          onClick={() => void handleTestStep()}
                        >
                          {testBusy ? <Spinner /> : <IconSend size={14} />}
                          <span>Тест</span>
                        </button>
                      </div>

                      {activeStats ? (
                        <div className="comms-step-stats tabular-nums">
                          <span>Отправлено: <strong>{activeStats.sent}</strong></span>
                          <span>Доставлено: <strong>{activeStats.delivered}</strong></span>
                          <span>Клики: <strong>{activeStats.clicks}</strong></span>
                          <span>Оплаты: <strong>{activeStats.payments} ({calcConversion(activeStats)})</strong></span>
                        </div>
                      ) : null}
                    </div>
                  </aside>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
