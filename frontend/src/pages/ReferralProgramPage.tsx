import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PanelTabs from "../components/PanelTabs";
import DualListPicker from "../components/DualListPicker";
import PageLoadingState from "../components/PageLoadingState";
import PageSectionHero from "../components/PageSectionHero";
import Spinner from "../components/Spinner";
import { useModalEscape } from "../hooks/useModalEscape";
import {
  confirmReferralInvitePurchase,
  grantReferralAdminGift,
  listUsers,
  loadReferralEvents,
  loadReferralMeta,
  loadReferralProgram,
  loadReferralReport,
  loadReferralStats,
  loadSubscriptionShop,
  referralEventsExportUrl,
  referralEventsXlsxExportUrl,
  rejectReferralInvite,
  saveReferralProgram,
  type ReferralEventDto,
  type ReferralMetaDto,
  type ReferralProgramDto,
  type ReferralReportRowDto,
  type ReferralStatsDto,
  type SubscriptionShopDto,
  type UserDto,
} from "../api";
import AdminModalBackdrop from "../components/AdminModalBackdrop";
import { previewAdminGiftTelegramText } from "../referralAdminGiftPreview";
import { usePanelSettings } from "../panelSettingsContext";
import { applyReferralInviteVars } from "../referralInvitePreview";
import { subscriptionLabel } from "../subscriptionLabel";
import { usePanelTabParam } from "../lib/panelTabRoute";
import { adminT, useAdminI18n } from "../i18n/adminI18n";

const REFERRAL_TABS = ["settings", "report"] as const;
type EventFilter = "all" | "invitations" | "rewards" | "gifts" | "errors";

function cfgEqual(a: ReferralProgramDto, b: ReferralProgramDto): boolean {
  return (
    a.enabled === b.enabled &&
    a.inviter_reward_gb === b.inviter_reward_gb &&
    a.inviter_reward_days === b.inviter_reward_days &&
    a.invited_discount_percent === b.invited_discount_percent &&
    a.invite_copy_text.trim() === b.invite_copy_text.trim()
  );
}

function validateCfg(cfg: ReferralProgramDto): string | null {
  if (cfg.inviter_reward_days < 0) return adminT("Дни не могут быть меньше 0.");
  if (cfg.invited_discount_percent < 0 || cfg.invited_discount_percent > 100) {
    return adminT("Скидка должна быть от 0 до 100%.");
  }
  if (!cfg.invite_copy_text.trim()) return adminT("Текст приглашения не может быть пустым.");
  return null;
}

function eventKindRu(kind: ReferralEventDto["kind"]): string {
  if (kind === "invitation") return adminT("Приглашение");
  if (kind === "reward") return adminT("Награда");
  if (kind === "admin_gift") return adminT("Ручной подарок");
  return adminT("Ошибка");
}

function formatStatDiscount(v: number | null): string {
  if (v == null) return adminT("нет данных");
  return `${v}%`;
}

function formatStatConversion(v: number | null): string {
  if (v == null) return adminT("нет данных");
  return `${v}%`;
}

