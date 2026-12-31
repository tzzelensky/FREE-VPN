import type { Dispatch, SetStateAction } from "react";
import { subscriptionLabel } from "../../subscriptionLabel";
import TablePaginationControl from "../TablePaginationControl";
import type { UserDto } from "../../api";

export type RouletteReportState = {
  total: number;
  rows: Array<{
    id: number | string;
    created_at: string;
    user_name: string;
    tg_username: string;
    prize_title: string;
    status: string;
    error_message?: string | null;
  }>;
};

export type RouletteAdminTicketsAndReportsTabsProps = {
  adminTab: "roulette" | "tickets" | "reports";
  ticketsMsg: { type: "ok" | "err"; text: string } | null;
  ticketsListSearch: string;
  setTicketsListSearch: (v: string) => void;
  filteredTicketRows: UserDto[];
  pagedTicketRows: UserDto[];
  ticketsEditUserId: number | null;
  setTicketsEditUserId: (id: number | null) => void;
  ticketsEditDraft: string;
  setTicketsEditDraft: (v: string) => void;
  ticketsSaving: boolean;
  saveEditedTickets: (userId: number) => Promise<void>;
  ticketsPage: number;
  setTicketsPage: Dispatch<SetStateAction<number>>;
  ticketsPageSize: number;
  setTicketsPageSize: Dispatch<SetStateAction<number>>;
  userOptions: UserDto[];
  selectedUserIds: number[];
  setSelectedUserIds: Dispatch<SetStateAction<number[]>>;
  grantTickets: number;
  setGrantTickets: (v: number) => void;
  granting: boolean;
  resettingTickets: boolean;
  onGrant: () => Promise<void>;
  onResetAllTickets: () => Promise<void>;
  rouletteReportUser: string;
  setRouletteReportUser: (v: string) => void;
  rouletteReportLoading: boolean;
  rouletteReport: RouletteReportState | null;
  rouletteReportPage: number;
  rouletteReportPageSize: number;
  setRouletteReportPageSize: (sz: number) => void;
  refreshRouletteReport: (page?: number, pageSizeOverride?: number) => Promise<void>;
};

