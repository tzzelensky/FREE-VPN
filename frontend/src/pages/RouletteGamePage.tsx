import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import PanelTabs from "../components/PanelTabs";
import PageLoadingState from "../components/PageLoadingState";
import PageSectionHero from "../components/PageSectionHero";
import SettingsToggleRow from "../components/SettingsToggleRow";
import Spinner from "../components/Spinner";
import TablePaginationControl from "../components/TablePaginationControl";
import RouletteAdminTicketsAndReportsTabs from "../components/roulette/RouletteAdminTicketsAndReportsTabs";
import { slicePageRows } from "../lib/paginationHelper";
import {
  getPrizeColor,
  prizePreviewLine,
  type PrizeDisplayInput,
} from "../roulettePrizeDisplay";
import {
  grantDropperGameTickets,
  listUsers,
  loadGameSettings,
  loadRouletteReport,
  loadRouletteStats,
  loadRouletteTicketPurchases,
  normalizeRouletteChances,
  rouletteTicketPurchasesExportCsvUrl,
  resetAllDropperGameTickets,
  saveGameSettings,
  saveRoulettePrizes,
  setDropperUserTicketsPool,
  testRouletteSpin,
  type GameSettingsDto,
  type RoulettePrizeAdminDto,
  type RouletteStatsDto,
  type RouletteTicketPurchaseRowDto,
  type RouletteTicketShopConfigDto,
  type UserDto,
  type WebAppActiveGame,
} from "../api";
import { usePanelTabParam } from "../lib/panelTabRoute";

const ADMIN_TABS = ["roulette", "tickets", "reports"] as const;
type RouletteActiveGameUi = Extract<WebAppActiveGame, "none" | "roulette">;

