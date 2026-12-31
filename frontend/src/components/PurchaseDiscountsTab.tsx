import { useCallback, useEffect, useMemo, useState } from "react";
import {
  clearPurchaseDiscountsForUser,
  deletePurchaseDiscount,
  listPurchaseDiscounts,
  type PurchaseDiscountSource,
  type PurchaseDiscountUserDto,
} from "../api";
import { adminT, useAdminI18n } from "../i18n/adminI18n";

const SOURCE_DETAILS: Record<PurchaseDiscountSource, { label: string; icon: string }> = {
  roulette: { label: "Колесо рулетки", icon: "🎰" },
  daily_gift: { label: "Ежедневный подарок", icon: "🎁" },
  admin: { label: "Админ-панель", icon: "⚙️" },
};

function formatDate(iso: string, lang: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  return new Date(ms).toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function discountSourceLabel(source: PurchaseDiscountSource, custom?: string): { text: string; icon: string } {
  const entry = SOURCE_DETAILS[source] ?? { label: source, icon: "🏷️" };
  const label = adminT(entry.label);
  const text = custom?.trim() ? `${label}: ${custom.trim()}` : label;
  return { text, icon: entry.icon };
}

export default function PurchaseDiscountsTab() {
  const { t, lang } = useAdminI18n();
  const [data, setData] = useState<{ users: PurchaseDiscountUserDto[]; total_discounts: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setMsg(null);
    try {
      const next = await listPurchaseDiscounts();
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

  const filtered = useMemo(() => {
    const users = data?.users ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) => {
      const id = String(u.tg_user_id);
      const name = String(u.user_name ?? "").toLowerCase();
      return id.includes(q) || name.includes(q);
    });
  }, [data, search]);

  const totalUsers = data?.users.length ?? 0;
  const totalDiscounts = data?.total_discounts ?? 0;
  const maxNextPercent = useMemo(() => {
    if (!data?.users.length) return 0;
    return Math.max(...data.users.map((u) => u.next_percent ?? 0));
  }, [data]);

  async function handleClearUser(tgUserId: number) {
    if (!window.confirm(t("Обнулить все накопленные скидки пользователя TG ID {id}?", { id: tgUserId }))) return;
    setBusyId(`user:${tgUserId}`);
    try {
      const res = await clearPurchaseDiscountsForUser(tgUserId);
      setMsg({ type: "ok", text: t("Успешно снято скидок: {count}", { count: res.removed }) });
      await refresh();
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteOne(id: string) {
    setBusyId(id);
    try {
      await deletePurchaseDiscount(id);
      setMsg({ type: "ok", text: t("Скидка удалена из очереди.") });
      await refresh();
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setBusyId(null);
    }
  }

  function toggleExpandAll() {
    if (!data?.users.length) return;
    const allOpen = data.users.every((u) => expanded[u.tg_user_id]);
    const next: Record<number, boolean> = {};
    for (const u of data.users) {
      next[u.tg_user_id] = !allOpen;
    }
    setExpanded(next);
  }

  return (
    <div className="purchase-discounts-v2">
      {msg ? (
        <div className={`flash ${msg.type === "ok" ? "ok" : "err"} promo-flash`}>
          <span>{msg.type === "ok" ? "✓" : "⚠️"} {msg.text}</span>
          <button type="button" className="promo-flash-close" onClick={() => setMsg(null)}>✕</button>
        </div>
      ) : null}

      {/* Top KPI Cards */}
      <div className="discount-kpi-grid">
        <div className="discount-kpi-card">
          <span className="discount-kpi-icon" aria-hidden>👥</span>
          <div className="discount-kpi-body">
            <span className="discount-kpi-value">{totalUsers}</span>
            <span className="discount-kpi-label">{t("Пользователей со скидками")}</span>
          </div>
        </div>

        <div className="discount-kpi-card">
          <span className="discount-kpi-icon" aria-hidden>🎟️</span>
          <div className="discount-kpi-body">
            <span className="discount-kpi-value discount-kpi-value--accent">{totalDiscounts}</span>
            <span className="discount-kpi-label">{t("Скидок ожидают применения")}</span>
          </div>
        </div>

        <div className="discount-kpi-card">
          <span className="discount-kpi-icon" aria-hidden>⚡</span>
          <div className="discount-kpi-body">
            <span className="discount-kpi-value">{maxNextPercent > 0 ? `−${maxNextPercent}%` : "—"}</span>
            <span className="discount-kpi-label">{t("Максимальная скидка в очереди")}</span>
          </div>
        </div>
      </div>

      {/* Explainer Banner */}
      <div className="discount-explainer-banner">
        <div className="discount-explainer-banner__icon">ℹ️</div>
        <div className="discount-explainer-banner__text">
          <strong>{t("Как устроена очередь персональных скидок")}</strong>
          <p>
            {t("Скидки, полученные пользователями за вращение рулетки или ежедневные подарки, не суммируются в один заказ. Они выстраиваются в очередь и автоматически списываются по одной при каждой следующей оплате подписки.")}
          </p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="discount-toolbar">
        <div className="discount-search-wrap">
          <span className="discount-search-icon" aria-hidden>🔍</span>
          <input
            className="discount-search-input"
            placeholder={t("Поиск по Telegram ID или имени клиента…")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" className="promo-search-clear" onClick={() => setSearch("")}>✕</button>
          )}
        </div>

        <div className="discount-toolbar-actions">
          {filtered.length > 0 && (
            <button type="button" className="ghost discount-expand-all-btn" onClick={toggleExpandAll}>
              {data?.users.every((u) => expanded[u.tg_user_id]) ? t("Свернуть все") : t("Раскрыть все")}
            </button>
          )}
          <button
            type="button"
            className="ghost discount-refresh-btn"
            onClick={() => void refresh()}
            disabled={loading}
          >
            {loading ? t("Загрузка…") : t("🔄 Обновить")}
          </button>
        </div>
      </div>

      {/* List / Empty State */}
      {!loading && filtered.length === 0 ? (
        <div className="discount-empty-state">
          <span className="discount-empty-icon" aria-hidden>🏷️</span>
          <h3>{t("Нет активных скидок в очереди")}</h3>
          <p>
            {search
              ? t("Ничего не найдено по запросу «{query}».", { query: search })
              : t("Когда клиенты будут выигрывать скидки в рулетке или ежедневных подарках, они появятся в этой очереди.")}
          </p>
        </div>
      ) : null}

      <div className="discount-users-feed">
        {filtered.map((user) => {
          const open = expanded[user.tg_user_id] ?? false;
          const busy = busyId === `user:${user.tg_user_id}`;
          const displayName = user.user_name || t("Клиент TG:{id}", { id: user.tg_user_id });

          return (
            <article
              key={user.tg_user_id}
              className={`discount-user-card ${open ? "discount-user-card--open" : ""}`}
            >
              <div className="discount-user-card__header">
                <button
                  type="button"
                  className="discount-user-card__main-toggle"
                  onClick={() => setExpanded((prev) => ({ ...prev, [user.tg_user_id]: !open }))}
                  aria-expanded={open}
                >
                  <span className="discount-user-avatar">
                    {displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="discount-user-meta">
                    <div className="discount-user-name-row">
                      <span className="discount-user-name">{displayName}</span>
                      <span className="discount-user-tgid mono">ID: {user.tg_user_id}</span>
                    </div>
                    <div className="discount-user-chips">
                      <span className="discount-queue-chip">
                        🎟️ {t("{count} в очереди", { count: user.queue_count })}
                      </span>
                      {user.next_percent != null && (
                        <span className="discount-next-chip">
                          ⚡ {t("Следующая: −{pct}%", { pct: user.next_percent })}
                        </span>
                      )}
                    </div>
                  </div>
                </button>

                <div className="discount-user-card__actions">
                  <button
                    type="button"
                    className="ghost danger discount-clear-user-btn"
                    disabled={busy || Boolean(busyId)}
                    onClick={() => void handleClearUser(user.tg_user_id)}
                    title={t("Обнулить все скидки этого пользователя")}
                  >
                    {t("Обнулить все")}
                  </button>
                  <button
                    type="button"
                    className="ghost discount-details-btn"
                    onClick={() => setExpanded((prev) => ({ ...prev, [user.tg_user_id]: !open }))}
                  >
                    {open ? t("Свернуть ▲") : t("Очередь ▼")}
                  </button>
                </div>
              </div>

              {open && (
                <div className="discount-queue-timeline-wrap">
                  <div className="discount-timeline-title">{t("Очередь списания скидок:")}</div>
                  <ol className="discount-timeline-list">
                    {user.discounts.map((d, idx) => {
                      const { text, icon } = discountSourceLabel(d.source, d.source_label);
                      const isNext = idx === 0;

                      return (
                        <li
                          key={d.id}
                          className={`discount-timeline-item ${isNext ? "discount-timeline-item--next" : ""}`}
                        >
                          <div className="discount-timeline-marker">
                            <span className="discount-timeline-num">{idx + 1}</span>
                          </div>

                          <div className="discount-timeline-content">
                            <div className="discount-timeline-val">
                              <span className="discount-val-badge">−{d.discount_percent}%</span>
                              {isNext && <span className="discount-next-badge">{t("Спишется следующей")}</span>}
                            </div>
                            <div className="discount-timeline-source">
                              <span aria-hidden>{icon}</span>
                              <span>{text}</span>
                            </div>
                            <div className="discount-timeline-date">{formatDate(d.created_at, lang)}</div>
                          </div>

                          <button
                            type="button"
                            className="ghost danger discount-remove-item-btn"
                            disabled={busyId === d.id}
                            onClick={() => void handleDeleteOne(d.id)}
                            title={t("Удалить конкретно эту скидку")}
                          >
                            ✕
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
