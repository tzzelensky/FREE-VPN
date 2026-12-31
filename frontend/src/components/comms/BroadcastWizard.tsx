import { useEffect, useMemo, useState } from "react";
import {
  listCommunicationSegmentUsers,
  sendCommunication,
  type CommunicationSegmentDto,
  type CommunicationTargetDto,
  type SendCommunicationResult,
} from "../../api";
import ClientPickerModal from "../ClientPickerModal";
import AudienceStep from "./AudienceStep";
import MessageComposer from "./MessageComposer";
import SendConfirmBar from "./SendConfirmBar";
import TelegramMessagePreview from "./TelegramMessagePreview";
import { isVideoFile, prepareCompressedPhoto } from "./photoUtils";
import { buttonLabel, type AudienceCard, type BroadcastMode, type MessageButtonId } from "./commsTypes";

const LS_KEY_MARK_ENABLED = "comms_mark_enabled";

export type SentCopyDraft = {
  audience: AudienceCard;
  selectedIds: number[];
  segmentId: string;
  title: string;
  text: string;
  photo: File | null;
  messageButtons: MessageButtonId[];
  markEnabled?: boolean;
  markText?: string;
};

function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function datetimeLocalToIso(value: string): string | null {
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString();
}

type Props = {
  targets: CommunicationTargetDto[];
  segments: CommunicationSegmentDto[];
  brandName: string;
  draft?: SentCopyDraft | null;
  onDraftConsumed?: () => void;
  onFlash: (msg: { type: "ok" | "err"; text: string } | null) => void;
  onPhotoNotice: (text: string) => void;
  onHistoryReload: () => Promise<void>;
  onAudienceRefresh?: () => Promise<void>;
};

