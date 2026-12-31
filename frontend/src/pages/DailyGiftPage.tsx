import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import ClientPickerModal from "../components/ClientPickerModal";
import PageLoadingState from "../components/PageLoadingState";
import PageSectionHero from "../components/PageSectionHero";
import TablePaginationControl from "../components/TablePaginationControl";
import { slicePageRows } from "../lib/paginationHelper";
import {
  deleteDailyGiftPrize,
  deleteDailyGiftSchedule,
  loadDailyGiftAdmin,
  listCommunicationTargets,
  saveDailyGiftConfig,
  saveDailyGiftPrize,
  saveDailyGiftQueue,
  saveDailyGiftSchedule,
  resetDailyGiftUserClaim,
  sendDailyGiftReminderManual,
  type CommunicationTargetDto,
  type DailyGiftAdminDto,
  type DailyGiftPrizeDto,
  type DailyGiftPrizeType,
  type DailyGiftSelectionMode,
} from "../api";
import { usePanelSettings } from "../panelSettingsContext";
import { DEFAULT_TIMEZONE } from "../lib/timezone";
import { subscriptionLabel } from "../subscriptionLabel";
import DailyGiftPrizeModal, {
  DEFAULT_DESCRIPTION,
  PRIZE_TYPE_OPTIONS,
} from "../components/dailyGift/DailyGiftPrizeModal";

const MODE_OPTIONS: { id: DailyGiftSelectionMode; label: string; hint: string }[] = [
  {
    id: "random",
    label: "Случайный (с весами)",
    hint: "Каждый пользователь получает свой подарок по заданным весам. Один и тот же пользователь в один день — один и тот же подарок.",
  },
  {
    id: "scheduled",
    label: "По расписанию",
    hint: "Для каждой конкретной даты задаётся определённый подарок.",
  },
  {
    id: "queue",
    label: "Очередь подарков",
    hint: "Подарки выдаются пользователям по циклической очереди из выбранного списка.",
  },
];

const TYPE_BADGE: Record<DailyGiftPrizeType, string> = {
  gb: "ГБ",
  days: "Дни",
  promo: "Промокод",
  discount: "Скидка",
};

type DailyGiftTab = "settings" | "claims" | "reminders";

function emptyPrize(): Partial<DailyGiftPrizeDto> {
  return {
    title: "",
    type: "gb",
    value: "",
    description: DEFAULT_DESCRIPTION.gb,
    active: true,
    weight: 1,
    golden: false,
    valid_from: null,
    valid_until: null,
    max_total_claims: null,
    max_per_user: null,
  };
}

function prizeSnapshot(p: Partial<DailyGiftPrizeDto>): string {
  return JSON.stringify({
    title: p.title ?? "",
    type: p.type ?? "gb",
    value: p.value ?? "",
    description: p.description ?? "",
    active: p.active !== false,
    weight: p.weight ?? 1,
    golden: p.golden === true,
    valid_from: p.valid_from ?? null,
    valid_until: p.valid_until ?? null,
    max_total_claims: p.max_total_claims ?? null,
    max_per_user: p.max_per_user ?? null,
  });
}

function validatePrize(p: Partial<DailyGiftPrizeDto>): Record<string, string> {
  const errors: Record<string, string> = {};
  const title = String(p.title ?? "").trim();
  if (title.length < 2) errors.title = "Введите название подарка (минимум 2 символа)";
  else if (title.length > 60) errors.title = "Не более 60 символов";
  const type = p.type ?? "gb";
  const value = String(p.value ?? "").trim();
  if (!value) errors.value = "Введите значение подарка";
  else if (type === "gb" || type === "days") {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n) || n <= 0) errors.value = "Укажите число больше 0";
  } else if (type === "discount" || type === "promo") {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n) || n < 1 || n > 100) errors.value = "Скидка должна быть от 1 до 100%";
  }
  const weight = Math.floor(Number(p.weight ?? 0));
  if (!Number.isFinite(weight) || weight < 1) errors.weight = "Вес должен быть числом больше 0";
  else if (weight > 1000) errors.weight = "Максимум 1000";
  const desc = String(p.description ?? "");
  if (desc.length > 200) errors.description = "Не более 200 символов";
  return errors;
}

function claimStatusBadge(status: string) {
  if (status === "applied") return <span className="daily-gift-badge daily-gift-badge--ok">Успешно</span>;
  if (status === "failed") return <span className="daily-gift-badge daily-gift-badge--err">Ошибка</span>;
  if (status === "pending") return <span className="daily-gift-badge daily-gift-badge--warn">В обработке</span>;
  return <span className="daily-gift-badge daily-gift-badge--muted">{status}</span>;
}

