import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useNavigate } from "react-router-dom";
import VaultCopyBtn from "./VaultCopyBtn";
import { formatVaultDt } from "../../lib/vaultUtils";
import {
  listWhitelistPurchases,
  resetAllWhitelistPurchases,
  type WhitelistPurchaseRowDto,
} from "../../api";

type Props = {
  purchases: WhitelistPurchaseRowDto[];
  setPurchases: Dispatch<SetStateAction<WhitelistPurchaseRowDto[]>>;
  busy: boolean;
  confirmDangerous: (msg: string) => boolean;
  runBusy: (fn: () => Promise<void>) => Promise<void>;
  showToast: (type: "ok" | "err", text: string) => void;
};

export default function WhitelistHistoryTab({
  purchases,
  setPurchases,
  busy,
  confirmDangerous,
  runBusy,
  showToast,
}: Props) {
  const navigate = useNavigate();
  const [historySearch, setHistorySearch] = useState("");

  const filteredPurchases = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return purchases;
    return purchases.filter((p) => {
      const u = (p.user_name || "").toLowerCase();
      const tg = (p.tg_id || "").toLowerCase();
      const st = (p.status || "").toLowerCase();
      return u.includes(q) || tg.includes(q) || st.includes(q);
    });
  }, [purchases, historySearch]);

  const historyTotals = useMemo(() => {
    const totalCount = purchases.length;
    const totalAmount = purchases.reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
    const activeCount = purchases.filter((p) => {
      if (!p.expires_at) return true;
      return Date.parse(p.expires_at) > Date.now();
    }).length;
    return { totalCount, totalAmount, activeCount };
  }, [purchases]);

  return (
    <div className="vault-history-dashboard">
      {/* Top metrics */}
      <div className="vault-history-stats">
        <div className="vault-history-stat-card">
          <span className="vault-history-stat-label">Всего покупок</span>
          <strong className="vault-history-stat-value">{historyTotals.totalCount}</strong>
        </div>
        <div className="vault-history-stat-card">
          <span className="vault-history-stat-label">Общая выручка</span>
          <strong className="vault-history-stat-value" style={{ color: "#22c55e" }}>
            {historyTotals.totalAmount} ₽
          </strong>
        </div>
        <div className="vault-history-stat-card">
          <span className="vault-history-stat-label">Активных клиентов</span>
          <strong className="vault-history-stat-value" style={{ color: "var(--accent)" }}>
            {historyTotals.activeCount}
          </strong>
        </div>
      </div>

      <div className="vault-card-section">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.75rem" }}>
          <div>
            <h2 className="vault-section-title" style={{ margin: 0 }}>
              Журнал заказов белых списков
            </h2>
            <p className="vault-hint" style={{ margin: "0.2rem 0 0" }}>
              Все транзакции покупки БС и статус доставки инструкций в Telegram.
            </p>
          </div>

          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
            <div className="vault-search-box" style={{ width: "16rem", minWidth: "12rem" }}>
              <span className="vault-search-icon">🔍</span>
              <input
                className="input"
                type="search"
                placeholder="Поиск по имени или TG ID…"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
              />
            </div>

            <button
              type="button"
              className="btn btn-sm danger"
              disabled={busy}
              onClick={() => {
                if (
                  !confirmDangerous(
                    "Сбросить все покупки белых списков? У пользователей отключится БС, и они снова смогут купить продукт.",
                  )
                ) {
                  return;
                }
                void runBusy(async () => {
                  const r = await resetAllWhitelistPurchases();
                  const hist = await listWhitelistPurchases();
                  setPurchases(hist.purchases);
                  showToast(
                    "ok",
                    `Сброшено: покупок ${r.reset_purchases}, пользователей ${r.reset_users}` +
                      (r.cleared_assignments ? `, назначений ${r.cleared_assignments}` : ""),
                  );
                });
              }}
            >
              Сбросить все покупки
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Пользователь</th>
                <th>Telegram ID</th>
                <th>Сумма</th>
                <th>Статус</th>
                <th>Дата покупки</th>
                <th>Срок действия</th>
                <th>Инструкция</th>
              </tr>
            </thead>
            <tbody>
              {filteredPurchases.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: "3rem 1rem", color: "var(--muted)" }}>
                    {historySearch ? "По вашему запросу ничего не найдено" : "История покупок белых списков пуста"}
                  </td>
                </tr>
              ) : (
                filteredPurchases.map((p) => {
                  const initial = (p.user_name || "U")[0]?.toUpperCase() ?? "U";
                  return (
                    <tr key={p.id}>
                      <td>
                        <div
                          className="vault-user-row-cell data-table__row--clickable"
                          title="Открыть карточку пользователя"
                          onClick={() => navigate(`/users/active?user=${p.user_id}`)}
                        >
                          <span className="vault-user-avatar">{initial}</span>
                          <div>
                            <strong style={{ display: "block" }}>{p.user_name}</strong>
                            <span className="vault-hint" style={{ margin: 0, fontSize: "0.75rem" }}>
                              #{p.user_id}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        {p.tg_id ? (
                          <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                            <code>{p.tg_id}</code>
                            <VaultCopyBtn
                              toastText="TG ID скопирован"
                              onCopy={async () => {
                                try {
                                  await navigator.clipboard.writeText(p.tg_id!);
                                  return true;
                                } catch {
                                  showToast("err", "Не удалось скопировать");
                                  return false;
                                }
                              }}
                            />
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        <span style={{ fontWeight: 700, color: "var(--text)" }}>
                          {p.amount} ₽
                        </span>
                      </td>
                      <td>
                        <span
                          className={`vault-badge ${
                            p.status === "paid"
                              ? "vault-badge--sale"
                              : p.status === "failed"
                                ? "vault-badge--off"
                                : "vault-badge--store"
                          }`}
                        >
                          {p.status === "paid"
                            ? "Оплачено"
                            : p.status === "pending"
                              ? "Ожидает"
                              : p.status === "refunded"
                                ? "Возврат"
                                : "Ошибка"}
                        </span>
                      </td>
                      <td>{formatVaultDt(p.activated_at || p.created_at)}</td>
                      <td>{p.expires_at ? formatVaultDt(p.expires_at) : "бессрочно"}</td>
                      <td>
                        {p.instruction_sent ? (
                          <span className="vault-badge vault-badge--sale">Отправлена ✓</span>
                        ) : (
                          <span className="vault-badge vault-badge--store">Не отправлена</span>
                        )}
                        {p.instruction_error && (
                          <span className="vault-badge vault-badge--off" title={p.instruction_error} style={{ marginLeft: "0.35rem" }}>
                            Ошибка
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