export default function BroadcastWizard({
  targets,
  segments,
  brandName,
  draft,
  onDraftConsumed,
  onFlash,
  onPhotoNotice,
  onHistoryReload,
  onAudienceRefresh,
}: Props) {
  const [audience, setAudience] = useState<AudienceCard>("global");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [segmentId, setSegmentId] = useState("");
  const [segmentQuery, setSegmentQuery] = useState("");
  const [segmentPreviewError, setSegmentPreviewError] = useState<string | null>(null);
  const [segmentPreviewUsers, setSegmentPreviewUsers] = useState<Array<{ id: number; name: string; tg_id: string }>>([]);
  const [segmentPreviewLoading, setSegmentPreviewLoading] = useState(false);

  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [messageButtons, setMessageButtons] = useState<MessageButtonId[]>([]);
  const [markEnabled, setMarkEnabled] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem(LS_KEY_MARK_ENABLED) !== "0";
  });
  const [markText, setMarkText] = useState("");
  const [scheduleMode, setScheduleMode] = useState(false);
  const [sendAtLocal, setSendAtLocal] = useState(() => toDatetimeLocalValue(Date.now() + 60 * 60_000));

  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [lastResult, setLastResult] = useState<SendCommunicationResult | null>(null);

  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => {
    return () => {
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    };
  }, [photoUrl]);

  // Дедупликация по tg_id + учёт allow_broadcasts и bot_blocked — как на сервере.
  const globalRecipients = useMemo(() => {
    const seen = new Set<string>();
    const out: CommunicationTargetDto[] = [];
    for (const u of targets) {
      const tg = String(u.tg_id ?? "").trim();
      if (!Number.isFinite(Number(tg)) || Number(tg) <= 0) continue;
      if (u.allow_broadcasts === false || u.bot_blocked === true) continue;
      if (seen.has(tg)) continue;
      seen.add(tg);
      out.push(u);
    }
    return out;
  }, [targets]);

  const reachableById = useMemo(
    () =>
      new Map(
        targets
          .filter((u) => Number.isFinite(Number(u.tg_id)) && Number(u.tg_id) > 0)
          .map((u) => [u.id, u]),
      ),
    [targets],
  );

  const selectedUsers = useMemo(
    () => selectedIds.map((id) => reachableById.get(id)).filter((x): x is CommunicationTargetDto => Boolean(x)),
    [reachableById, selectedIds],
  );

  const mode: BroadcastMode = audience === "users" ? "selected" : audience === "segment" ? "segment" : "global";

  const recipientCount = useMemo(() => {
    if (audience === "global") return globalRecipients.length;
    if (audience === "users") return selectedUsers.length;
    return segmentPreviewUsers.length;
  }, [audience, globalRecipients.length, selectedUsers.length, segmentPreviewUsers.length]);

  const needsConfirm = audience === "global" || audience === "segment" || selectedUsers.length >= 5;
  const canSend =
    Boolean(text.trim()) &&
    (mode !== "selected" || selectedUsers.length > 0) &&
    (mode !== "segment" || Boolean(segmentId)) &&
    (!scheduleMode || Boolean(sendAtLocal));

  useEffect(() => {
    window.localStorage.setItem(LS_KEY_MARK_ENABLED, markEnabled ? "1" : "0");
  }, [markEnabled]);

  useEffect(() => {
    if (!draft) return;
    setAudience(draft.audience);
    setSelectedIds(draft.selectedIds);
    setSegmentId(draft.segmentId);
    setTitle(draft.title);
    setText(draft.text);
    setPhoto(draft.photo);
    setMessageButtons(draft.messageButtons);
    if (draft.markEnabled !== undefined) setMarkEnabled(draft.markEnabled);
    else if (draft.markText?.trim()) setMarkEnabled(true);
    setMarkText(draft.markText?.trim() ? draft.markText : "");
    setConfirmOpen(false);
    setLastResult(null);
    onDraftConsumed?.();
  }, [draft, onDraftConsumed]);

  useEffect(() => {
    if (audience !== "segment" || !segmentId) {
      setSegmentPreviewUsers([]);
      setSegmentPreviewError(null);
      setSegmentPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setSegmentPreviewLoading(true);
    setSegmentPreviewError(null);
    void (async () => {
      try {
        const data = await listCommunicationSegmentUsers(segmentId);
        if (!cancelled) {
          setSegmentPreviewUsers(data.users);
          setSegmentPreviewError(null);
        }
      } catch (e) {
        if (!cancelled) {
          setSegmentPreviewUsers([]);
          setSegmentPreviewError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (!cancelled) setSegmentPreviewLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [audience, segmentId]);

  function handleSegmentSelect(id: string) {
    setSegmentId(id);
    const picked = segments.find((s) => s.id === id);
    if (picked?.preset_enabled && picked.preset_text.trim()) {
      setText(picked.preset_text);
    }
  }

  function resetSendForm() {
    setAudience("global");
    setSelectedIds([]);
    setSegmentId("");
    setSegmentQuery("");
    setSegmentPreviewUsers([]);
    setTitle("");
    setText("");
    setPhoto(null);
    setMessageButtons([]);
    setMarkText("");
    setConfirmOpen(false);
    setLastResult(null);
    setPickerOpen(false);
  }

  function handleScheduleModeChange(next: boolean) {
    setScheduleMode(next);
    if (!next) return;
    const min = Date.now() + 60_000;
    const current = Date.parse(sendAtLocal);
    if (!Number.isFinite(current) || current < min) {
      setSendAtLocal(toDatetimeLocalValue(Date.now() + 60 * 60_000));
    }
  }

  async function doSend() {
    setConfirmOpen(false);
    onFlash(null);
    onPhotoNotice("");
    setLastResult(null);
    const cleanText = text.trim();
    if (!cleanText) {
      onFlash({ type: "err", text: "Введите текст сообщения." });
      return;
    }
    let sendAtIso: string | undefined;
    if (scheduleMode) {
      sendAtIso = datetimeLocalToIso(sendAtLocal) ?? undefined;
      if (!sendAtIso || Date.parse(sendAtIso) <= Date.now() + 15_000) {
        onFlash({ type: "err", text: "Выберите дату и время в будущем." });
        return;
      }
    }

    setBusy(true);
    try {
      let photoBase64 = "";
      let photoMime = "";
      let photoName = "";
      if (photo) {
        const prepared = await prepareCompressedPhoto(photo);
        photoBase64 = prepared.base64;
        photoMime = prepared.mime;
        photoName = prepared.name;
        if (prepared.note) onPhotoNotice(prepared.note);
      }
      const result = await sendCommunication({
        mode,
        text: cleanText,
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(mode === "selected" ? { user_ids: selectedUsers.map((u) => u.id) } : {}),
        ...(mode === "segment" ? { segment_id: segmentId } : {}),
        mark_enabled: markEnabled,
        mark_text: markText.trim(),
        ...(messageButtons.length > 0 ? { buttons: messageButtons } : {}),
        ...(photoBase64 ? { photo_base64: photoBase64, photo_mime: photoMime, photo_name: photoName } : {}),
        ...(sendAtIso ? { send_at: sendAtIso } : {}),
      });
      setLastResult(result);
      await onHistoryReload();
      const excluded = result.excluded_count ?? 0;
      if (excluded > 0 || result.failed > 0) {
        await onAudienceRefresh?.();
        if (audience === "segment" && segmentId) {
          try {
            const segData = await listCommunicationSegmentUsers(segmentId);
            setSegmentPreviewUsers(segData.users);
          } catch {
            /* ignore */
          }
        }
      }
      if (result.scheduled) {
        onFlash({
          type: "ok",
          text: `Рассылка запланирована на ${new Date(result.send_at ?? sendAtIso ?? "").toLocaleString("ru-RU")}.`,
        });
        resetSendForm();
      } else if (result.ok) {
        onFlash({
          type: "ok",
          text:
            mode === "global"
              ? `Глобальная рассылка завершена: ${result.sent}/${result.attempted}.`
              : `Сообщение отправлено: ${result.sent}/${result.attempted}.`,
        });
        resetSendForm();
      } else {
        onFlash({
          type: "err",
          text:
            `Отправка завершена с ошибками: ${result.sent}/${result.attempted}, ошибок: ${result.failed}.` +
            (excluded > 0 ? ` Удалены/исключены из сегментов: ${excluded}.` : ""),
        });
      }
    } catch (e) {
      onFlash({ type: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  }

  function onRequestSend() {
    if (!canSend || busy) return;
    if (needsConfirm) {
      setConfirmOpen(true);
      return;
    }
    void doSend();
  }

  return (
    <div className="comms-glass-workspace">
      <div className="comms-glass-split">
        <div className="comms-glass-editor">
          <AudienceStep
            audience={audience}
            onAudienceChange={(c) => {
              setAudience(c);
              setConfirmOpen(false);
            }}
            busy={busy}
            globalRecipients={globalRecipients}
            selectedUsers={selectedUsers}
            onOpenPicker={() => setPickerOpen(true)}
            onClearSelected={() => setSelectedIds([])}
            segments={segments}
            segmentId={segmentId}
            segmentQuery={segmentQuery}
            onSegmentQueryChange={setSegmentQuery}
            onSegmentSelect={handleSegmentSelect}
            segmentPreviewUsers={segmentPreviewUsers}
            segmentPreviewLoading={segmentPreviewLoading}
            segmentPreviewError={segmentPreviewError}
          />

          <MessageComposer
            text={text}
            onTextChange={setText}
            title={title}
            onTitleChange={setTitle}
            photo={photo}
            onPhotoChange={setPhoto}
            messageButtons={messageButtons}
            onToggleButton={(id) =>
              setMessageButtons((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
            }
            markEnabled={markEnabled}
            onMarkEnabledChange={setMarkEnabled}
            markText={markText}
            onMarkTextChange={setMarkText}
            scheduleMode={scheduleMode}
            onScheduleModeChange={handleScheduleModeChange}
            sendAtLocal={sendAtLocal}
            onSendAtLocalChange={setSendAtLocal}
            busy={busy}
            onFlash={onFlash}
          />
        </div>

        <aside className="comms-glass-preview-dock">
          <div className="comms-glass-card comms-preview-sticky">
            <div className="comms-glass-step-head">
              <h3>Предпросмотр Telegram</h3>
            </div>
            <TelegramMessagePreview
              botName={brandName}
              headerMark={markEnabled ? markText : undefined}
              text={text}
              mediaUrl={photoUrl}
              isVideo={isVideoFile(photo)}
              buttons={messageButtons.map((id) => ({ label: buttonLabel(id) }))}
            />
          </div>
        </aside>
      </div>

      <SendConfirmBar
        brandName={brandName}
        mode={mode}
        recipientCount={recipientCount}
        canSend={canSend}
        busy={busy}
        needsConfirm={needsConfirm}
        confirmOpen={confirmOpen}
        onConfirmOpenChange={setConfirmOpen}
        onRequestSend={onRequestSend}
        onConfirmSend={() => void doSend()}
        scheduleMode={scheduleMode}
        sendAtLocal={sendAtLocal}
        text={text}
        markEnabled={markEnabled}
        markText={markText}
        photoUrl={photoUrl}
        isVideo={isVideoFile(photo)}
        messageButtons={messageButtons}
        lastResult={lastResult}
      />

      <ClientPickerModal
        open={pickerOpen}
        users={targets.filter((u) => Number.isFinite(Number(u.tg_id)) && Number(u.tg_id) > 0)}
        selectedIds={selectedIds}
        deduplicateByTgId
        onClose={() => setPickerOpen(false)}
        onConfirm={setSelectedIds}
      />
    </div>
  );
}