export default function DailyGiftPage({
  embedded = false,
}: {
  embedded?: boolean;
} = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const panel = usePanelSettings();
  const timezone = panel.settings?.ui.timezone?.trim() || DEFAULT_TIMEZONE;

  const rawTab = searchParams.get("tab");
  const activeTab: DailyGiftTab =
    rawTab === "claims" || rawTab === "reminders" || rawTab === "settings" ? rawTab : "settings";

  const setTab = (tab: DailyGiftTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === "settings") next.delete("tab");
      else next.set("tab", tab);
      return next;
    });
  };

  const [data, setData] = useState<DailyGiftAdminDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Prize editing
  const [editPrize, setEditPrize] = useState<Partial<DailyGiftPrizeDto> | null>(null);
  const [prizeErrors, setPrizeErrors] = useState<Record<string, string>>({});
  const [prizeSaving, setPrizeSaving] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const prizeDirtyRef = useRef("");

  // Schedule & Queue
  const [scheduleDay, setScheduleDay] = useState("");
  const [schedulePrizeId, setSchedulePrizeId] = useState("");

  // Prize filtering & pagination
  const [prizeFilterWeight, setPrizeFilterWeight] = useState("");
  const [prizeFilterType, setPrizeFilterType] = useState<"" | DailyGiftPrizeType>("");
  const [prizeSearch, setPrizeSearch] = useState("");
  const [prizePage, setPrizePage] = useState(1);
  const [prizePageSize, setPrizePageSize] = useState(10);

  // Claims Report Filtering & Pagination (limited to 1..50 rows)
  const [claimFilterUser, setClaimFilterUser] = useState("");
  const [claimFilterType, setClaimFilterType] = useState<"" | DailyGiftPrizeType>("");
  const [claimFilterStatus, setClaimFilterStatus] = useState("");
  const [claimFilterGolden, setClaimFilterGolden] = useState<"" | "golden" | "regular">("");
  const [claimPage, setClaimPage] = useState(1);
  const [claimPageSize, setClaimPageSize] = useState(25);

  // Timer Reset
  const [resetUserId, setResetUserId] = useState("");
  const [resetBusy, setResetBusy] = useState(false);

  // Manual Reminders
  const [notifyTargets, setNotifyTargets] = useState<CommunicationTargetDto[]>([]);
  const [notifySelectedIds, setNotifySelectedIds] = useState<number[]>([]);
  const [notifyPickerOpen, setNotifyPickerOpen] = useState(false);
  const [notifyBusy, setNotifyBusy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setMsg(null);
    try {
      const next = await loadDailyGiftAdmin();
      setData(next);
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    void (async () => {
      try {
        const comms = await listCommunicationTargets();
        setNotifyTargets(comms.users);
      } catch {
        setNotifyTargets([]);
      }
    })();
  }, []);

  useEffect(() => {
    if (!editPrize) return;
    prizeDirtyRef.current = prizeSnapshot(editPrize);
    setPrizeErrors({});
    setShowAdvanced(Boolean(editPrize.valid_from || editPrize.valid_until || editPrize.max_total_claims));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") requestCloseModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editPrize?.id]);

  const activePrizes = useMemo(() => data?.prizes.filter((p) => p.active) ?? [], [data?.prizes]);

  const prizeWeightOptions = useMemo(() => {
    if (!data?.prizes.length) return [];
    return [...new Set(data.prizes.map((p) => p.weight))].sort((a, b) => a - b);
  }, [data?.prizes]);

  const filteredPrizes = useMemo(() => {
    if (!data) return [];
    return data.prizes.filter((p) => {
      if (prizeSearch.trim()) {
        const q = prizeSearch.trim().toLowerCase();
        if (!p.title.toLowerCase().includes(q) && !(p.value ?? "").toLowerCase().includes(q)) {
          return false;
        }
      }
      if (prizeFilterWeight) {
        const weight = Number(prizeFilterWeight);
        if (Number.isFinite(weight) && p.weight !== weight) return false;
      }
      if (prizeFilterType && p.type !== prizeFilterType) return false;
      return true;
    });
  }, [data, prizeSearch, prizeFilterWeight, prizeFilterType]);

  const pagedPrizes = useMemo(() => {
    return slicePageRows(filteredPrizes, prizePage, prizePageSize);
  }, [filteredPrizes, prizePage, prizePageSize]);

  const filteredClaims = useMemo(() => {
    if (!data) return [];
    return data.claims.filter((c) => {
      const userQ = claimFilterUser.trim().toLowerCase();
      if (userQ) {
        const match =
          String(c.tg_user_id).includes(userQ) ||
          (c.user_id ? String(c.user_id).includes(userQ) : false) ||
          (c.subscription_name ?? "").toLowerCase().includes(userQ);
        if (!match) return false;
      }
      if (claimFilterType && c.prize_type !== claimFilterType) return false;
      if (claimFilterStatus && c.status !== claimFilterStatus) return false;
      if (claimFilterGolden === "golden" && c.prize_golden !== true) return false;
      if (claimFilterGolden === "regular" && c.prize_golden === true) return false;
      return true;
    });
  }, [data, claimFilterUser, claimFilterType, claimFilterStatus, claimFilterGolden]);

  useEffect(() => {
    setClaimPage(1);
  }, [claimFilterUser, claimFilterType, claimFilterStatus, claimFilterGolden, claimPageSize]);

  useEffect(() => {
    setPrizePage(1);
  }, [prizeSearch, prizeFilterWeight, prizeFilterType, prizePageSize]);

  const pagedClaims = useMemo(() => {
    return slicePageRows(filteredClaims, claimPage, claimPageSize);
  }, [filteredClaims, claimPage, claimPageSize]);

  const notifyReachable = useMemo(() => {
    return notifyTargets.filter((u) => Number.isFinite(Number(u.tg_id)) && Number(u.tg_id) > 0);
  }, [notifyTargets]);

  const notifyReachableById = useMemo(() => new Map(notifyReachable.map((u) => [u.id, u])), [notifyReachable]);

  const notifySelectedUsers = useMemo(
    () =>
      notifySelectedIds
        .map((id) => notifyReachableById.get(id))
        .filter((x): x is CommunicationTargetDto => Boolean(x)),
    [notifyReachableById, notifySelectedIds],
  );

  const modeHint = MODE_OPTIONS.find((m) => m.id === data?.config.selection_mode)?.hint ?? "";

  async function onSaveConfig(patch: Partial<DailyGiftAdminDto["config"]>) {
    if (!data) return;
    setSaving(true);
    try {
      const config = await saveDailyGiftConfig({ ...data.config, ...patch });
      setData({ ...data, config });
      setMsg({ type: "ok", text: "Настройки сохранены." });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setSaving(false);
    }
  }

  function openPrizeModal(prize?: DailyGiftPrizeDto) {
    setEditPrize(prize ? { ...prize } : emptyPrize());
    setConfirmClose(false);
  }

  function isPrizeDirty() {
    return editPrize != null && prizeSnapshot(editPrize) !== prizeDirtyRef.current;
  }

  function requestCloseModal() {
    if (isPrizeDirty()) {
      setConfirmClose(true);
      return;
    }
    setEditPrize(null);
    setConfirmClose(false);
  }

  async function onSavePrize() {
    if (!editPrize || !data) return;
    const errors = validatePrize(editPrize);
    setPrizeErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setPrizeSaving(true);
    try {
      const row = await saveDailyGiftPrize({
        ...editPrize,
        title: String(editPrize.title).trim(),
        value: String(editPrize.value).trim(),
        description: String(editPrize.description ?? "").trim() || DEFAULT_DESCRIPTION[editPrize.type ?? "gb"],
      });
      const prizes = data.prizes.some((p) => p.id === row.id)
        ? data.prizes.map((p) => (p.id === row.id ? row : p))
        : [...data.prizes, row];
      setData({ ...data, prizes });
      setEditPrize(null);
      setConfirmClose(false);
      setMsg({ type: "ok", text: "Подарок сохранён." });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setPrizeSaving(false);
    }
  }

  async function onTogglePrizeActive(p: DailyGiftPrizeDto) {
    if (!data) return;
    const row = await saveDailyGiftPrize({ ...p, active: !p.active });
    setData({ ...data, prizes: data.prizes.map((x) => (x.id === row.id ? row : x)) });
  }

  async function onDeletePrize(id: string) {
    if (!data || !window.confirm("Удалить подарок?")) return;
    await deleteDailyGiftPrize(id);
    setData({ ...data, prizes: data.prizes.filter((p) => p.id !== id) });
    setMsg({ type: "ok", text: "Подарок удалён." });
  }

  async function onAddSchedule() {
    if (!data || !scheduleDay || !schedulePrizeId) return;
    await saveDailyGiftSchedule(scheduleDay, schedulePrizeId);
    setData({
      ...data,
      schedules: [
        ...data.schedules.filter((s) => s.day_key !== scheduleDay),
        { day_key: scheduleDay, prize_id: schedulePrizeId },
      ],
    });
    setScheduleDay("");
    setMsg({ type: "ok", text: "Расписание обновлено." });
  }

  async function onSaveQueue() {
    if (!data) return;
    const cfg = await saveDailyGiftQueue(data.config.queue_prize_ids);
    setData({ ...data, config: cfg });
    setMsg({ type: "ok", text: "Очередь сохранена." });
  }

  async function onResetUserClaim(tgUserId: number) {
    if (!data || !Number.isFinite(tgUserId) || tgUserId <= 0) return;
    if (!window.confirm(`Сбросить таймер подарка для пользователя ${tgUserId}? Он сможет открыть подарок повторно.`)) {
      return;
    }
    setResetBusy(true);
    try {
      const result = await resetDailyGiftUserClaim({ tg_user_id: tgUserId });
      setData({ ...data, claims: result.claims });
      setMsg({ type: "ok", text: `Таймер сброшен для ${tgUserId} (день ${result.day_key}).` });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setResetBusy(false);
    }
  }

  async function onResetFromForm() {
    const id = Math.floor(Number(resetUserId.trim()));
    if (!Number.isFinite(id) || id <= 0) {
      setMsg({ type: "err", text: "Укажите корректный Telegram ID пользователя." });
      return;
    }
    await onResetUserClaim(id);
    setResetUserId("");
  }

  async function onSendReminder() {
    const tgIds = [
      ...new Set(
        notifySelectedUsers
          .map((u) => Math.floor(Number(u.tg_id)))
          .filter((n) => Number.isFinite(n) && n > 0),
      ),
    ];
    if (tgIds.length === 0) {
      setMsg({ type: "err", text: "Выберите клиентов через кнопку «Выбор клиентов»." });
      return;
    }
    const label = tgIds.length === 1 ? "1 пользователю" : `${tgIds.length} пользователям`;
    if (!window.confirm(`Отправить напоминание «Ваш ежедневный подарок готов 🎁» ${label}?`)) {
      return;
    }
    setNotifyBusy(true);
    try {
      const result = await sendDailyGiftReminderManual({ tg_user_ids: tgIds });
      if (result.failed === 0) {
        setMsg({ type: "ok", text: `Напоминание отправлено: ${result.sent} из ${result.total}.` });
      } else {
        const failedIds = result.results.filter((r) => !r.ok).map((r) => r.tg_user_id).join(", ");
        setMsg({
          type: "err",
          text: `Отправлено ${result.sent} из ${result.total}. Ошибки: ${failedIds}`,
        });
      }
      void refresh();
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setNotifyBusy(false);
    }
  }

  const previewTitle = editPrize?.title?.trim() || "Название подарка";
  const previewDesc = editPrize?.description?.trim() || DEFAULT_DESCRIPTION[editPrize?.type ?? "gb"];
  const previewIcon =
    editPrize?.type === "promo"
      ? "🏷️"
      : editPrize?.type === "discount"
        ? "💸"
        : editPrize?.type === "days"
          ? "📅"
          : editPrize?.type === "gb"
            ? "📶"
            : "🎁";

  const body = (
    <>
      <div className="daily-gift-page">
        {embedded ? (
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "0.75rem" }}>
            <button type="button" className="ghost" disabled={loading} onClick={() => void refresh()}>
              Обновить
            </button>
          </div>
        ) : (
          <PageSectionHero
            title="Ежедневный подарок"
            helpCards={[
              {
                kicker: "Призы",
                title: "Награды и шансы",
                text: "Настройка наград: ГБ, дни подписки, промокоды и персональные скидки.",
              },
              {
                kicker: "Выдача",
                title: "Режимы и очередь",
                text: "Случайный выбор по весам, расписание по датам или строгая очередь.",
              },
              {
                kicker: "Отчёт",
                title: "Журнал выдач",
                text: "Компактная история получений с ограничением строк и быстрым сбросом.",
              },
            ]}
            actions={
              <button type="button" className="ghost" disabled={loading} onClick={() => void refresh()}>
                Обновить
              </button>
            }
          >
            {msg ? <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`}>{msg.text}</div> : null}
          </PageSectionHero>
        )}
        {embedded && msg ? <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`}>{msg.text}</div> : null}

        {loading && !data ? (
          <section className="panel">
            <PageLoadingState />
          </section>
        ) : null}

        {data ? (
          <>
            {/* Top Hero Banner */}
            <div className="daily-gift-hero-banner">
              <div className="daily-gift-hero-banner__left">
                <div className="daily-gift-hero-banner__icon" aria-hidden>
                  🎁
                </div>
                <div>
                  <h2 className="daily-gift-hero-banner__title">Ежедневный подарок в WebApp</h2>
                  <p className="daily-gift-hero-banner__desc">
                    {data.config.enabled
                      ? "Блок подарка на вкладке «Активности» в Mini App для клиентов с активной подпиской"
                      : "Выключен — пользователи не видят блок ежедневного подарка"}
                  </p>
                </div>
              </div>
              <div className="daily-gift-hero-banner__right">
                <span className={`pill ${data.config.enabled ? "ok" : "muted"}`}>
                  {data.config.enabled ? "Активен" : "Выключен"}
                </span>
                <button
                  type="button"
                  className={`toggle ${data.config.enabled ? "on" : ""}`}
                  aria-pressed={data.config.enabled}
                  disabled={saving}
                  onClick={() => void onSaveConfig({ enabled: !data.config.enabled })}
                />
              </div>
            </div>

            {/* Top KPI Metrics Row */}
            <div className="daily-gift-kpi-grid">
              <div className="daily-gift-kpi-card">
                <span className="daily-gift-kpi-card__label">Режим выдачи</span>
                <span className="daily-gift-kpi-card__value">
                  {data.config.selection_mode === "random"
                    ? "Случайный"
                    : data.config.selection_mode === "scheduled"
                      ? "Расписание"
                      : "Очередь"}
                </span>
                <span className="daily-gift-kpi-card__hint">
                  {data.config.selection_mode === "random" ? "по заданным весам" : "по порядку или датам"}
                </span>
              </div>
              <div className="daily-gift-kpi-card">
                <span className="daily-gift-kpi-card__label">Сброс подарка</span>
                <span className="daily-gift-kpi-card__value">
                  {data.config.reset_hour}:{String(data.config.reset_minute).padStart(2, "0")}
                </span>
                <span className="daily-gift-kpi-card__hint">{timezone}</span>
              </div>
              <div className="daily-gift-kpi-card">
                <span className="daily-gift-kpi-card__label">Всего выдач</span>
                <span className="daily-gift-kpi-card__value">{data.claims.length}</span>
                <span className="daily-gift-kpi-card__hint">в журнале событий</span>
              </div>
              <div className="daily-gift-kpi-card">
                <span className="daily-gift-kpi-card__label">С напоминаниями</span>
                <span className="daily-gift-kpi-card__value">{data.reminders_count}</span>
                <span className="daily-gift-kpi-card__hint">подписчиков в Telegram</span>
              </div>
            </div>

            {/* Section Segmented Navigation Tabs */}
            <div className="survey-segmented daily-gift-nav-tabs" role="tablist" aria-label="Вкладки ежедневного подарка">
              <button
                type="button"
                role="tab"
                className={`survey-segmented-btn${activeTab === "settings" ? " active" : ""}`}
                aria-selected={activeTab === "settings"}
                onClick={() => setTab("settings")}
              >
                <span aria-hidden>🎁</span> Настройки и призы ({data.prizes.length})
              </button>
              <button
                type="button"
                role="tab"
                className={`survey-segmented-btn${activeTab === "claims" ? " active" : ""}`}
                aria-selected={activeTab === "claims"}
                onClick={() => setTab("claims")}
              >
                <span aria-hidden>📋</span> Журнал выдач ({data.claims.length})
              </button>
              <button
                type="button"
                role="tab"
                className={`survey-segmented-btn${activeTab === "reminders" ? " active" : ""}`}
                aria-selected={activeTab === "reminders"}
                onClick={() => setTab("reminders")}
              >
                <span aria-hidden>🔔</span> Напоминания ({data.reminders_count})
              </button>
            </div>

            {/* TAB 1: SETTINGS & PRIZES */}
            {activeTab === "settings" ? (
              <div className="daily-gift-page__stack">
                <section className="panel daily-gift-card">
                  <div className="daily-gift-card__head">
                    <div>
                      <h2 className="daily-gift-card__title">Режим выдачи наград</h2>
                      <p className="daily-gift-card__desc">Как алгоритм выбирает подарок при открытии клиентом</p>
                    </div>
                  </div>

                  <div className="form-field daily-gift-field-narrow" style={{ marginTop: "0.25rem" }}>
                    <label>Алгоритм выбора</label>
                    <select
                      value={data.config.selection_mode}
                      disabled={saving}
                      onChange={(e) => void onSaveConfig({ selection_mode: e.target.value as DailyGiftSelectionMode })}
                    >
                      {MODE_OPTIONS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    <p className="field-hint">{modeHint}</p>
                  </div>
                </section>

                <section className="panel daily-gift-card">
                  <div className="daily-gift-card__head">
                    <div>
                      <h2 className="daily-gift-card__title">Список призов</h2>
                      <p className="daily-gift-card__desc">
                        Награды, которые могут выпадать клиентам при ежедневном открытии
                      </p>
                    </div>
                    <button type="button" className="primary daily-gift-btn-add" onClick={() => openPrizeModal()}>
                      + Добавить подарок
                    </button>
                  </div>

                  {data.prizes.length === 0 ? (
                    <div className="daily-gift-empty">
                      <div className="daily-gift-empty__icon" aria-hidden>
                        🎁
                      </div>
                      <h3>Призов пока нет</h3>
                      <p>Добавьте первый подарок, чтобы пользователи могли получать ежедневные награды.</p>
                      <button type="button" className="primary" onClick={() => openPrizeModal()}>
                        + Добавить подарок
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="daily-gift-filters-bar">
                        <input
                          type="search"
                          placeholder="Поиск по названию или значению…"
                          value={prizeSearch}
                          onChange={(e) => setPrizeSearch(e.target.value)}
                        />
                        <select
                          value={prizeFilterType}
                          onChange={(e) => setPrizeFilterType(e.target.value as "" | DailyGiftPrizeType)}
                        >
                          <option value="">Все типы</option>
                          {PRIZE_TYPE_OPTIONS.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                        <select value={prizeFilterWeight} onChange={(e) => setPrizeFilterWeight(e.target.value)}>
                          <option value="">Все веса</option>
                          {prizeWeightOptions.map((w) => (
                            <option key={w} value={String(w)}>
                              Вес: {w}
                            </option>
                          ))}
                        </select>
                        {prizeSearch || prizeFilterWeight || prizeFilterType ? (
                          <button
                            type="button"
                            className="ghost"
                            onClick={() => {
                              setPrizeSearch("");
                              setPrizeFilterWeight("");
                              setPrizeFilterType("");
                              setPrizePage(1);
                            }}
                          >
                            Сбросить
                          </button>
                        ) : null}
                      </div>

                      {filteredPrizes.length === 0 ? (
                        <div className="daily-gift-empty daily-gift-empty--compact">
                          <h3>Ничего не найдено</h3>
                          <p>Попробуйте изменить поисковый запрос или фильтры.</p>
                        </div>
                      ) : (
                        <div className="report-table-card">
                          <div className="report-table-scroll">
                            <table className="data-table daily-gift-table">
                              <thead>
                                <tr>
                                  <th>Название</th>
                                  <th>Тип</th>
                                  <th>Значение</th>
                                  <th>Вес (шанс)</th>
                                  <th>Выдано</th>
                                  <th>Активен</th>
                                  <th>Действия</th>
                                </tr>
                              </thead>
                              <tbody>
                                {pagedPrizes.map((p) => (
                                  <tr key={p.id}>
                                    <td>
                                      <strong>{p.title}</strong>
                                      {p.golden ? (
                                        <span className="daily-gift-golden-badge" title="Золотой подарок">
                                          ✦ Золотой
                                        </span>
                                      ) : null}
                                    </td>
                                    <td>
                                      <span className={`daily-gift-type-pill daily-gift-type-pill--${p.type}`}>
                                        {TYPE_BADGE[p.type]}
                                      </span>
                                    </td>
                                    <td>{p.value}</td>
                                    <td>{p.weight}</td>
                                    <td>{p.claims_count}</td>
                                    <td>
                                      <button
                                        type="button"
                                        className={`toggle toggle-sm ${p.active ? "on" : ""}`}
                                        aria-label={p.active ? "Выключить" : "Включить"}
                                        onClick={() => void onTogglePrizeActive(p)}
                                      />
                                    </td>
                                    <td className="daily-gift-actions">
                                      <button type="button" className="ghost" onClick={() => openPrizeModal(p)}>
                                        Изменить
                                      </button>
                                      <button
                                        type="button"
                                        className="ghost danger"
                                        onClick={() => void onDeletePrize(p.id)}
                                      >
                                        Удалить
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          <TablePaginationControl
                            page={prizePage}
                            pageSize={prizePageSize}
                            total={filteredPrizes.length}
                            onPageChange={setPrizePage}
                            onPageSizeChange={setPrizePageSize}
                            pageSizeOptions={[10, 25, 50]}
                            itemLabel="подарков"
                          />
                        </div>
                      )}
                    </>
                  )}
                </section>

                {/* SCHEDULED MODE BLOCK */}
                {data.config.selection_mode === "scheduled" ? (
                  <section className="panel daily-gift-card">
                    <h2 className="daily-gift-card__title">Расписание призов по датам</h2>
                    <p className="daily-gift-card__desc">Назначьте конкретный подарок на определённый календарный день</p>
                    <div className="daily-gift-schedule-form" style={{ marginTop: "0.85rem" }}>
                      <div className="form-field">
                        <label>Дата</label>
                        <input type="date" value={scheduleDay} onChange={(e) => setScheduleDay(e.target.value)} />
                      </div>
                      <div className="form-field">
                        <label>Подарок</label>
                        <select value={schedulePrizeId} onChange={(e) => setSchedulePrizeId(e.target.value)}>
                          <option value="">— Выберите подарок —</option>
                          {activePrizes.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        className="primary"
                        disabled={!scheduleDay || !schedulePrizeId}
                        onClick={() => void onAddSchedule()}
                      >
                        Добавить в расписание
                      </button>
                    </div>
                    {data.schedules.length > 0 ? (
                      <ul className="daily-gift-schedule-list" style={{ marginTop: "0.75rem" }}>
                        {data.schedules.map((s) => {
                          const p = data.prizes.find((x) => x.id === s.prize_id);
                          return (
                            <li key={s.day_key}>
                              <span>
                                <strong>{s.day_key}</strong> → {p?.title ?? s.prize_id}
                              </span>
                              <button
                                type="button"
                                className="ghost danger"
                                onClick={() => void deleteDailyGiftSchedule(s.day_key).then(refresh)}
                              >
                                Удалить
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </section>
                ) : null}

                {/* QUEUE MODE BLOCK */}
                {data.config.selection_mode === "queue" ? (
                  <section className="panel daily-gift-card">
                    <h2 className="daily-gift-card__title">Очередь выдачи подарков</h2>
                    <p className="field-hint">Выберите призы, которые будут выдаваться по порядку очереди</p>
                    <div className="daily-gift-queue-list" style={{ marginTop: "0.75rem" }}>
                      {data.prizes
                        .filter((p) => p.active)
                        .map((p) => (
                          <div key={p.id} className="form-field shop-toggle-row daily-gift-queue-row">
                            <span>{p.title}</span>
                            <button
                              type="button"
                              className={`toggle toggle-sm ${data.config.queue_prize_ids.includes(p.id) ? "on" : ""}`}
                              onClick={() => {
                                const ids = data.config.queue_prize_ids.includes(p.id)
                                  ? data.config.queue_prize_ids.filter((id) => id !== p.id)
                                  : [...data.config.queue_prize_ids, p.id];
                                setData({ ...data, config: { ...data.config, queue_prize_ids: ids } });
                              }}
                            />
                          </div>
                        ))}
                    </div>
                    <button type="button" className="primary" disabled={saving} onClick={() => void onSaveQueue()}>
                      Сохранить очередь
                    </button>
                  </section>
                ) : null}

                {/* QUICK RESET USER TIMER */}
                <section className="panel daily-gift-card">
                  <div className="daily-gift-card__head">
                    <div>
                      <h2 className="daily-gift-card__title">Быстрый сброс таймера</h2>
                      <p className="daily-gift-card__desc">
                        Обнуляет таймер получения за текущий день — клиент сможет открыть подарок снова прямо сейчас
                      </p>
                    </div>
                  </div>
                  <div className="daily-gift-reset-row" style={{ marginTop: "0.65rem" }}>
                    <div className="form-field daily-gift-field-narrow daily-gift-reset-field">
                      <label>Telegram ID клиента</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="Например: 123456789"
                        value={resetUserId}
                        disabled={resetBusy}
                        onChange={(e) => setResetUserId(e.target.value.replace(/\D/g, ""))}
                      />
                    </div>
                    <button
                      type="button"
                      className="primary"
                      disabled={resetBusy || !resetUserId.trim()}
                      onClick={() => void onResetFromForm()}
                    >
                      {resetBusy ? "Сброс…" : "Сбросить таймер"}
                    </button>
                  </div>
                </section>
              </div>
            ) : null}

            {/* TAB 2: CLAIMS REPORT (THE REPORT WITH 1-50 ROWS LIMIT) */}
            {activeTab === "claims" ? (
              <section className="panel daily-gift-card">
                <div className="daily-gift-card__head">
                  <div>
                    <h2 className="daily-gift-card__title">Журнал выдач</h2>
                    <p className="daily-gift-card__desc">
                      История открытий подарков с ограничением строк (1–50) и фильтрацией
                    </p>
                  </div>
                </div>

                <div className="daily-gift-filters-bar">
                  <input
                    type="search"
                    placeholder="Поиск по подписке или Telegram ID…"
                    value={claimFilterUser}
                    onChange={(e) => setClaimFilterUser(e.target.value)}
                  />
                  <select
                    value={claimFilterType}
                    onChange={(e) => setClaimFilterType(e.target.value as "" | DailyGiftPrizeType)}
                  >
                    <option value="">Все типы наград</option>
                    {PRIZE_TYPE_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  <select value={claimFilterStatus} onChange={(e) => setClaimFilterStatus(e.target.value)}>
                    <option value="">Все статусы</option>
                    <option value="applied">Успешно</option>
                    <option value="failed">Ошибка</option>
                    <option value="pending">В обработке</option>
                  </select>
                  <div className="survey-segmented daily-gift-golden-filter" role="group" aria-label="Тип подарка">
                    <button
                      type="button"
                      className={`survey-segmented-btn${claimFilterGolden === "" ? " active" : ""}`}
                      onClick={() => setClaimFilterGolden("")}
                    >
                      Все
                    </button>
                    <button
                      type="button"
                      className={`survey-segmented-btn${claimFilterGolden === "regular" ? " active" : ""}`}
                      onClick={() => setClaimFilterGolden("regular")}
                    >
                      Обычные
                    </button>
                    <button
                      type="button"
                      className={`survey-segmented-btn${claimFilterGolden === "golden" ? " active" : ""}`}
                      onClick={() => setClaimFilterGolden("golden")}
                    >
                      ✦ Золотые
                    </button>
                  </div>
                  {claimFilterUser || claimFilterType || claimFilterStatus || claimFilterGolden ? (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => {
                        setClaimFilterUser("");
                        setClaimFilterType("");
                        setClaimFilterStatus("");
                        setClaimFilterGolden("");
                        setClaimPage(1);
                      }}
                    >
                      Сбросить фильтры
                    </button>
                  ) : null}
                </div>

                {filteredClaims.length === 0 ? (
                  <div className="daily-gift-empty daily-gift-empty--compact">
                    <h3>{data.claims.length === 0 ? "Выдач пока нет" : "Ничего не найдено"}</h3>
                    <p>
                      {data.claims.length === 0
                        ? "Когда пользователи начнут открывать ежедневные подарки, история появится здесь."
                        : "Попробуйте изменить параметры поиска или сбросить фильтры."}
                    </p>
                  </div>
                ) : (
                  <div className="report-table-card">
                    <div className="report-table-scroll">
                      <table className="data-table daily-gift-table compact">
                        <thead>
                          <tr>
                            <th>Дата и время</th>
                            <th>Подписка / Клиент</th>
                            <th>Подарок</th>
                            <th>Тип</th>
                            <th>Статус</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {pagedClaims.map((c) => (
                            <tr key={c.id}>
                              <td>{new Date(c.opened_at).toLocaleString("ru-RU")}</td>
                              <td>
                                {c.subscription_name ? (
                                  <span className="mono">{c.subscription_name}</span>
                                ) : c.user_id ? (
                                  <span title={`Подписка ID ${c.user_id}`}>ID {c.user_id}</span>
                                ) : (
                                  <span title={`Telegram ID ${c.tg_user_id}`}>ID {c.tg_user_id}</span>
                                )}
                              </td>
                              <td>
                                <strong>{c.prize_title}</strong>
                                {c.prize_golden ? (
                                  <span className="daily-gift-golden-badge" title="Золотой подарок">
                                    ✦ Золотой
                                  </span>
                                ) : null}
                              </td>
                              <td>
                                <span className={`daily-gift-type-pill daily-gift-type-pill--${c.prize_type}`}>
                                  {TYPE_BADGE[c.prize_type as DailyGiftPrizeType] ?? c.prize_type}
                                </span>
                              </td>
                              <td>{claimStatusBadge(c.status)}</td>
                              <td className="daily-gift-actions">
                                <button
                                  type="button"
                                  className="ghost daily-gift-reset-btn"
                                  disabled={resetBusy}
                                  title="Сбросить таймер для этого клиента за сегодня"
                                  onClick={() => void onResetUserClaim(c.tg_user_id)}
                                >
                                  Сбросить
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <TablePaginationControl
                      page={claimPage}
                      pageSize={claimPageSize}
                      total={filteredClaims.length}
                      onPageChange={setClaimPage}
                      onPageSizeChange={setClaimPageSize}
                      pageSizeOptions={[10, 25, 50]}
                      itemLabel="выдач"
                    />
                  </div>
                )}
              </section>
            ) : null}

            {/* TAB 3: REMINDERS */}
            {activeTab === "reminders" ? (
              <div className="daily-gift-page__stack">
                <section className="panel daily-gift-card">
                  <div className="daily-gift-card__head">
                    <div>
                      <h2 className="daily-gift-card__title">Рассылка напоминаний в Telegram</h2>
                      <p className="daily-gift-card__desc">
                        Отправка уведомления «Ваш ежедневный подарок готов 🎁» с кнопкой «Открыть приложение».
                        Не зависит от фонового таймера.
                      </p>
                    </div>
                  </div>

                  <div className="form-field daily-gift-notify-pick" style={{ marginTop: "0.5rem" }}>
                    <label>Клиенты для получения напоминания</label>
                    <div className="comms-selected-row">
                      <button
                        type="button"
                        className="ghost"
                        disabled={notifyBusy}
                        onClick={() => setNotifyPickerOpen(true)}
                      >
                        Выбор клиентов
                      </button>
                      <span className="field-hint">Выбрано: {notifySelectedUsers.length}</span>
                    </div>
                    {notifySelectedUsers.length > 0 ? (
                      <div className="comms-selected-chips">
                        {notifySelectedUsers.slice(0, 12).map((u) => (
                          <span key={u.id} className="comms-chip">
                            {subscriptionLabel(u)}
                          </span>
                        ))}
                        {notifySelectedUsers.length > 12 ? (
                          <span className="comms-chip">+{notifySelectedUsers.length - 12}</span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <div className="daily-gift-notify-actions" style={{ marginTop: "1rem" }}>
                    <button
                      type="button"
                      className="primary"
                      disabled={notifyBusy || notifySelectedUsers.length === 0}
                      onClick={() => void onSendReminder()}
                    >
                      {notifyBusy ? "Отправка…" : "Отправить напоминание"}
                    </button>
                  </div>
                </section>

                <ClientPickerModal
                  open={notifyPickerOpen}
                  users={notifyReachable}
                  selectedIds={notifySelectedIds}
                  onClose={() => setNotifyPickerOpen(false)}
                  onConfirm={setNotifySelectedIds}
                />
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      <DailyGiftPrizeModal
        editPrize={editPrize}
        setEditPrize={setEditPrize}
        prizeErrors={prizeErrors}
        showAdvanced={showAdvanced}
        setShowAdvanced={setShowAdvanced}
        prizeSaving={prizeSaving}
        confirmClose={confirmClose}
        setConfirmClose={setConfirmClose}
        previewIcon={previewIcon}
        previewTitle={previewTitle}
        previewDesc={previewDesc}
        requestCloseModal={requestCloseModal}
        onSavePrize={onSavePrize}
      />
    </>
  );

  return body;
}
