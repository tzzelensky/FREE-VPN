import { useEffect, useMemo, useState } from "react";
import { useModalEscape } from "../hooks/useModalEscape";
import { subscriptionLabel } from "../subscriptionLabel";
import AdminModalBackdrop from "./AdminModalBackdrop";
import { useAdminI18n } from "../i18n/adminI18n";

export type ClientPickerUser = {
  id: number;
  name: string;
  tg_id?: string;
  allow_broadcasts?: boolean;
  bot_blocked?: boolean;
};

type Props = {
  open: boolean;
  users: ClientPickerUser[];
  selectedIds: number[];
  onClose: () => void;
  onConfirm: (ids: number[]) => void;
  formatLabel?: (user: ClientPickerUser) => string;
  deduplicateByTgId?: boolean;
};

export default function ClientPickerModal({
  open,
  users,
  selectedIds,
  onClose,
  onConfirm,
  formatLabel,
  deduplicateByTgId = false,
}: Props) {
  const { t } = useAdminI18n();
  const label = formatLabel ?? ((u) => subscriptionLabel(u));
  const [chosenSet, setChosenSet] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState("");

  const displayUsers = useMemo(() => {
    if (!deduplicateByTgId) return users;
    const seenTg = new Set<string>();
    const out: ClientPickerUser[] = [];
    for (const u of users) {
      const tg = String(u.tg_id ?? "").trim();
      if (tg) {
        if (seenTg.has(tg)) continue;
        seenTg.add(tg);
      }
      out.push(u);
    }
    return out;
  }, [users, deduplicateByTgId]);

  const usersById = useMemo(() => new Map(displayUsers.map((u) => [u.id, u])), [displayUsers]);

  useEffect(() => {
    if (!open) return;
    setChosenSet(new Set(selectedIds.filter((id) => usersById.has(id))));
    setQuery("");
  }, [open, selectedIds, usersById]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return displayUsers;
    return displayUsers.filter((u) => `${u.id} ${u.name} ${u.tg_id ?? ""}`.toLowerCase().includes(q));
  }, [displayUsers, query]);

  function toggle(id: number) {
    setChosenSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllFiltered() {
    setChosenSet((prev) => {
      const next = new Set(prev);
      for (const u of filtered) {
        if (u.allow_broadcasts === false || u.bot_blocked) continue;
        next.add(u.id);
      }
      return next;
    });
  }

  function clearAll() {
    setChosenSet(new Set());
  }

  function save() {
    onConfirm([...chosenSet].filter((id) => usersById.has(id)));
    onClose();
  }

  useModalEscape(onClose, open);

  if (!open) return null;

  return (
    <AdminModalBackdrop onClose={onClose}>
      <div className="comms-modal comms-client-picker-modal" onClick={(e) => e.stopPropagation()}>
        <div className="comms-modal-head">
          <h3>{t("Выбор клиентов ({count})", { count: chosenSet.size })}</h3>
          <button type="button" className="comms-icon-btn" onClick={onClose} aria-label={t("Закрыть")}>
            ×
          </button>
        </div>
        <div className="comms-modal-body">
          <div className="comms-picker-toolbar">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Поиск по имени, ID или Telegram ID…")}
              className="input comms-picker-search"
            />
            <button type="button" className="btn ghost" onClick={selectAllFiltered}>
              {t("Выбрать видимых")}
            </button>
            <button type="button" className="btn ghost" onClick={clearAll} disabled={chosenSet.size === 0}>
              {t("Сбросить")}
            </button>
          </div>
          <div className="comms-picker-checklist">
            {filtered.length === 0 ? (
              <p className="comms-muted-note">{t("Подходящие клиенты не найдены.")}</p>
            ) : (
              filtered.map((u) => {
                const checked = chosenSet.has(u.id);
                const disabled = u.allow_broadcasts === false || u.bot_blocked === true;
                return (
                  <label
                    key={u.id}
                    className={`comms-picker-item${checked ? " checked" : ""}${disabled ? " is-muted" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(u.id)}
                    />
                    <span className="comms-picker-item-label">{label(u)}</span>
                    {u.bot_blocked ? (
                      <span className="comms-picker-tag comms-picker-tag--bad">{t("Бот заблокирован")}</span>
                    ) : u.allow_broadcasts === false ? (
                      <span className="comms-picker-tag">{t("Отписан")}</span>
                    ) : null}
                  </label>
                );
              })
            )}
          </div>
        </div>
        <div className="comms-modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            {t("Отмена")}
          </button>
          <button type="button" className="btn primary" onClick={save}>
            {t("Готово ({count})", { count: chosenSet.size })}
          </button>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
