import { useMemo, useState, type ReactNode } from "react";
import { subscriptionLabel } from "../../subscriptionLabel";
import type { CommunicationSegmentDto, CommunicationTargetDto } from "../../api";
import type { AudienceCard } from "./commsTypes";
import { IconFilter, IconUserCheck, IconUsers } from "./commsIcons";
import RecipientsModal from "./RecipientsModal";

export type SegmentPreviewUser = { id: number; name: string; tg_id: string };

type Props = {
  audience: AudienceCard;
  onAudienceChange: (card: AudienceCard) => void;
  busy: boolean;
  globalRecipients: CommunicationTargetDto[];
  selectedUsers: CommunicationTargetDto[];
  onOpenPicker: () => void;
  onClearSelected: () => void;
  segments: CommunicationSegmentDto[];
  segmentId: string;
  segmentQuery: string;
  onSegmentQueryChange: (q: string) => void;
  onSegmentSelect: (id: string) => void;
  segmentPreviewUsers: SegmentPreviewUser[];
  segmentPreviewLoading: boolean;
  segmentPreviewError?: string | null;
};

const CARDS: { id: AudienceCard; title: string; desc: string; Icon: typeof IconUsers }[] = [
  { id: "global", title: "Всем клиентам", desc: "Все активные чаты бота", Icon: IconUsers },
  { id: "users", title: "Выбрать вручную", desc: "Поиск и выбор по списку", Icon: IconUserCheck },
  { id: "segment", title: "По сегменту", desc: "Готовый фильтр по сроку и ГБ", Icon: IconFilter },
];

const PREVIEW_VISIBLE = 5;

type PreviewUser = { id: number; name: string; tg_id?: string };

function RecipientsPreview({
  users,
  emptyHint,
  countLabel,
  loading,
}: {
  users: PreviewUser[];
  emptyHint: string;
  countLabel: ReactNode;
  loading?: boolean;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const visible = users.slice(0, PREVIEW_VISIBLE);
  const hasMore = users.length > PREVIEW_VISIBLE;

  if (loading) {
    return (
      <div className="comms-audience-preview">
        <p className="comms-muted-note">Считаем получателей…</p>
        <div className="comms-segment-loading-line" aria-hidden />
      </div>
    );
  }

  return (
    <div className="comms-audience-preview">
      <p className="comms-audience-count">{countLabel}</p>
      {users.length === 0 ? (
        <p className="comms-muted-note">{emptyHint}</p>
      ) : (
        <div className="comms-chip-row">
          {visible.map((u) => (
            <span key={u.id} className="comms-mini-chip">
              {subscriptionLabel(u)}
            </span>
          ))}
          {hasMore ? (
            <button type="button" className="comms-mini-chip comms-mini-chip--btn" onClick={() => setModalOpen(true)}>
              ещё {users.length - PREVIEW_VISIBLE}…
            </button>
          ) : null}
        </div>
      )}

      <RecipientsModal
        open={modalOpen}
        title="Получатели рассылки"
        recipients={users.map((u) => ({ user_id: u.id, user_name: subscriptionLabel(u) }))}
        onClose={() => setModalOpen(false)}
      />
    </div>
  );
}

export default function AudienceStep({
  audience,
  onAudienceChange,
  busy,
  globalRecipients,
  selectedUsers,
  onOpenPicker,
  onClearSelected,
  segments,
  segmentId,
  segmentQuery,
  onSegmentQueryChange,
  onSegmentSelect,
  segmentPreviewUsers,
  segmentPreviewLoading,
  segmentPreviewError,
}: Props) {
  const filteredSegments = useMemo(() => {
    const q = segmentQuery.trim().toLowerCase();
    if (!q) return segments;
    return segments.filter((s) => s.name.toLowerCase().includes(q));
  }, [segments, segmentQuery]);

  return (
    <section className="comms-glass-card">
      <div className="comms-glass-step-head">
        <span className="comms-step-num tabular-nums">01 /</span>
        <h3>Аудитория</h3>
        <span className="comms-step-meta tabular-nums">
          {audience === "global"
            ? `${globalRecipients.length} чатов`
            : audience === "users"
              ? `${selectedUsers.length} выбрано`
              : segmentId
                ? `${segmentPreviewUsers.length} в сегменте`
                : "не выбран"}
        </span>
      </div>

      <div className="comms-audience-cards" role="radiogroup" aria-label="Получатели рассылки">
        {CARDS.map(({ id, title, desc, Icon }) => {
          const active = audience === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`comms-audience-card${active ? " active" : ""}`}
              onClick={() => onAudienceChange(id)}
              disabled={busy}
            >
              <span className="comms-audience-icon">
                <Icon size={16} />
              </span>
              <span className="comms-audience-card-text">
                <strong>{title}</strong>
                <span>{desc}</span>
              </span>
            </button>
          );
        })}
      </div>

      {audience === "global" ? (
        <RecipientsPreview
          users={globalRecipients}
          countLabel={
            <>
              К отправке готово: <strong className="tabular-nums">{globalRecipients.length}</strong> уникальных чатов (без отписавшихся и заблокировавших бота)
            </>
          }
          emptyHint="Нет доступных чатов Telegram для рассылки."
        />
      ) : null}

      {audience === "users" ? (
        <div className="comms-audience-sub">
          <div className="comms-inline-actions">
            <button type="button" className="btn ghost" onClick={onOpenPicker} disabled={busy}>
              Выбрать клиентов ({selectedUsers.length})
            </button>
            {selectedUsers.length > 0 ? (
              <button type="button" className="btn ghost" onClick={onClearSelected} disabled={busy}>
                Очистить
              </button>
            ) : null}
          </div>
          {selectedUsers.length > 0 ? (
            <RecipientsPreview
              users={selectedUsers}
              countLabel={
                <>
                  Выбрано: <strong className="tabular-nums">{selectedUsers.length}</strong>
                </>
              }
              emptyHint=""
            />
          ) : null}
        </div>
      ) : null}

      {audience === "segment" ? (
        <div className="comms-audience-sub">
          <div className="comms-segment-picker-row">
            <input
              type="search"
              className="input"
              placeholder="Поиск сегмента…"
              value={segmentQuery}
              onChange={(e) => onSegmentQueryChange(e.target.value)}
              disabled={busy}
            />
            <select
              className="input"
              value={segmentId}
              onChange={(e) => onSegmentSelect(e.target.value)}
              disabled={busy || segments.length === 0}
            >
              <option value="">Выберите сегмент…</option>
              {filteredSegments.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          {segmentPreviewError ? (
            <div className="flash err">{segmentPreviewError}</div>
          ) : segmentId ? (
            <RecipientsPreview
              users={segmentPreviewUsers}
              loading={segmentPreviewLoading}
              countLabel={
                <>
                  Подходит по фильтрам: <strong className="tabular-nums">{segmentPreviewUsers.length}</strong>
                </>
              }
              emptyHint="В этом сегменте сейчас 0 доступных получателей."
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
