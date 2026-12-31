import { useMemo, useState } from "react";
import AdminModalBackdrop from "../AdminModalBackdrop";
import { IconX } from "./commsIcons";

export type RecipientItem = {
  user_id: number;
  user_name: string;
};

type Props = {
  open: boolean;
  title?: string;
  recipients: RecipientItem[];
  onClose: () => void;
};

export default function RecipientsModal({
  open,
  title = "Получатели",
  recipients,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return recipients;
    return recipients.filter((r) => `${r.user_id} ${r.user_name}`.toLowerCase().includes(q));
  }, [recipients, query]);

  if (!open) return null;

  return (
    <AdminModalBackdrop onClose={onClose} className="comms-modal-backdrop">
      <div className="comms-modal comms-recipients-modal" onClick={(e) => e.stopPropagation()}>
        <div className="comms-modal-head">
          <div>
            <h3>{title}</h3>
            <span className="comms-muted-note tabular-nums">{recipients.length} получателей</span>
          </div>
          <button type="button" className="comms-icon-btn" onClick={onClose} aria-label="Закрыть" title="Закрыть">
            <IconX size={16} />
          </button>
        </div>
        <div className="comms-modal-body">
          {recipients.length > 6 ? (
            <input
              className="input comms-modal-search"
              placeholder="Поиск по имени или ID…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          ) : null}
          {filtered.length === 0 ? (
            <p className="comms-muted-note">Совпадений не найдено.</p>
          ) : (
            <ul className="comms-recipients-list">
              {filtered.map((r) => (
                <li key={`${r.user_id}-${r.user_name}`} className="comms-recipients-row">
                  <span className="comms-recipients-name">{r.user_name || `Подписка #${r.user_id}`}</span>
                  <code className="comms-recipients-id tabular-nums">#{r.user_id}</code>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="comms-modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