export default function RouletteAdminTicketsAndReportsTabs({
  adminTab,
  ticketsMsg,
  ticketsListSearch,
  setTicketsListSearch,
  filteredTicketRows,
  pagedTicketRows,
  ticketsEditUserId,
  setTicketsEditUserId,
  ticketsEditDraft,
  setTicketsEditDraft,
  ticketsSaving,
  saveEditedTickets,
  ticketsPage,
  setTicketsPage,
  ticketsPageSize,
  setTicketsPageSize,
  userOptions,
  selectedUserIds,
  setSelectedUserIds,
  grantTickets,
  setGrantTickets,
  granting,
  resettingTickets,
  onGrant,
  onResetAllTickets,
  rouletteReportUser,
  setRouletteReportUser,
  rouletteReportLoading,
  rouletteReport,
  rouletteReportPage,
  rouletteReportPageSize,
  setRouletteReportPageSize,
  refreshRouletteReport,
}: RouletteAdminTicketsAndReportsTabsProps) {
  return (
    <>
      {adminTab === "tickets" ? (
        <div className="device-limit-settings-stack roulette-admin-stack">
          {ticketsMsg ? (
            <div className={`flash ${ticketsMsg.type === "ok" ? "ok" : "err"}`} role="status">
              {ticketsMsg.text}
            </div>
          ) : null}

          <section className="panel device-limit-setting-card" style={{ margin: 0 }}>
            <h2 className="device-limit-setting-card__title">Билеты по клиентам</h2>
            <p className="field-hint" style={{ marginTop: 0, marginBottom: "0.75rem" }}>
              Счётчики билетов и побед у каждой подписки с ограничением списка (1–50 строк)
            </p>

            <div className="form-field" style={{ marginBottom: "0.65rem" }}>
              <label htmlFor="roulette-tickets-search">Поиск клиента</label>
              <input
                id="roulette-tickets-search"
                className="device-limit-field-input"
                type="search"
                autoComplete="off"
                placeholder="Имя или Telegram ID…"
                value={ticketsListSearch}
                onChange={(e) => setTicketsListSearch(e.target.value)}
              />
            </div>

            <div className="report-table-card">
              <div className="report-table-scroll">
                <table className="data-table roulette-tickets-admin-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Имя</th>
                      <th>Telegram</th>
                      <th>Билетов</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTicketRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="roulette-tickets-admin-empty" style={{ textAlign: "center", padding: "1.5rem" }}>
                          {ticketsListSearch.trim() ? "Никого не найдено." : "Нет клиентов."}
                        </td>
                      </tr>
                    ) : null}
                    {pagedTicketRows.map((u) => {
                      const tickets = u.dropper_tickets ?? 0;
                      const editing = ticketsEditUserId === u.id;
                      return (
                        <tr key={u.id}>
                          <td className="mono">{u.id}</td>
                          <td><strong>{u.name}</strong></td>
                          <td className="mono">{u.tg_id || "—"}</td>
                          <td>
                            {editing ? (
                              <div className="roulette-tickets-edit-row">
                                <input
                                  className="roulette-tickets-edit-input"
                                  inputMode="numeric"
                                  autoFocus
                                  disabled={ticketsSaving}
                                  value={ticketsEditDraft}
                                  onChange={(e) => setTicketsEditDraft(e.target.value.replace(/[^\d]/g, ""))}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") void saveEditedTickets(u.id);
                                    if (e.key === "Escape") {
                                      setTicketsEditUserId(null);
                                      setTicketsEditDraft("");
                                    }
                                  }}
                                />
                                <button type="button" className="ghost" disabled={ticketsSaving} onClick={() => void saveEditedTickets(u.id)}>
                                  OK
                                </button>
                                <button
                                  type="button"
                                  className="ghost"
                                  disabled={ticketsSaving}
                                  onClick={() => {
                                    setTicketsEditUserId(null);
                                    setTicketsEditDraft("");
                                  }}
                                >
                                  Отмена
                                </button>
                              </div>
                            ) : (
                              <span className="mono"><strong>{tickets}</strong></span>
                            )}
                          </td>
                          <td>
                            {!editing ? (
                              <button
                                type="button"
                                className="ghost"
                                title="Изменить количество билетов"
                                aria-label="Редактировать билеты"
                                onClick={() => {
                                  setTicketsEditUserId(u.id);
                                  setTicketsEditDraft(String(tickets));
                                }}
                              >
                                Изменить
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <TablePaginationControl
                page={ticketsPage}
                pageSize={ticketsPageSize}
                total={filteredTicketRows.length}
                onPageChange={setTicketsPage}
                onPageSizeChange={setTicketsPageSize}
                pageSizeOptions={[10, 25, 50]}
                itemLabel="клиентов"
              />
            </div>
          </section>

          <section className="panel device-limit-setting-card" style={{ margin: 0 }}>
            <h2 className="device-limit-setting-card__title">Выдача билетов клиентам</h2>
            <p className="field-hint" style={{ marginTop: 0, marginBottom: "0.65rem" }}>
              Билеты начисляются отдельно на каждую отмеченную подписку.
            </p>
            <div className="form-field">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.35rem", flexWrap: "wrap", gap: "0.5rem" }}>
                <label style={{ margin: 0 }}>Клиенты ({selectedUserIds.length} выбр.)</label>
                <div style={{ display: "flex", gap: "0.35rem" }}>
                  <button
                    type="button"
                    className="ghost"
                    style={{ fontSize: "0.78rem", padding: "0.15rem 0.45rem" }}
                    onClick={() => setSelectedUserIds(userOptions.map((u) => u.id))}
                  >
                    Выбрать всех ({userOptions.length})
                  </button>
                  {selectedUserIds.length > 0 ? (
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: "0.78rem", padding: "0.15rem 0.45rem" }}
                      onClick={() => setSelectedUserIds([])}
                    >
                      Снять выбор
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="admin-mobile-scroll-y roulette-grant-users-wrap">
                <select
                  multiple
                  size={8}
                  className="roulette-grant-users-select"
                  value={selectedUserIds.map(String)}
                  onChange={(e) => {
                    const ids = Array.from(e.currentTarget.selectedOptions).map((o) => Number(o.value));
                    setSelectedUserIds(ids.filter((n) => Number.isFinite(n) && n > 0));
                  }}
                >
                  {userOptions.map((u) => (
                    <option key={u.id} value={u.id}>
                      {subscriptionLabel(u)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="form-field">
              <label htmlFor="grant-tickets-count">Количество начисляемых билетов</label>
              <input
                id="grant-tickets-count"
                className="device-limit-field-input"
                inputMode="numeric"
                value={grantTickets}
                onChange={(e) => setGrantTickets(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              />
            </div>
            <div className="users-hero-actions" style={{ marginTop: "0.75rem", flexWrap: "wrap", gap: "0.5rem" }}>
              <button
                type="button"
                className="primary"
                disabled={granting || resettingTickets || selectedUserIds.length === 0}
                onClick={() => void onGrant()}
              >
                {granting ? "Выдача…" : `Выдать по ${grantTickets} б. (${selectedUserIds.length} выбр.)`}
              </button>
              <button
                type="button"
                className="danger"
                disabled={granting || resettingTickets}
                onClick={() => void onResetAllTickets()}
              >
                {resettingTickets ? "Сброс…" : "Обнулить билеты всем"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {adminTab === "reports" ? (
        <section className="panel roulette-admin-panel">
          <div className="device-limit-setting-card" style={{ margin: 0 }}>
            <h2 className="device-limit-setting-card__title">Отчёт по прокрутам рулетки</h2>
            <p className="field-hint" style={{ marginTop: 0, marginBottom: "0.75rem" }}>
              История всех вращений рулетки с ограничением отображения от 1 до 50 строк
            </p>

            <div className="device-limit-fields-grid" style={{ marginTop: 0 }}>
              <div className="form-field">
                <label htmlFor="rr-user">Поиск пользователя</label>
                <input
                  id="rr-user"
                  className="device-limit-field-input"
                  type="search"
                  autoComplete="off"
                  placeholder="Имя, Telegram ID или @username"
                  value={rouletteReportUser}
                  onChange={(e) => setRouletteReportUser(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void refreshRouletteReport(1);
                  }}
                />
              </div>
            </div>

            <div className="users-hero-actions" style={{ margin: "0.75rem 0", flexWrap: "wrap", gap: "0.5rem" }}>
              <button
                type="button"
                className="ghost"
                disabled={rouletteReportLoading}
                onClick={() => void refreshRouletteReport(1)}
              >
                {rouletteReportLoading ? "Загрузка…" : "Применить фильтры"}
              </button>
            </div>

            {rouletteReportLoading && !rouletteReport ? (
              <p className="field-hint">Загрузка отчёта…</p>
            ) : rouletteReport && rouletteReport.total > 0 ? (
              <div className="report-table-card">
                <div className="report-table-scroll">
                  <table className="data-table roulette-tickets-admin-table">
                    <thead>
                      <tr>
                        <th>Дата и время</th>
                        <th>Пользователь</th>
                        <th>Telegram</th>
                        <th>Выигранный приз</th>
                        <th>Статус</th>
                        <th>Ошибка</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rouletteReport.rows.map((r) => (
                        <tr key={r.id}>
                          <td>{r.created_at.slice(0, 16).replace("T", " ")}</td>
                          <td><strong>{r.user_name}</strong></td>
                          <td className="mono">{r.tg_username}</td>
                          <td>{r.prize_title}</td>
                          <td>
                            <span className={`pill ${r.status === "won" ? "ok" : r.status === "error" ? "err" : "muted"}`}>
                              {r.status}
                            </span>
                          </td>
                          <td className="mono">{r.error_message ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <TablePaginationControl
                  page={rouletteReportPage}
                  pageSize={rouletteReportPageSize}
                  total={rouletteReport.total}
                  onPageChange={(p) => void refreshRouletteReport(p)}
                  onPageSizeChange={(sz) => {
                    setRouletteReportPageSize(sz);
                    void refreshRouletteReport(1, sz);
                  }}
                  pageSizeOptions={[10, 25, 50]}
                  itemLabel="прокрутов"
                  loading={rouletteReportLoading}
                />
              </div>
            ) : (
              <p className="field-hint" style={{ padding: "1rem 0" }}>Прокрутов пока нет.</p>
            )}
          </div>
        </section>
      ) : null}
    </>
  );
}