export default function ReferralProgramPage() {
  const { t, lang } = useAdminI18n();
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  const panel = usePanelSettings();
  const [cfg, setCfg] = useState<ReferralProgramDto | null>(null);
  const [savedCfg, setSavedCfg] = useState<ReferralProgramDto | null>(null);
  const [shop, setShop] = useState<SubscriptionShopDto | null>(null);
  const [stats, setStats] = useState<ReferralStatsDto | null>(null);
  const [meta, setMeta] = useState<ReferralMetaDto | null>(null);
  const [events, setEvents] = useState<ReferralEventDto[]>([]);
  const [reportRows, setReportRows] = useState<ReferralReportRowDto[]>([]);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [giftUserIds, setGiftUserIds] = useState<number[]>([]);
  const [giftPickerOpen, setGiftPickerOpen] = useState(false);
  const [giftKind, setGiftKind] = useState<"gb" | "days">("gb");
  const [giftAmount, setGiftAmount] = useState(30);
  const [giftComment, setGiftComment] = useState("");
  const [giftConfirmOpen, setGiftConfirmOpen] = useState(false);
  const [giftBusy, setGiftBusy] = useState(false);
  const [inviteActionBusy, setInviteActionBusy] = useState<number | null>(null);
  const [giftEvents, setGiftEvents] = useState<ReferralEventDto[]>([]);
  useModalEscape(() => setGiftConfirmOpen(false), giftConfirmOpen && !giftBusy);
  const grantGiftLock = useRef(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedLoading, setFeedLoading] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [inviterRewardDaysEmpty, setInviterRewardDaysEmpty] = useState(false);
  const [invitedDiscountEmpty, setInvitedDiscountEmpty] = useState(false);
  const { tab: mainTab, setTab: setMainTab } = usePanelTabParam("/referral-program", REFERRAL_TABS);
  const [eventFilter, setEventFilter] = useState<EventFilter>("all");
  const [eventSearch, setEventSearch] = useState("");
  const [eventFrom, setEventFrom] = useState("");
  const [eventTo, setEventTo] = useState("");

  const brandName =
    meta?.brand_name?.trim() ||
    panel.settings?.panel.brandName?.trim() ||
    "Сервис";

  const dirty = cfg && savedCfg ? !cfgEqual(cfg, savedCfg) : false;

  const refreshEvents = useCallback(async () => {
    setFeedLoading(true);
    try {
      const kindMap: Record<EventFilter, string> = {
        all: "all",
        invitations: "invitations",
        rewards: "rewards",
        gifts: "gifts",
        errors: "errors",
      };
      const [r, gifts] = await Promise.all([
        loadReferralEvents({
          kind: kindMap[eventFilter],
          q: eventSearch.trim() || undefined,
          from: eventFrom || undefined,
          to: eventTo || undefined,
        }),
        loadReferralEvents({ kind: "gifts" }),
      ]);
      setEvents(r.entries ?? []);
      setGiftEvents((gifts.entries ?? []).filter((e) => e.kind === "admin_gift"));
    } catch (e) {
      setToast({ type: "err", text: String(e) });
    } finally {
      setFeedLoading(false);
    }
  }, [eventFilter, eventSearch, eventFrom, eventTo]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setToast(null);
    try {
      const [c, s, st, m, u, rep] = await Promise.all([
        loadReferralProgram(),
        loadSubscriptionShop(),
        loadReferralStats(),
        loadReferralMeta(),
        listUsers(),
        loadReferralReport(),
      ]);
      setCfg(c);
      setSavedCfg(c);
      setShop(s);
      setStats(st);
      setMeta(m);
      setUsers(u);
      setReportRows(rep.rows ?? []);
      setInviterRewardDaysEmpty(false);
      setInvitedDiscountEmpty(false);
    } catch (e) {
      setToast({ type: "err", text: String(e) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!loading) void refreshEvents();
  }, [refreshEvents, loading]);

  const discounted = useMemo(() => {
    if (!cfg || !shop) return [];
    return shop.plans.map((p) => {
      const gbLabel = p.total_gb <= 0 ? t("Безлимит") : `${p.total_gb}${t("ГБ")}`;
      return {
        id: p.id,
        title: t("Трафик {gb} / {days} дней", { gb: gbLabel, days: p.days }),
        oldPrice: p.price_rub,
        newPrice: Math.max(0, Math.floor(p.price_rub - (p.price_rub * cfg.invited_discount_percent) / 100)),
      };
    });
  }, [cfg, shop, t]);

  const invitePreview = useMemo(() => {
    if (!cfg) return "";
    const link = meta?.sample_ref_link ?? "https://t.me/your_bot?start=ref_12345";
    return applyReferralInviteVars(cfg.invite_copy_text, {
      ref_link: link,
      discount: `${cfg.invited_discount_percent}%`,
      brand: brandName,
    });
  }, [cfg, meta, brandName]);

  const sharePreview = useMemo(() => {
    const link = meta?.sample_ref_link ?? "https://t.me/your_bot?start=ref_12345";
    return `${invitePreview}\n${link}`;
  }, [invitePreview, meta]);

  async function onSave() {
    if (!cfg) return;
    if (inviterRewardDaysEmpty || invitedDiscountEmpty) {
      setToast({ type: "err", text: t("Нельзя сохранять пустые значения.") });
      return;
    }
    const err = validateCfg(cfg);
    if (err) {
      setToast({ type: "err", text: err });
      return;
    }
    setSaving(true);
    setToast(null);
    try {
      const next = await saveReferralProgram({
        ...cfg,
        inviter_reward_gb: 0,
        invite_copy_text: cfg.invite_copy_text.trim(),
      });
      setCfg(next);
      setSavedCfg(next);
      const st = await loadReferralStats();
      setStats(st);
      setToast({ type: "ok", text: t("Настройки реферальной программы сохранены") });
    } catch (e) {
      const raw = String(e);
      if (raw.includes("invite_copy_text")) {
        setToast({ type: "err", text: t("Текст приглашения не может быть пустым.") });
      } else {
        setToast({ type: "err", text: raw });
      }
    } finally {
      setSaving(false);
    }
  }

  async function onGrantGiftConfirmed() {
    if (giftUserIds.length === 0) return;
    if (grantGiftLock.current) return;
    const amount = Math.max(1, Math.floor(Number(giftAmount) || 0));
    grantGiftLock.current = true;
    setGiftBusy(true);
    setGiftConfirmOpen(false);
    setToast(null);
    try {
      const r = await grantReferralAdminGift({
        user_ids: giftUserIds,
        kind: giftKind,
        amount,
        admin_comment: giftComment.trim() || undefined,
      });
      const skipped = r.errors?.length ?? 0;
      setToast({
        type: "ok",
        text:
          skipped > 0
            ? t("Подарок поставлен в очередь для {queued} из {total} ({skipped} пропущено).", {
                queued: r.queued,
                total: giftUserIds.length,
                skipped,
              })
            : t("Подарок принят для {queued} пользователей. Начисление выполняется в фоне.", { queued: r.queued }),
      });
      setGiftComment("");
      const [st] = await Promise.all([loadReferralStats()]);
      setStats(st);
      window.setTimeout(() => void refreshEvents(), 1500);
    } catch (e) {
      const raw = String(e);
      if (raw.includes("gift_already_processing")) {
        setToast({ type: "err", text: t("Подарок для этого пользователя уже начисляется.") });
      } else if (raw.includes("user_unlimited_gb")) {
        setToast({ type: "err", text: t("У пользователя безлимит — выберите подарок в днях.") });
      } else if (raw.includes("user_no_tg_id")) {
        setToast({ type: "err", text: t("У пользователя не указан Telegram ID.") });
      } else {
        setToast({ type: "err", text: raw });
      }
    } finally {
      setGiftBusy(false);
      window.setTimeout(() => {
        grantGiftLock.current = false;
      }, 800);
    }
  }

  const giftUsers = useMemo(
    () => [...users].sort((a, b) => subscriptionLabel(a).localeCompare(subscriptionLabel(b), "ru")),
    [users],
  );

  const giftUserPickerItems = useMemo(
    () =>
      giftUsers.map((u) => ({
        id: u.id,
        label: `${subscriptionLabel(u)}${u.tg_id ? ` (tg ${u.tg_id})` : ""}`,
      })),
    [giftUsers],
  );

  const giftKindLabel = giftKind === "gb" ? t("Гигабайты") : t("Дни подписки");

  const giftPreviewNames = useMemo(() => {
    const labels = giftUserIds
      .map((id) => giftUsers.find((u) => u.id === id))
      .filter((u): u is UserDto => u != null)
      .map((u) => subscriptionLabel(u));
    return labels;
  }, [giftUserIds, giftUsers]);

  const giftMessagePreview = useMemo(() => {
    const sample = giftPreviewNames[0] ?? t("подписку");
    return previewAdminGiftTelegramText(giftKind, giftAmount, sample);
  }, [giftKind, giftAmount, giftPreviewNames, t]);

  async function onConfirmInvite(tgUserId: number) {
    if (inviteActionBusy != null) return;
    setInviteActionBusy(tgUserId);
    setToast(null);
    try {
      const r = await confirmReferralInvitePurchase(tgUserId);
      setToast({
        type: "ok",
        text: r.telegram_sent
          ? t("Покупка подтверждена — пригласившему отправлен выбор награды.")
          : t("Покупка подтверждена, но Telegram не доставлен."),
      });
      const st = await loadReferralStats();
      setStats(st);
      await refreshEvents();
    } catch (e) {
      setToast({ type: "err", text: String(e) });
    } finally {
      setInviteActionBusy(null);
    }
  }

  async function onRejectInvite(tgUserId: number, inviteeLabel: string) {
    if (inviteActionBusy != null) return;
    const ok = panel.confirmDangerous(
      t("Отклонить приглашение «{name}»?\n\nСтатус «ожидает покупки» будет сброшен, запись исчезнет из журнала.", {
        name: inviteeLabel,
      }),
    );
    if (!ok) return;
    setInviteActionBusy(tgUserId);
    setToast(null);
    try {
      await rejectReferralInvite(tgUserId);
      setToast({ type: "ok", text: t("Приглашение отклонено, статус сброшен.") });
      const st = await loadReferralStats();
      setStats(st);
      await refreshEvents();
    } catch (e) {
      setToast({ type: "err", text: String(e) });
    } finally {
      setInviteActionBusy(null);
    }
  }

  function exportEvents() {
    window.open(referralEventsExportUrl({ kind: eventFilter === "all" ? undefined : eventFilter }), "_blank");
  }

  function exportEventsXlsx() {
    window.open(
      referralEventsXlsxExportUrl({ kind: eventFilter === "all" ? undefined : eventFilter }),
      "_blank",
    );
  }

  return (
    <>
      <PageSectionHero
        title={t("Реферальная программа")}
        helpCards={[
          {
            kicker: t("Инвайты"),
            title: t("Приглашения"),
            text: t("Кнопка «Пригласи друга» в боте и учёт приглашений."),
          },
          {
            kicker: t("Скидки"),
            title: t("Для приглашённых"),
            text: t("Скидки новым клиентам по реферальной ссылке."),
          },
          {
            kicker: t("Награды"),
            title: t("Для пригласивших"),
            text: t("Дни подписки за успешные приглашения начисляются автоматически."),
          },
        ]}
        actions={
          <>
            <button type="button" className="ghost" disabled={loading || saving} onClick={() => void refresh()}>
              {t("Обновить")}
            </button>
            <button
              type="button"
              className="primary"
              disabled={!cfg || saving || !dirty}
              onClick={() => void onSave()}
            >
              {saving ? (
                <>
                  <Spinner /> {t("Сохранение…")}
                </>
              ) : (
                t("Сохранить")
              )}
            </button>
          </>
        }
      >
        {dirty ? <p className="referral-unsaved-hint">{t("Есть несохранённые изменения")}</p> : null}
        {toast ? <div className={`flash ${toast.type === "ok" ? "ok" : "err"}`}>{toast.text}</div> : null}
      </PageSectionHero>

      {loading || !cfg ? (
        <section className="panel">
          <PageLoadingState />
        </section>
      ) : (
        <>
          {!cfg.enabled ? (
            <section className="panel">
              <div className="flash warn referral-disabled-banner">
                {t("Реферальная программа выключена. Кнопка «Пригласи друга» скрыта в Telegram-боте.")}
              </div>
            </section>
          ) : null}

          <section className="panel referral-stats-panel">
            <div className="referral-stats-grid">
              <div className="referral-stat-card">
                <span className="referral-stat-label">{t("Всего приглашений")}</span>
                <strong>{stats?.total_invites ?? 0}</strong>
              </div>
              <div className="referral-stat-card">
                <span className="referral-stat-label">{t("Активных приглашений")}</span>
                <strong>{stats?.active_invites ?? 0}</strong>
              </div>
              <div className="referral-stat-card">
                <span className="referral-stat-label">{t("Выдано ГБ")}</span>
                <strong>{stats?.gb_issued ?? 0}</strong>
              </div>
              <div className="referral-stat-card">
                <span className="referral-stat-label">{t("Выдано дней")}</span>
                <strong>{stats?.days_issued ?? 0}</strong>
              </div>
              <div className="referral-stat-card">
                <span className="referral-stat-label">{t("Средняя скидка")}</span>
                <strong>{formatStatDiscount(stats?.avg_discount_percent ?? null)}</strong>
              </div>
              <div className="referral-stat-card">
                <span className="referral-stat-label">{t("Конверсия в покупку")}</span>
                <strong>{formatStatConversion(stats?.conversion_percent ?? null)}</strong>
              </div>
              <div className="referral-stat-card">
                <span className="referral-stat-label">{t("Ручных подарков")}</span>
                <strong>{stats?.manual_gifts_count ?? 0}</strong>
              </div>
            </div>
          </section>

          <PanelTabs
            tabs={[
              { id: "settings", label: t("Настройки") },
              { id: "report", label: t("Отчёт") },
            ]}
            value={mainTab}
            onChange={setMainTab}
          />

          {mainTab === "report" ? (
            <section className="panel referral-report-panel">
              <div className="referral-report-toolbar">
                <h2 className="referral-section-title">{t("Отчёт по реферальной программе")}</h2>
              </div>
              {reportRows.length === 0 ? (
                <p className="sub referral-empty">{t("Пока нет приглашений и подарков.")}</p>
              ) : (
                <div className="referral-report-wrap">
                  <table className="referral-report-table">
                    <thead>
                      <tr>
                        <th>{t("Пригласивший")}</th>
                        <th>{t("Приглашённый")}</th>
                        <th>{t("Дата приглашения")}</th>
                        <th>{t("Купил")}</th>
                        <th>{t("Скидка")}</th>
                        <th>{t("Награда пригласившему")}</th>
                        <th>{t("Награда приглашённому")}</th>
                        <th>{t("Статус")}</th>
                        <th>{t("Дата начисления")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reportRows.map((r, i) => (
                        <tr key={`${r.invited_at}-${i}`}>
                          <td>{r.inviter_name}</td>
                          <td>{r.invitee_name}</td>
                          <td>{new Date(r.invited_at).toLocaleString(locale)}</td>
                          <td>{r.purchased ? t("да") : t("нет")}</td>
                          <td>{r.discount_percent}%</td>
                          <td>{r.inviter_reward}</td>
                          <td>{r.invitee_reward}</td>
                          <td>{r.status}</td>
                          <td>{r.rewarded_at ? new Date(r.rewarded_at).toLocaleString(locale) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}

          {mainTab === "settings" ? (
            <section className="panel">
              <div className="referral-program-layout">
                <div className="referral-program-form user-form-grid">
                  <div className="form-field form-field-span-2 shop-toggle-row">
                    <div>
                      <label>{t("Реферальная программа")}</label>
                      <p className="field-hint" style={{ marginTop: "0.25rem" }}>
                        {t("Если выключено — кнопка «Пригласи друга» скрыта из Telegram-бота.")}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={`toggle ${cfg.enabled ? "on" : ""}`}
                      aria-pressed={cfg.enabled}
                      onClick={() => setCfg({ ...cfg, enabled: !cfg.enabled })}
                    />
                  </div>

                  <div className="form-field">
                    <label>{t("Награда пригласившему: Дней")}</label>
                    <input
                      inputMode="numeric"
                      value={cfg.inviter_reward_days}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === "") {
                          setInviterRewardDaysEmpty(true);
                          setCfg({ ...cfg, inviter_reward_days: 0 });
                          return;
                        }
                        setInviterRewardDaysEmpty(false);
                        setCfg({ ...cfg, inviter_reward_days: Math.max(0, Math.floor(Number(v) || 0)) });
                      }}
                    />
                    <p className="field-hint">
                      {t("Столько дней добавится пригласившему сразу после оплаты друга. Сообщение уйдёт в Telegram.")}
                    </p>
                  </div>

                  <div className="form-field">
                    <label>{t("Скидка приглашенному, %")}</label>
                    <input
                      inputMode="numeric"
                      value={cfg.invited_discount_percent}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === "") {
                          setInvitedDiscountEmpty(true);
                          setCfg({ ...cfg, invited_discount_percent: 0 });
                          return;
                        }
                        setInvitedDiscountEmpty(false);
                        setCfg({
                          ...cfg,
                          invited_discount_percent: Math.min(100, Math.max(0, Math.floor(Number(v) || 0))),
                        });
                      }}
                    />
                    <p className="field-hint">{t("Скидка применяется к первой покупке приглашенного пользователя.")}</p>
                  </div>

                  <div className="form-field form-field-span-2">
                    <label>{t("Превью скидки")}</label>
                    {discounted.length === 0 ? (
                      <p className="sub referral-empty">{t("Нет тарифов для расчета превью скидки.")}</p>
                    ) : (
                      <div className="referral-discount-cards">
                        {discounted.map((p) => (
                          <div key={p.id} className="referral-discount-card">
                            <div className="referral-discount-card-title">{p.title}</div>
                            <div className="referral-discount-card-price">
                              <span className="referral-price-old">{p.oldPrice} ₽</span>
                              <span className="referral-price-arrow">→</span>
                              <span className="referral-price-new">{p.newPrice} ₽</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="form-field form-field-span-2">
                    <label>{t("Текст приглашения")}</label>
                    <textarea
                      className="comms-textarea"
                      value={cfg.invite_copy_text}
                      onChange={(e) => setCfg({ ...cfg, invite_copy_text: e.target.value })}
                      placeholder={t("Я пользуюсь {brand}, вот тебе скидка {discount} на первую покупку!", { brand: "{brand}", discount: "{discount}" })}
                    />
                    <p className="field-hint">{t("Этот текст пользователь сможет скопировать и отправить другу.")}</p>
                    <p className="field-hint">
                      {t("Доступные переменные:")} {"{ref_link}"}, {"{discount}"}, {"{brand}"}
                    </p>
                  </div>

                  <div className="form-field form-field-span-2 referral-telegram-preview">
                    <label>{t("Как это выглядит в Telegram")}</label>
                    <div className="referral-tg-mock">
                      <div className="referral-tg-mock-btn">{t("Пригласи друга")}</div>
                      <div className="referral-tg-mock-msg">{invitePreview}</div>
                      <div className="referral-tg-mock-link">{meta?.sample_ref_link ?? "https://t.me/your_bot?start=ref_12345"}</div>
                      <p className="field-hint referral-tg-share-label">{t("Пример сообщения для друга:")}</p>
                      <pre className="referral-tg-share">{sharePreview}</pre>
                    </div>
                  </div>

                  <div className="form-field form-field-span-2 referral-admin-gift-card">
                    <h2 className="referral-section-title">{t("Ручное начисление подарка")}</h2>
                    <p className="field-hint">
                      {t("Выберите пользователей и тип подарка. Начисление выполняется в фоне, каждому пользователю придет сообщение в Telegram.")}
                    </p>
                    <div className="referral-admin-gift-grid">
                      <div className="form-field referral-admin-gift-users">
                        <label>{t("Пользователи")}</label>
                        {giftUsers.length === 0 ? (
                          <p className="sub referral-empty">{t("Нет доступных пользователей.")}</p>
                        ) : (
                          <button
                            type="button"
                            className="ghost referral-gift-pick-btn"
                            onClick={() => setGiftPickerOpen(true)}
                          >
                            {giftUserIds.length > 0 ? t("Выбрано: {count}", { count: giftUserIds.length }) : t("Выбрать пользователей…")}
                          </button>
                        )}
                        {giftUserIds.length > 0 ? (
                          <div className="referral-gift-picked">
                            {giftUserIds.slice(0, 4).map((id) => {
                              const u = giftUsers.find((x) => x.id === id);
                              return (
                                <span key={id} className="referral-gift-picked-chip">
                                  {u ? subscriptionLabel(u) : `#${id}`}
                                </span>
                              );
                            })}
                            {giftUserIds.length > 4 ? (
                              <span className="referral-gift-picked-more">+{giftUserIds.length - 4}</span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      <div className="form-field">
                        <label>{t("Тип подарка")}</label>
                        <select value={giftKind} onChange={(e) => setGiftKind(e.target.value === "days" ? "days" : "gb")}>
                          <option value="gb">{t("Гигабайты (+ ГБ)")}</option>
                          <option value="days">{t("Дни подписки (+ дни)")}</option>
                        </select>
                      </div>
                      <div className="form-field">
                        <label>{t("Количество")}</label>
                        <input
                          inputMode="numeric"
                          value={giftAmount}
                          onChange={(e) => setGiftAmount(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                        />
                      </div>
                      <div className="form-field form-field-span-2">
                        <label>{t("Комментарий администратора (необязательно)")}</label>
                        <input
                          type="text"
                          value={giftComment}
                          onChange={(e) => setGiftComment(e.target.value)}
                          placeholder={t("Причина начисления")}
                        />
                      </div>
                      <div className="form-field referral-admin-gift-action">
                        <button
                          type="button"
                          className="primary"
                          disabled={giftBusy || giftUserIds.length === 0}
                          onClick={() => setGiftConfirmOpen(true)}
                        >
                          {giftBusy ? (
                            <>
                              <Spinner /> {t("Начисление…")}
                            </>
                          ) : (
                            t("Начислить подарок")
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <aside className="referral-program-feed" aria-label={t("Журнал приглашений и наград")}>
                  <section className="referral-gifts-report" aria-label={t("Отчёт ручных начислений")}>
                    <div className="referral-gifts-report__head">
                      <h2 className="referral-section-title">{t("Отчёт: ручные начисления")}</h2>
                      <span className="referral-gifts-report__count">{giftEvents.length}</span>
                    </div>
                    {giftEvents.length === 0 ? (
                      <p className="sub referral-empty">{t("Пока нет ручных подарков.")}</p>
                    ) : (
                      <ul className="referral-gifts-report__list">
                        {giftEvents.slice(0, 40).map((g, i) => (
                          <li key={`gift-rep-${g.created_at}-${i}`} className="referral-gifts-report__item">
                            <div className="referral-gifts-report__top">
                              <strong>{g.invitee_name ?? g.user_name}</strong>
                              <span>{g.reward_text}</span>
                            </div>
                            <div className="referral-gifts-report__meta">
                              {g.created_at
                                ? new Date(g.created_at).toLocaleString(locale, {
                                    dateStyle: "short",
                                    timeStyle: "short",
                                  })
                                : ""}
                              {" · "}
                              {g.telegram_sent === false ? t("TG не доставлен") : "TG ok"}
                              {g.admin_comment ? ` · ${g.admin_comment}` : ""}
                            </div>
                            {g.telegram_text ? (
                              <pre className="referral-gifts-report__msg">{g.telegram_text}</pre>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <label className="referral-feed-label">{t("Приглашения, награды и подарки")}</label>
                  <div className="referral-feed-toolbar">
                    <input
                      type="search"
                      className="referral-feed-search"
                      placeholder={t("Поиск по имени…")}
                      value={eventSearch}
                      onChange={(e) => setEventSearch(e.target.value)}
                    />
                    <select
                      className="referral-feed-filter"
                      value={eventFilter}
                      onChange={(e) => setEventFilter(e.target.value as EventFilter)}
                      aria-label={t("Фильтр по типу")}
                    >
                      <option value="all">{t("Все")}</option>
                      <option value="invitations">{t("Приглашения")}</option>
                      <option value="rewards">{t("Награды")}</option>
                      <option value="gifts">{t("Ручные подарки")}</option>
                      <option value="errors">{t("Ошибки")}</option>
                    </select>
                  </div>
                  <div className="referral-feed-dates">
                    <input type="date" value={eventFrom} onChange={(e) => setEventFrom(e.target.value)} aria-label={t("С")} />
                    <span>—</span>
                    <input type="date" value={eventTo} onChange={(e) => setEventTo(e.target.value)} aria-label={t("По")} />
                    <button type="button" className="ghost" disabled={feedLoading} onClick={() => void refreshEvents()}>
                      {feedLoading ? <Spinner /> : t("Обновить")}
                    </button>
                    <button type="button" className="ghost" onClick={exportEvents}>
                      {t("Экспорт CSV")}
                    </button>
                    <button type="button" className="ghost" onClick={exportEventsXlsx}>
                      {t("Экспорт XLSX")}
                    </button>
                  </div>
                  <div className="ref-ios-wheel" role="log">
                    <div className="ref-ios-wheel-mask" aria-hidden="true" />
                    <div className="ref-ios-wheel-scroll">
                      {feedLoading && events.length === 0 ? (
                        <p className="sub ref-ios-empty">
                          <Spinner /> {t("Загрузка…")}
                        </p>
                      ) : events.length === 0 ? (
                        <p className="sub ref-ios-empty">{t("Пока нет приглашений и подарков.")}</p>
                      ) : (
                        events.map((e, idx) => (
                          <article key={`${e.created_at}-${e.kind}-${idx}`} className="referral-event-card">
                            <div className="referral-event-row">
                              <span className="referral-event-k">{t("Тип")}</span>
                              <span>{eventKindRu(e.kind)}</span>
                            </div>
                            {e.inviter_name || e.granted_by ? (
                              <div className="referral-event-row">
                                <span className="referral-event-k">
                                  {e.kind === "admin_gift" ? t("Кто начислил") : t("Кто пригласил")}
                                </span>
                                <span>{e.granted_by ?? e.inviter_name}</span>
                              </div>
                            ) : null}
                            {e.invitee_name || e.user_name ? (
                              <div className="referral-event-row">
                                <span className="referral-event-k">
                                  {e.kind === "admin_gift" ? t("Кому") : t("Кого пригласил")}
                                </span>
                                <span>{e.invitee_name ?? e.user_name}</span>
                              </div>
                            ) : null}
                            {e.reward_text ? (
                              <div className="referral-event-row">
                                <span className="referral-event-k">{t("Награда")}</span>
                                <span>{e.reward_text}</span>
                              </div>
                            ) : null}
                            <div className="referral-event-row">
                              <span className="referral-event-k">{t("Дата")}</span>
                              <span>
                                {e.created_at
                                  ? new Date(e.created_at).toLocaleString(locale, {
                                      dateStyle: "short",
                                      timeStyle: "short",
                                    })
                                  : ""}
                              </span>
                            </div>
                            {e.status ? (
                              <div className="referral-event-row">
                                <span className="referral-event-k">{t("Статус")}</span>
                                <span className={e.legacy || e.status_note ? "referral-event-muted" : ""}>
                                  {e.status}
                                  {e.status_note ? ` (${e.status_note})` : ""}
                                </span>
                              </div>
                            ) : null}
                            {e.admin_comment ? (
                              <div className="referral-event-row">
                                <span className="referral-event-k">{t("Комментарий")}</span>
                                <span>{e.admin_comment}</span>
                              </div>
                            ) : null}
                            {e.telegram_text ? (
                              <div className="referral-event-row referral-event-row--msg">
                                <span className="referral-event-k">{t("Сообщение")}</span>
                                <pre className="referral-event-msg">{e.telegram_text}</pre>
                              </div>
                            ) : null}
                            {e.telegram_sent === false ? (
                              <div className="referral-event-row">
                                <span className="referral-event-k">Telegram</span>
                                <span className="referral-event-err">{t("не доставлено")}</span>
                              </div>
                            ) : null}
                            {e.kind === "invitation" &&
                            e.status === "ожидает покупки" &&
                            e.invitee_tg_user_id != null &&
                            e.invitee_tg_user_id > 0 ? (
                              <div className="referral-event-actions">
                                <button
                                  type="button"
                                  className="primary referral-event-action-btn"
                                  disabled={inviteActionBusy != null}
                                  onClick={() => void onConfirmInvite(e.invitee_tg_user_id!)}
                                >
                                  {inviteActionBusy === e.invitee_tg_user_id ? (
                                    <>
                                      <Spinner />{" "}
                                    </>
                                  ) : null}
                                  {t("Подтвердить")}
                                </button>
                                <button
                                  type="button"
                                  className="ghost referral-event-action-btn"
                                  disabled={inviteActionBusy != null}
                                  onClick={() =>
                                    void onRejectInvite(
                                      e.invitee_tg_user_id!,
                                      e.invitee_name ?? `Telegram ${e.invitee_tg_user_id}`,
                                    )
                                  }
                                >
                                  {t("Отклонить")}
                                </button>
                              </div>
                            ) : null}
                          </article>
                        ))
                      )}
                    </div>
                  </div>
                </aside>
              </div>
            </section>
          ) : null}
        </>
      )}

      {giftConfirmOpen ? (
        <AdminModalBackdrop
          className="referral-gift-confirm-backdrop"
          onClose={giftBusy ? undefined : () => setGiftConfirmOpen(false)}
        >
          <div
            className="modal referral-gift-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="gift-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2 id="gift-confirm-title">{t("Подтверждение подарка")}</h2>
            </div>
            <div className="modal-body referral-gift-confirm-body">
              <p className="referral-gift-confirm-lead">
                {t("Начислить подарок")} <b>{giftUserIds.length}</b>{" "}
                {giftUserIds.length === 1 ? t("пользователю") : t("пользователям")}
              </p>
              <dl className="referral-gift-confirm-meta">
                <div>
                  <dt>{t("Тип")}</dt>
                  <dd>{giftKindLabel}</dd>
                </div>
                <div>
                  <dt>{t("Количество")}</dt>
                  <dd>
                    {giftAmount} {giftKind === "gb" ? t("ГБ") : t("дн.")}
                  </dd>
                </div>
                {giftComment.trim() ? (
                  <div>
                    <dt>{t("Комментарий")}</dt>
                    <dd>{giftComment.trim()}</dd>
                  </div>
                ) : null}
              </dl>
              {giftPreviewNames.length > 0 ? (
                <p className="referral-gift-confirm-recipients">
                  {giftPreviewNames.slice(0, 6).join(", ")}
                  {giftPreviewNames.length > 6 ? ` ${t("и ещё {count}", { count: giftPreviewNames.length - 6 })}` : ""}
                </p>
              ) : null}
              <div className="referral-gift-confirm-preview">
                <span className="referral-gift-confirm-preview-label">{t("Предпросмотр сообщения в Telegram")}</span>
                <div className="referral-tg-mock-msg referral-gift-confirm-bubble">{giftMessagePreview}</div>
                {giftUserIds.length > 1 ? (
                  <p className="field-hint">{t("В каждом чате подставится имя конкретной подписки.")}</p>
                ) : null}
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="ghost" disabled={giftBusy} onClick={() => setGiftConfirmOpen(false)}>
                {t("Отмена")}
              </button>
              <button type="button" className="primary" disabled={giftBusy} onClick={() => void onGrantGiftConfirmed()}>
                {giftBusy ? (
                  <>
                    <Spinner /> {t("Начисление…")}
                  </>
                ) : (
                  t("Продолжить")
                )}
              </button>
            </div>
          </div>
        </AdminModalBackdrop>
      ) : null}

      <DualListPicker
        open={giftPickerOpen}
        title={t("Пользователи для подарка")}
        leftLabel={t("Доступные")}
        rightLabel={t("Выбранные")}
        items={giftUserPickerItems}
        selectedIds={giftUserIds}
        requireSelection
        onClose={() => setGiftPickerOpen(false)}
        onSave={(ids) => {
          setGiftUserIds(ids);
          setGiftPickerOpen(false);
        }}
      />
    </>
  );
}