export default function RouletteGamePage({
  embedded = false,
  basePath = "/roulette-game",
}: {
  embedded?: boolean;
  basePath?: string;
} = {}) {
  const { tab: adminTab, setTab: setAdminTab } = usePanelTabParam(basePath, ADMIN_TABS);
  const [gameSettings, setGameSettings] = useState<GameSettingsDto | null>(null);
  const [roulettePrizes, setRoulettePrizes] = useState<RoulettePrizeAdminDto[]>([]);
  const [rouletteStats, setRouletteStats] = useState<RouletteStatsDto | null>(null);

  // Tab 3: Reports state (strictly 1..50 rows per page)
  const [rouletteReport, setRouletteReport] = useState<{ rows: import("../api").RouletteReportRowDto[]; total: number } | null>(null);
  const [rouletteReportUser, setRouletteReportUser] = useState("");
  const [rouletteReportPageSize, setRouletteReportPageSize] = useState(25);
  const [rouletteReportPage, setRouletteReportPage] = useState(1);
  const [rouletteReportLoading, setRouletteReportLoading] = useState(false);

  // Tab 1: Prizes & Settings
  const [prizeSaving, setPrizeSaving] = useState(false);
  const [testSpinResult, setTestSpinResult] = useState<string | null>(null);
  const [prizesActionMsg, setPrizesActionMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Tab 1: Ticket Purchases (The purchases report with 1..50 rows limit)
  const [ticketPurchases, setTicketPurchases] = useState<RouletteTicketPurchaseRowDto[]>([]);
  const [purchasesPage, setPurchasesPage] = useState(1);
  const [purchasesPageSize, setPurchasesPageSize] = useState(25);
  const [ticketShopSaving, setTicketShopSaving] = useState(false);
  const [ticketShopErrors, setTicketShopErrors] = useState<Partial<Record<keyof RouletteTicketShopConfigDto, string>>>({});
  const [purchaseFilterDateFrom, setPurchaseFilterDateFrom] = useState("");
  const [purchaseFilterDateTo, setPurchaseFilterDateTo] = useState("");
  const [purchaseFilterUser, setPurchaseFilterUser] = useState("");
  const [purchaseFilterPayment, setPurchaseFilterPayment] = useState("");
  const [purchaseFilterStatus, setPurchaseFilterStatus] = useState("");

  // Tab 2: Tickets management
  const [users, setUsers] = useState<UserDto[]>([]);
  const [selectedUserIds, setSelectedUserIds] = useState<number[]>([]);
  const [grantTickets, setGrantTickets] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [granting, setGranting] = useState(false);
  const [ticketsEditUserId, setTicketsEditUserId] = useState<number | null>(null);
  const [ticketsEditDraft, setTicketsEditDraft] = useState("");
  const [ticketsSaving, setTicketsSaving] = useState(false);
  const [resettingTickets, setResettingTickets] = useState(false);
  const [ticketsListSearch, setTicketsListSearch] = useState("");
  const [ticketsPage, setTicketsPage] = useState(1);
  const [ticketsPageSize, setTicketsPageSize] = useState(25);

  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [ticketsMsg, setTicketsMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setMsg(null);
    try {
      const [u, gs, rs, tp] = await Promise.all([
        listUsers(),
        loadGameSettings(),
        loadRouletteStats(),
        loadRouletteTicketPurchases({ limit: "500" }),
      ]);
      setUsers(u);
      const active: RouletteActiveGameUi = gs.active_game === "roulette" ? "roulette" : "none";
      setGameSettings({ ...gs, active_game: active });
      setRoulettePrizes(gs.prizes ?? []);
      setRouletteStats(rs);
      setTicketPurchases(tp.rows);
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const ticketShop = gameSettings?.ticket_shop;

  function patchTicketShop(patch: Partial<RouletteTicketShopConfigDto>) {
    setGameSettings((prev) =>
      prev
        ? {
            ...prev,
            ticket_shop: { ...(prev.ticket_shop ?? defaultTicketShop()), ...patch },
          }
        : prev,
    );
    setTicketShopErrors({});
  }

  function defaultTicketShop(): RouletteTicketShopConfigDto {
    return {
      enabled: false,
      price_days_per_ticket: 1,
      price_gb_per_ticket: 5,
      min_tickets: 1,
      max_tickets: 10,
      allow_days: true,
      allow_gb: true,
      notify_telegram_on_purchase: false,
    };
  }

  function validateTicketShopLocal(cfg: RouletteTicketShopConfigDto): Partial<Record<keyof RouletteTicketShopConfigDto, string>> {
    const errors: Partial<Record<keyof RouletteTicketShopConfigDto, string>> = {};
    if (cfg.enabled) {
      if (!cfg.allow_days && !cfg.allow_gb) {
        errors.enabled = "Включите хотя бы один способ оплаты (дни или ГБ).";
      }
      if (cfg.allow_days && cfg.price_days_per_ticket <= 0) {
        errors.price_days_per_ticket = "Цена в днях должна быть больше 0.";
      }
      if (cfg.allow_gb && cfg.price_gb_per_ticket <= 0) {
        errors.price_gb_per_ticket = "Цена в ГБ должна быть больше 0.";
      }
    }
    if (cfg.max_tickets < cfg.min_tickets) {
      errors.max_tickets = "Максимум не может быть меньше минимума.";
    }
    return errors;
  }

  async function onSaveTicketShop() {
    if (!ticketShop) return;
    const errors = validateTicketShopLocal(ticketShop);
    if (Object.keys(errors).length > 0) {
      setTicketShopErrors(errors);
      setMsg({ type: "err", text: "Исправьте ошибки в настройках покупки билетов." });
      return;
    }
    setTicketShopSaving(true);
    setMsg(null);
    try {
      const next = await saveGameSettings({ ticket_shop: ticketShop });
      const cleared: RouletteActiveGameUi = next.active_game === "roulette" ? "roulette" : "none";
      setGameSettings({ ...next, active_game: cleared });
      setTicketShopErrors({});
      setMsg({ type: "ok", text: "Настройки покупки билетов сохранены." });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setTicketShopSaving(false);
    }
  }

  const refreshRouletteReport = useCallback(
    async (page = 1, newPageSize?: number) => {
      const size = newPageSize ?? rouletteReportPageSize;
      setRouletteReportLoading(true);
      try {
        const offset = (page - 1) * size;
        const rr = await loadRouletteReport({
          limit: String(size),
          offset: String(offset),
          ...(rouletteReportUser.trim() ? { user_query: rouletteReportUser.trim() } : {}),
        });
        setRouletteReport(rr);
        setRouletteReportPage(page);
      } catch (e) {
        setMsg({ type: "err", text: String(e) });
      } finally {
        setRouletteReportLoading(false);
      }
    },
    [rouletteReportPageSize, rouletteReportUser],
  );

  useEffect(() => {
    if (adminTab === "reports") void refreshRouletteReport(1);
  }, [adminTab]);

  async function refreshTicketPurchases() {
    const params: Record<string, string> = { limit: "1000" };
    if (purchaseFilterDateFrom) params.date_from = purchaseFilterDateFrom;
    if (purchaseFilterDateTo) params.date_to = purchaseFilterDateTo;
    if (purchaseFilterUser.trim()) params.user_id = purchaseFilterUser.trim();
    if (purchaseFilterPayment) params.payment_type = purchaseFilterPayment;
    if (purchaseFilterStatus) params.status = purchaseFilterStatus;
    const tp = await loadRouletteTicketPurchases(params);
    setTicketPurchases(tp.rows);
    setPurchasesPage(1);
  }

  // Purchases slice for 1..50 rows report
  const pagedTicketPurchases = useMemo(() => {
    return slicePageRows(ticketPurchases, purchasesPage, purchasesPageSize);
  }, [ticketPurchases, purchasesPage, purchasesPageSize]);

  /** Primary Save on roulette tab: game settings + ticket shop + prizes. */
  async function onSaveRouletteTab() {
    if (!gameSettings) return;
    if (ticketShop) {
      const errors = validateTicketShopLocal(ticketShop);
      if (Object.keys(errors).length > 0) {
        setTicketShopErrors(errors);
        setMsg({ type: "err", text: "Исправьте ошибки в настройках покупки билетов." });
        return;
      }
    }
    setSaving(true);
    setPrizeSaving(true);
    setMsg(null);
    try {
      const active: RouletteActiveGameUi = gameSettings.active_game === "roulette" ? "roulette" : "none";
      const next = await saveGameSettings({
        active_game: active,
        tickets_per_purchase: gameSettings.tickets_per_purchase,
        ...(ticketShop ? { ticket_shop: ticketShop } : {}),
      });
      const saved = await saveRoulettePrizes(roulettePrizes);
      const cleared: RouletteActiveGameUi = next.active_game === "roulette" ? "roulette" : "none";
      setGameSettings({ ...next, active_game: cleared, prizes: saved.prizes, chance_sum: saved.chance_sum });
      setRoulettePrizes(saved.prizes);
      setTicketShopErrors({});
      setMsg({ type: "ok", text: "Настройки рулетки и призы сохранены." });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setSaving(false);
      setPrizeSaving(false);
    }
  }

  async function onNormalizeChances() {
    setPrizesActionMsg(null);
    try {
      const saved = await normalizeRouletteChances();
      setRoulettePrizes(saved.prizes);
      setGameSettings((prev) => (prev ? { ...prev, prizes: saved.prizes, chance_sum: saved.chance_sum } : prev));
      setPrizesActionMsg({ type: "ok", text: "Шансы успешно нормализованы до 100%." });
    } catch (e) {
      setPrizesActionMsg({ type: "err", text: String(e) });
    }
  }

  async function onTestSpin() {
    setTestSpinResult(null);
    setPrizesActionMsg(null);
    try {
      const r = await testRouletteSpin();
      setTestSpinResult(r.prize?.title ?? "—");
    } catch (e) {
      setTestSpinResult(String(e));
    }
  }

  async function onGrant() {
    const ids = [...new Set(selectedUserIds.filter((n) => n > 0))];
    const t = Math.max(0, Math.floor(grantTickets));
    if (!ids.length) {
      setTicketsMsg({ type: "err", text: "Выберите хотя бы одного пользователя." });
      return;
    }
    if (t <= 0) {
      setTicketsMsg({ type: "err", text: "Укажите количество билетов больше нуля." });
      return;
    }
    setGranting(true);
    setTicketsMsg(null);
    try {
      const gr = await grantDropperGameTickets({ user_ids: ids, tickets: t });
      const u = await listUsers();
      setUsers(u);
      setTicketsMsg({
        type: "ok",
        text: `Начислено по ${gr.tickets_each} билет(ов) на ${gr.unique_pools} подписок.`,
      });
    } catch (e) {
      setTicketsMsg({ type: "err", text: String(e) });
    } finally {
      setGranting(false);
    }
  }

  const userOptions = useMemo(() => [...users].sort((a, b) => a.id - b.id), [users]);

  const filteredTicketRows = useMemo(() => {
    const q = ticketsListSearch.trim().toLowerCase();
    if (!q) return userOptions;
    return userOptions.filter(
      (u) =>
        (u.name || "").toLowerCase().includes(q) ||
        (u.tg_id || "").toLowerCase().includes(q),
    );
  }, [userOptions, ticketsListSearch]);

  const pagedTicketRows = useMemo(() => {
    return slicePageRows(filteredTicketRows, ticketsPage, ticketsPageSize);
  }, [filteredTicketRows, ticketsPage, ticketsPageSize]);

  useEffect(() => {
    setTicketsPage(1);
  }, [ticketsListSearch, ticketsPageSize]);

  async function saveEditedTickets(userId: number) {
    const n = Math.max(0, Math.floor(Number(ticketsEditDraft) || 0));
    setTicketsSaving(true);
    setTicketsMsg(null);
    try {
      await setDropperUserTicketsPool({ user_id: userId, tickets: n });
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, dropper_tickets: n } : u)));
      const u = await listUsers();
      setUsers(u);
      setTicketsEditUserId(null);
      setTicketsEditDraft("");
      setTicketsMsg({ type: "ok", text: "Количество билетов сохранено." });
    } catch (e) {
      setTicketsMsg({ type: "err", text: String(e) });
    } finally {
      setTicketsSaving(false);
    }
  }

  async function onResetAllTickets() {
    if (!window.confirm("Обнулить билеты рулетки у всех клиентов? Это действие нельзя отменить.")) {
      return;
    }
    setResettingTickets(true);
    setTicketsMsg(null);
    try {
      await resetAllDropperGameTickets();
      const u = await listUsers();
      setUsers(u);
      setTicketsMsg({ type: "ok", text: "Билеты у всех пользователей обнулены." });
    } catch (e) {
      setTicketsMsg({ type: "err", text: String(e) });
    } finally {
      setResettingTickets(false);
    }
  }

  const chanceSum = useMemo(() => {
    return roulettePrizes
      .filter((p) => p.active && !p.archived)
      .reduce((s, p) => s + (Number(p.chance_percent) || 0), 0);
  }, [roulettePrizes]);
  const isChancePerfect = Math.abs(chanceSum - 100) < 0.05;

  const wrap = (node: ReactNode) => <>{node}</>;

  if (loading || !gameSettings) {
    return wrap(
      <section className="panel">
        <PageLoadingState />
      </section>,
    );
  }

  const activeGame: RouletteActiveGameUi = gameSettings.active_game === "roulette" ? "roulette" : "none";

  return wrap(
    <>
      {embedded ? null : (
      <PageSectionHero
        title="Рулетка"
        helpCards={[
          {
            kicker: "Mini App",
            title: "Вкладка «Игра»",
            text: "Включение рулетки в Telegram Mini App и режим анимации открытия.",
          },
          {
            kicker: "Награды",
            title: "Шансы и баланс",
            text: "Таблица призов с автоматической нормализацией до 100% и тестовый прокрут.",
          },
          {
            kicker: "Отчёты",
            title: "Журнал прокрутов",
            text: "Компактная история покупок билетов и вращений с ограничением до 50 строк.",
          },
        ]}
        actions={
          <>
            <button type="button" className="ghost" disabled={loading || saving} onClick={() => void refresh()}>
              Обновить
            </button>
            {adminTab === "roulette" ? (
              <button
                type="button"
                className="primary"
                disabled={saving || prizeSaving}
                onClick={() => void onSaveRouletteTab()}
              >
                {saving || prizeSaving ? (
                  <>
                    <Spinner /> Сохранение…
                  </>
                ) : (
                  "Сохранить настройки и призы"
                )}
              </button>
            ) : null}
          </>
        }
      >
        {msg ? <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`}>{msg.text}</div> : null}
      </PageSectionHero>
      )}

      {embedded && msg ? <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`}>{msg.text}</div> : null}

      <PanelTabs
        className="roulette-admin-tabs"
        tabs={[
          { id: "roulette", label: "Рулетка и призы" },
          { id: "tickets", label: "Билеты клиентов" },
          { id: "reports", label: "Отчёты по прокрутам" },
        ]}
        value={adminTab}
        onChange={setAdminTab}
        actions={
          embedded ? (
            <>
              <button type="button" className="ghost" disabled={loading || saving} onClick={() => void refresh()}>
                Обновить
              </button>
              {adminTab === "roulette" ? (
                <button
                  type="button"
                  className="primary"
                  disabled={saving || prizeSaving}
                  onClick={() => void onSaveRouletteTab()}
                >
                  {saving || prizeSaving ? (
                    <>
                      <Spinner /> Сохранение…
                    </>
                  ) : (
                    "Сохранить настройки и призы"
                  )}
                </button>
              ) : null}
            </>
          ) : undefined
        }
      />

      {/* TAB 1: ROULETTE & PRIZES & TICKET PURCHASES */}
      {adminTab === "roulette" ? (
        <section className="panel roulette-admin-panel">
          <div className="device-limit-settings-stack roulette-admin-stack">
            {/* TOP SETTINGS CARDS */}
            <div className="device-limit-setting-card">
              <h2 className="device-limit-setting-card__title">Статус в Mini App</h2>
              <div className="settings-toggle-list">
                <SettingsToggleRow
                  label="Рулетка в Telegram Mini App"
                  hint="Когда включено, клиенты видят отдельную вкладку «Игра» с рулеткой."
                  on={activeGame === "roulette"}
                  onToggle={() =>
                    setGameSettings({
                      ...gameSettings,
                      active_game: activeGame === "roulette" ? "none" : "roulette",
                    })
                  }
                />
              </div>
              <p className={`roulette-admin-status ${activeGame === "roulette" ? "is-on" : "is-off"}`}>
                {activeGame === "roulette"
                  ? "✓ Вкладка «Игра» активна в Mini App."
                  : "— Скрыта — пользователи не видят рулетку в приложении."}
              </p>
            </div>

            <div className="device-limit-setting-card">
              <h2 className="device-limit-setting-card__title">Билеты за покупку</h2>
              <div className="form-field" style={{ margin: 0 }}>
                <label htmlFor="roulette-tickets-per-purchase">Начислять билетов при оплате подписки</label>
                <input
                  id="roulette-tickets-per-purchase"
                  className="device-limit-field-input"
                  inputMode="numeric"
                  value={gameSettings.tickets_per_purchase}
                  onChange={(e) =>
                    setGameSettings({
                      ...gameSettings,
                      tickets_per_purchase: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                    })
                  }
                />
                <p className="field-hint">1 билет = 1 прокрут рулетки клиентом.</p>
              </div>
            </div>

            <div className="device-limit-setting-card">
              <h2 className="device-limit-setting-card__title">Режим анимации открытия</h2>
              <p className="field-hint" style={{ marginTop: 0 }}>
                Каким образом визуально прокручивается награда в WebApp:
              </p>
              <div className="roulette-ui-mode" style={{ marginTop: "0.65rem" }}>
                <div className="roulette-ui-mode__switch" role="radiogroup" aria-label="Отображение открытия кейса">
                  {(
                    [
                      {
                        id: "wheel" as const,
                        title: "Колесо",
                        desc: "Классическая круговая рулетка со стрелкой",
                      },
                      {
                        id: "case" as const,
                        title: "Кейс",
                        desc: "Горизонтальная лента выпадения призов",
                      },
                    ] as const
                  ).map((opt) => {
                    const active = (gameSettings.ui_mode ?? "wheel") === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`roulette-ui-mode__option ${active ? "is-active" : ""}`}
                        disabled={saving}
                        onClick={() => {
                          if (active) return;
                          setGameSettings({ ...gameSettings, ui_mode: opt.id });
                          void (async () => {
                            setSaving(true);
                            setMsg(null);
                            try {
                              const next = await saveGameSettings({ ui_mode: opt.id });
                              const cleared: RouletteActiveGameUi = next.active_game === "roulette" ? "roulette" : "none";
                              setGameSettings({ ...next, active_game: cleared });
                              setRoulettePrizes(next.prizes ?? []);
                              setMsg({
                                type: "ok",
                                text: opt.id === "case" ? "Отображение: кейс." : "Отображение: колесо.",
                              });
                            } catch (e) {
                              setMsg({ type: "err", text: String(e) });
                            } finally {
                              setSaving(false);
                            }
                          })();
                        }}
                      >
                        <span className="roulette-ui-mode__text">
                          <span className="roulette-ui-mode__name">{opt.title}</span>
                          <span className="roulette-ui-mode__desc">{opt.desc}</span>
                        </span>
                        <span className={`roulette-ui-mode__check ${active ? "is-on" : ""}`} aria-hidden />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* PRIZES TABLE & BALANCING */}
            <div className="device-limit-setting-card">
              <h2 className="device-limit-setting-card__title">Настройка призов и шансов</h2>

              {/* Visual Chance Balance Bar */}
              <div className="roulette-chance-bar-wrap">
                <div className="roulette-chance-bar-head">
                  <span>
                    Сумма шансов активных призов: <strong>{chanceSum.toFixed(1)}%</strong>
                  </span>
                  <span className={`pill ${isChancePerfect ? "ok" : "err"}`}>
                    {isChancePerfect ? "100% сбалансировано" : `Дисбаланс ${(100 - chanceSum).toFixed(1)}%`}
                  </span>
                </div>
                <div className="roulette-chance-bar">
                  <div
                    className={`roulette-chance-bar__fill ${isChancePerfect ? "is-perfect" : "is-imbalance"}`}
                    style={{ width: `${Math.min(100, Math.max(0, chanceSum))}%` }}
                  />
                </div>
              </div>

              {!isChancePerfect ? (
                <div className="flash err" style={{ marginBottom: "0.75rem", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span>Сумма шансов не равна 100%. Нажмите «Нормализовать шансы» для пропорционального пересчёта.</span>
                  <button type="button" className="ghost" onClick={() => void onNormalizeChances()}>
                    Нормализовать
                  </button>
                </div>
              ) : null}

              <div className="report-table-card">
                <div className="report-table-scroll" style={{ maxHeight: "420px" }}>
                  <table className="data-table roulette-tickets-admin-table">
                    <thead>
                      <tr>
                        <th>Приз</th>
                        <th>Preview</th>
                        <th>Тип</th>
                        <th>Знач.</th>
                        <th>Шанс %</th>
                        <th>Активен</th>
                        <th>Иконка</th>
                        <th>Цвет</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roulettePrizes.filter((p) => !p.archived).map((p) => {
                        const display: PrizeDisplayInput = {
                          type: p.type,
                          value: p.value,
                          title: p.title,
                          icon: p.icon,
                          color: p.color,
                          chance_percent: p.chance_percent,
                        };
                        return (
                          <tr key={p.id}>
                            <td>
                              <input
                                value={p.title}
                                onChange={(e) =>
                                  setRoulettePrizes((rows) => rows.map((x) => (x.id === p.id ? { ...x, title: e.target.value } : x)))
                                }
                              />
                            </td>
                            <td className="mono" title="Как в Mini App">
                              {prizePreviewLine(display)}
                            </td>
                            <td>
                              <span className="pill muted">{p.type}</span>
                            </td>
                            <td>
                              <input
                                style={{ width: "4rem" }}
                                inputMode="numeric"
                                value={p.value}
                                onChange={(e) =>
                                  setRoulettePrizes((rows) =>
                                    rows.map((x) => (x.id === p.id ? { ...x, value: Math.floor(Number(e.target.value) || 0) } : x)),
                                  )
                                }
                              />
                            </td>
                            <td>
                              <input
                                style={{ width: "4rem" }}
                                inputMode="decimal"
                                value={p.chance_percent}
                                onChange={(e) =>
                                  setRoulettePrizes((rows) =>
                                    rows.map((x) => (x.id === p.id ? { ...x, chance_percent: Number(e.target.value) || 0 } : x)),
                                  )
                                }
                              />
                            </td>
                            <td>
                              <button
                                type="button"
                                className={`toggle toggle-sm ${p.active ? "on" : ""}`}
                                aria-pressed={p.active}
                                onClick={() =>
                                  setRoulettePrizes((rows) => rows.map((x) => (x.id === p.id ? { ...x, active: !x.active } : x)))
                                }
                              />
                            </td>
                            <td>
                              <input
                                style={{ width: "3.2rem" }}
                                value={p.icon}
                                onChange={(e) =>
                                  setRoulettePrizes((rows) => rows.map((x) => (x.id === p.id ? { ...x, icon: e.target.value } : x)))
                                }
                                title="Пусто = иконка по умолчанию"
                              />
                            </td>
                            <td>
                              <input
                                type="color"
                                value={getPrizeColor(display)}
                                onChange={(e) =>
                                  setRoulettePrizes((rows) => rows.map((x) => (x.id === p.id ? { ...x, color: e.target.value } : x)))
                                }
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="users-hero-actions" style={{ marginTop: "0.85rem", flexWrap: "wrap", gap: "0.5rem" }}>
                <button type="button" className="ghost" onClick={() => void onNormalizeChances()}>
                  Нормализовать шансы
                </button>
                <button type="button" className="ghost" onClick={() => void onTestSpin()}>
                  Тестовый прокрут
                </button>
                {testSpinResult ? <span className="field-hint">Результат теста: <strong>{testSpinResult}</strong></span> : null}
              </div>

              {prizesActionMsg ? (
                <div className={`flash ${prizesActionMsg.type === "ok" ? "ok" : "err"}`} style={{ marginTop: "0.65rem" }}>
                  {prizesActionMsg.text}
                </div>
              ) : null}

              {/* ROULETTE KPI STATS */}
              {rouletteStats ? (
                <div className="roulette-stats-grid">
                  <div className="roulette-stats-item">
                    <span className="roulette-stats-item__label">Всего прокрутов</span>
                    <span className="roulette-stats-item__value">{rouletteStats.total_spins}</span>
                  </div>
                  <div className="roulette-stats-item">
                    <span className="roulette-stats-item__label">Прокрутов сегодня</span>
                    <span className="roulette-stats-item__value">{rouletteStats.spins_today}</span>
                  </div>
                  <div className="roulette-stats-item">
                    <span className="roulette-stats-item__label">Выдано дней</span>
                    <span className="roulette-stats-item__value">{rouletteStats.subscription_days_given}</span>
                  </div>
                  <div className="roulette-stats-item">
                    <span className="roulette-stats-item__label">Выдано ГБ</span>
                    <span className="roulette-stats-item__value">{rouletteStats.traffic_gb_given}</span>
                  </div>
                  <div className="roulette-stats-item">
                    <span className="roulette-stats-item__label">Улучшений тарифа</span>
                    <span className="roulette-stats-item__value">{rouletteStats.tariff_upgrades}</span>
                  </div>
                  <div className="roulette-stats-item">
                    <span className="roulette-stats-item__label">Частый приз</span>
                    <span className="roulette-stats-item__value" style={{ fontSize: "1.05rem" }}>{rouletteStats.top_prize || "—"}</span>
                  </div>
                </div>
              ) : null}
            </div>

            {/* TICKET SHOP SETTINGS */}
            <div className="device-limit-setting-card">
              <h2 className="device-limit-setting-card__title">Магазин билетов</h2>
              <p className="field-hint" style={{ marginTop: 0 }}>
                Покупка билетов рулетки за дни подписки или ГБ трафика.
              </p>
              {ticketShop ? (
                <div className="device-limit-fields-grid" style={{ marginTop: "0.75rem" }}>
                  <div className="form-field">
                    <label>Покупка за дни / ГБ</label>
                    <button
                      type="button"
                      className={`toggle ${ticketShop.enabled ? "on" : ""}`}
                      aria-pressed={ticketShop.enabled}
                      onClick={() => patchTicketShop({ enabled: !ticketShop.enabled })}
                    />
                    {ticketShopErrors.enabled ? <span className="field-hint promo-field-error">{ticketShopErrors.enabled}</span> : null}
                  </div>
                  <div className="form-field">
                    <label htmlFor="rts-price-days">Цена 1 билета (в днях)</label>
                    <input
                      id="rts-price-days"
                      className="device-limit-field-input"
                      type="number"
                      min={1}
                      value={ticketShop.price_days_per_ticket}
                      onChange={(e) => patchTicketShop({ price_days_per_ticket: Math.floor(Number(e.target.value) || 0) })}
                    />
                    {ticketShopErrors.price_days_per_ticket ? (
                      <span className="field-hint promo-field-error">{ticketShopErrors.price_days_per_ticket}</span>
                    ) : null}
                  </div>
                  <div className="form-field">
                    <label htmlFor="rts-price-gb">Цена 1 билета (в ГБ)</label>
                    <input
                      id="rts-price-gb"
                      className="device-limit-field-input"
                      type="number"
                      min={1}
                      value={ticketShop.price_gb_per_ticket}
                      onChange={(e) => patchTicketShop({ price_gb_per_ticket: Math.floor(Number(e.target.value) || 0) })}
                    />
                    {ticketShopErrors.price_gb_per_ticket ? (
                      <span className="field-hint promo-field-error">{ticketShopErrors.price_gb_per_ticket}</span>
                    ) : null}
                  </div>
                  <div className="form-field">
                    <label htmlFor="rts-min">Минимум билетов</label>
                    <input
                      id="rts-min"
                      className="device-limit-field-input"
                      type="number"
                      min={1}
                      value={ticketShop.min_tickets}
                      onChange={(e) => patchTicketShop({ min_tickets: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="rts-max">Максимум за покупку</label>
                    <input
                      id="rts-max"
                      className="device-limit-field-input"
                      type="number"
                      min={1}
                      value={ticketShop.max_tickets}
                      onChange={(e) => patchTicketShop({ max_tickets: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
                    />
                    {ticketShopErrors.max_tickets ? <span className="field-hint promo-field-error">{ticketShopErrors.max_tickets}</span> : null}
                  </div>
                  <div className="form-field">
                    <label>Оплата днями</label>
                    <button
                      type="button"
                      className={`toggle ${ticketShop.allow_days ? "on" : ""}`}
                      aria-pressed={ticketShop.allow_days}
                      onClick={() => patchTicketShop({ allow_days: !ticketShop.allow_days })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Оплата ГБ</label>
                    <button
                      type="button"
                      className={`toggle ${ticketShop.allow_gb ? "on" : ""}`}
                      aria-pressed={ticketShop.allow_gb}
                      onClick={() => patchTicketShop({ allow_gb: !ticketShop.allow_gb })}
                    />
                  </div>
                  <div className="form-field">
                    <label>Уведомление в Telegram</label>
                    <button
                      type="button"
                      className={`toggle ${ticketShop.notify_telegram_on_purchase ? "on" : ""}`}
                      aria-pressed={ticketShop.notify_telegram_on_purchase}
                      onClick={() => patchTicketShop({ notify_telegram_on_purchase: !ticketShop.notify_telegram_on_purchase })}
                    />
                  </div>
                </div>
              ) : null}
              <div className="users-hero-actions" style={{ marginTop: "0.85rem" }}>
                <button type="button" className="ghost" disabled={ticketShopSaving} onClick={() => void onSaveTicketShop()}>
                  {ticketShopSaving ? <Spinner /> : null}
                  Сохранить только магазин
                </button>
              </div>
            </div>

            {/* PURCHASES REPORT (LIMITED TO 1-50 ROWS) */}
            <div className="device-limit-setting-card">
              <h2 className="device-limit-setting-card__title">Журнал покупок билетов</h2>
              <p className="field-hint" style={{ marginTop: 0 }}>
                История покупок билетов в Mini App с пагинацией (1–50 строк) и экспортом в CSV
              </p>

              <div className="device-limit-fields-grid" style={{ marginTop: "0.75rem" }}>
                <div className="form-field">
                  <label htmlFor="tp-from">Дата с</label>
                  <input
                    id="tp-from"
                    className="device-limit-field-input"
                    type="date"
                    value={purchaseFilterDateFrom}
                    onChange={(e) => setPurchaseFilterDateFrom(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="tp-to">Дата по</label>
                  <input
                    id="tp-to"
                    className="device-limit-field-input"
                    type="date"
                    value={purchaseFilterDateTo}
                    onChange={(e) => setPurchaseFilterDateTo(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="tp-user">Telegram ID</label>
                  <input
                    id="tp-user"
                    className="device-limit-field-input"
                    value={purchaseFilterUser}
                    onChange={(e) => setPurchaseFilterUser(e.target.value)}
                    placeholder="123456789"
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="tp-payment">Способ оплаты</label>
                  <select
                    id="tp-payment"
                    className="device-limit-field-input"
                    value={purchaseFilterPayment}
                    onChange={(e) => setPurchaseFilterPayment(e.target.value)}
                  >
                    <option value="">Все способы</option>
                    <option value="subscription_days">Дни подписки</option>
                    <option value="traffic_gb">ГБ трафика</option>
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="tp-status">Статус</label>
                  <select
                    id="tp-status"
                    className="device-limit-field-input"
                    value={purchaseFilterStatus}
                    onChange={(e) => setPurchaseFilterStatus(e.target.value)}
                  >
                    <option value="">Все статусы</option>
                    <option value="success">Успех</option>
                    <option value="failed">Ошибка</option>
                  </select>
                </div>
              </div>

              <div className="users-hero-actions" style={{ margin: "0.75rem 0", flexWrap: "wrap", gap: "0.5rem" }}>
                <button type="button" className="ghost" onClick={() => void refreshTicketPurchases()}>
                  Применить фильтры
                </button>
                <a
                  className="ghost"
                  href={rouletteTicketPurchasesExportCsvUrl({
                    ...(purchaseFilterDateFrom ? { date_from: purchaseFilterDateFrom } : {}),
                    ...(purchaseFilterDateTo ? { date_to: purchaseFilterDateTo } : {}),
                    ...(purchaseFilterUser.trim() ? { user_id: purchaseFilterUser.trim() } : {}),
                    ...(purchaseFilterPayment ? { payment_type: purchaseFilterPayment } : {}),
                    ...(purchaseFilterStatus ? { status: purchaseFilterStatus } : {}),
                  })}
                  download
                >
                  Экспорт CSV
                </a>
              </div>

              <div className="report-table-card">
                <div className="report-table-scroll">
                  <table className="data-table roulette-tickets-admin-table">
                    <thead>
                      <tr>
                        <th>Клиент</th>
                        <th>Telegram ID</th>
                        <th>Дата и время</th>
                        <th>Билетов</th>
                        <th>Оплата</th>
                        <th>Списано</th>
                        <th>Статус</th>
                        <th>Ошибка</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ticketPurchases.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="field-hint" style={{ textAlign: "center", padding: "1.5rem" }}>
                            Покупок пока нет.
                          </td>
                        </tr>
                      ) : (
                        pagedTicketPurchases.map((r) => (
                          <tr key={r.id}>
                            <td>{r.user_name}</td>
                            <td className="mono">{r.tg_username}</td>
                            <td>{new Date(r.created_at).toLocaleString("ru-RU")}</td>
                            <td>
                              <strong>+{r.tickets_amount}</strong>
                            </td>
                            <td>
                              <span className={`pill ${r.payment_type === "subscription_days" ? "ok" : "accent"}`}>
                                {r.payment_type === "subscription_days" ? "Дни" : "ГБ"}
                              </span>
                            </td>
                            <td>{r.spent_amount}</td>
                            <td>
                              <span className={`pill ${r.status === "success" ? "ok" : "err"}`}>
                                {r.status === "success" ? "Успех" : "Ошибка"}
                              </span>
                            </td>
                            <td className="mono">{r.error_message ?? "—"}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {ticketPurchases.length > 0 ? (
                  <TablePaginationControl
                    page={purchasesPage}
                    pageSize={purchasesPageSize}
                    total={ticketPurchases.length}
                    onPageChange={setPurchasesPage}
                    onPageSizeChange={setPurchasesPageSize}
                    pageSizeOptions={[10, 25, 50]}
                    itemLabel="покупок"
                  />
                ) : null}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <RouletteAdminTicketsAndReportsTabs
        adminTab={adminTab}
        ticketsMsg={ticketsMsg}
        ticketsListSearch={ticketsListSearch}
        setTicketsListSearch={setTicketsListSearch}
        filteredTicketRows={filteredTicketRows}
        pagedTicketRows={pagedTicketRows}
        ticketsEditUserId={ticketsEditUserId}
        setTicketsEditUserId={setTicketsEditUserId}
        ticketsEditDraft={ticketsEditDraft}
        setTicketsEditDraft={setTicketsEditDraft}
        ticketsSaving={ticketsSaving}
        saveEditedTickets={saveEditedTickets}
        ticketsPage={ticketsPage}
        setTicketsPage={setTicketsPage}
        ticketsPageSize={ticketsPageSize}
        setTicketsPageSize={setTicketsPageSize}
        userOptions={userOptions}
        selectedUserIds={selectedUserIds}
        setSelectedUserIds={setSelectedUserIds}
        grantTickets={grantTickets}
        setGrantTickets={setGrantTickets}
        granting={granting}
        resettingTickets={resettingTickets}
        onGrant={onGrant}
        onResetAllTickets={onResetAllTickets}
        rouletteReportUser={rouletteReportUser}
        setRouletteReportUser={setRouletteReportUser}
        rouletteReportLoading={rouletteReportLoading}
        rouletteReport={rouletteReport}
        rouletteReportPage={rouletteReportPage}
        rouletteReportPageSize={rouletteReportPageSize}
        setRouletteReportPageSize={setRouletteReportPageSize}
        refreshRouletteReport={refreshRouletteReport}
      />
    </>,
  );
}
