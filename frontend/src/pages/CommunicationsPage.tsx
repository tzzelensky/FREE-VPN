import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createCommunicationSegment,
  deleteCommunicationSegment,
  listCommunicationSegments,
  listCommunicationTargets,
  listScheduledMailings,
  loadTriggerQueue,
  patchCommunicationSegment,
  refreshTestSubscriptionSegment,
  type CommunicationSegmentDto,
  type CommunicationTargetDto,
} from "../api";
import PageSectionHero from "../components/PageSectionHero";
import PanelTabs from "../components/PanelTabs";
import SurveysPanel from "../components/SurveysPanel";
import AutoAndTriggersPanel from "../components/comms/AutoAndTriggersPanel";
import BroadcastWizard, { type SentCopyDraft } from "../components/comms/BroadcastWizard";
import { isSystemCommunicationSegment } from "../components/comms/commsTypes";
import type { SegmentFormState } from "../components/comms/SegmentEditor";
import SegmentsWorkspace from "../components/comms/SegmentsWorkspace";
import UnifiedHistoryPanel from "../components/comms/UnifiedHistoryPanel";
import { usePanelTabParam } from "../lib/panelTabRoute";
import { DEFAULT_TIMEZONE } from "../lib/timezone";
import { usePanelSettings } from "../panelSettingsContext";

const COMMS_TABS = ["mailings", "segments", "triggermailing", "surveys", "history", "auto"] as const;

function ymdInTimezone(ts: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ts));
}

function defaultHistoryDateRange(timeZone: string): { from: string; to: string } {
  const to = ymdInTimezone(Date.now(), timeZone);
  const [y, m, d] = to.split("-").map((x) => Number(x));
  const prev = Date.UTC(y, m - 1, d) - 86_400_000;
  const from = ymdInTimezone(prev, timeZone);
  return { from, to };
}

export default function CommunicationsPage() {
  const { settings: panelSettings } = usePanelSettings();
  const panelTz = panelSettings?.ui.timezone?.trim() || DEFAULT_TIMEZONE;
  const brandName = panelSettings?.panel.brandName?.trim() || "Сервис";

  const { tab: rawTab, setTab: setCommsTab } = usePanelTabParam("/communications", COMMS_TABS, "mailings");
  const commsTab = rawTab === "auto" ? "triggermailing" : rawTab;

  const [targets, setTargets] = useState<CommunicationTargetDto[]>([]);
  const [segments, setSegments] = useState<CommunicationSegmentDto[]>([]);
  const [queueCount, setQueueCount] = useState(0);
  const [scheduledCount, setScheduledCount] = useState(0);

  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [photoNotice, setPhotoNotice] = useState("");
  const [segmentBusy, setSegmentBusy] = useState(false);
  const [copyDraft, setCopyDraft] = useState<SentCopyDraft | null>(null);

  const [historyFrom, setHistoryFrom] = useState(() => defaultHistoryDateRange(panelTz).from);
  const [historyTo, setHistoryTo] = useState(() => defaultHistoryDateRange(panelTz).to);

  useEffect(() => {
    if (rawTab === "auto") setCommsTab("triggermailing");
  }, [rawTab, setCommsTab]);

  useEffect(() => {
    const range = defaultHistoryDateRange(panelTz);
    setHistoryFrom(range.from);
    setHistoryTo(range.to);
  }, [panelTz]);

  const reloadTelemetry = useCallback(async () => {
    try {
      const [qRes, sRes] = await Promise.all([
        loadTriggerQueue().catch(() => ({ total_queued: 0 })),
        listScheduledMailings().catch(() => ({ items: [] })),
      ]);
      setQueueCount(qRes.total_queued ?? 0);
      setScheduledCount((sRes.items ?? []).filter((x) => x.status === "pending").length);
    } catch {
      /* silent */
    }
  }, []);

  const reloadAudienceData = useCallback(async () => {
    try {
      const [tRes, sRes] = await Promise.all([listCommunicationTargets(), listCommunicationSegments()]);
      setTargets(tRes.users);
      setSegments(sRes.segments);
    } catch {
      /* silent */
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [tRes, sRes] = await Promise.all([listCommunicationTargets(), listCommunicationSegments()]);
        setTargets(tRes.users);
        setSegments(sRes.segments);
      } catch (e) {
        setMsg({ type: "err", text: String(e) });
      }
      await reloadTelemetry();
    })();
  }, [reloadTelemetry]);

  const chatReachable = useMemo(() => {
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

  async function reloadSegments() {
    const segs = await listCommunicationSegments();
    setSegments(segs.segments);
  }

  async function saveSegment(editingId: string, form: SegmentFormState) {
    setSegmentBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        user_ids: form.userIds,
        days_mode: form.daysMode,
        days_exact: form.daysExact,
        days_from: form.daysFrom,
        days_to: form.daysTo,
        gb_mode: form.gbMode,
        gb_exact: form.gbExact,
        gb_from: form.gbFrom,
        gb_to: form.gbTo,
        preset_enabled: form.presetEnabled,
        preset_text: form.presetText.trim(),
      };
      if (editingId) await patchCommunicationSegment(editingId, payload);
      else await createCommunicationSegment(payload);
      await reloadSegments();
      setMsg({ type: "ok", text: "Сегмент сохранён." });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
      throw e;
    } finally {
      setSegmentBusy(false);
    }
  }

  async function removeSegment(id: string) {
    const seg = segments.find((s) => s.id === id);
    if (seg && isSystemCommunicationSegment(seg)) {
      setMsg({ type: "err", text: "Системный сегмент нельзя удалить." });
      return;
    }
    setSegmentBusy(true);
    try {
      await deleteCommunicationSegment(id);
      await reloadSegments();
      setMsg({ type: "ok", text: "Сегмент удалён." });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setSegmentBusy(false);
    }
  }

  async function duplicateSegment(s: CommunicationSegmentDto) {
    setSegmentBusy(true);
    try {
      await createCommunicationSegment({
        name: `${s.name} (копия)`,
        user_ids: s.user_ids ?? [],
        days_mode: s.days_mode,
        days_exact: s.days_exact ?? 0,
        days_from: s.days_from ?? 0,
        days_to: s.days_to ?? 0,
        gb_mode: s.gb_mode,
        gb_exact: s.gb_exact ?? 0,
        gb_from: s.gb_from ?? 0,
        gb_to: s.gb_to ?? 0,
        preset_enabled: s.preset_enabled === true,
        preset_text: s.preset_text ?? "",
      });
      await reloadSegments();
      setMsg({ type: "ok", text: "Сегмент продублирован." });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setSegmentBusy(false);
    }
  }

  async function refreshSystem(id: string) {
    setSegmentBusy(true);
    try {
      const updated = await refreshTestSubscriptionSegment(id);
      await reloadSegments();
      setMsg({
        type: "ok",
        text: `Сегмент обновлён. В списке ${updated.user_ids?.length ?? 0} пользователей.`,
      });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setSegmentBusy(false);
    }
  }

  const clearDraft = useCallback(() => setCopyDraft(null), []);

  return (
    <div className="page comms-page comms-glass-page">
      <div className="comms-telemetry-strip">
        <span className="comms-telemetry-chip">
          <span className="comms-status-dot on" />
          <span>BOT READY</span>
        </span>
        <span className="comms-telemetry-chip tabular-nums">
          REACHABLE: <strong>{chatReachable.length}</strong>
        </span>
        <span className="comms-telemetry-chip tabular-nums">
          SEGMENTS: <strong>{segments.length}</strong>
        </span>
        <span className="comms-telemetry-chip tabular-nums">
          QUEUE: <strong>{queueCount + scheduledCount}</strong>
        </span>
      </div>

      <PageSectionHero
        title="Рассылки"
        helpCards={[
          {
            kicker: "Доставка",
            title: "Массовые рассылки и сегменты",
            text: "HTML-форматирование, переменные, улучшение текста с помощью ИИ и точный расчёт доступных Telegram-чатов.",
          },
          {
            kicker: "Автоматизация",
            title: "Авто и триггерные воронки",
            text: "Единое управление уведомлениями о сроке и трафике без дублирующих отправок клиентам.",
          },
        ]}
      />

      <PanelTabs
        value={commsTab}
        onChange={(id) => setCommsTab(id as (typeof COMMS_TABS)[number])}
        tabs={[
          { id: "mailings", label: "Новая рассылка" },
          { id: "segments", label: "Сегменты" },
          { id: "triggermailing", label: "Авто и триггеры" },
          { id: "surveys", label: "Опросы" },
          { id: "history", label: "История и очередь" },
        ]}
      />

      {msg ? <div className={`flash ${msg.type}`}>{msg.text}</div> : null}
      {photoNotice ? <div className="flash ok">{photoNotice}</div> : null}

      {commsTab === "mailings" ? (
        <BroadcastWizard
          targets={targets}
          segments={segments}
          brandName={brandName}
          draft={copyDraft}
          onDraftConsumed={clearDraft}
          onFlash={setMsg}
          onPhotoNotice={setPhotoNotice}
          onHistoryReload={reloadTelemetry}
          onAudienceRefresh={reloadAudienceData}
        />
      ) : commsTab === "segments" ? (
        <SegmentsWorkspace
          segments={segments}
          chatReachable={chatReachable}
          busy={segmentBusy}
          onSave={saveSegment}
          onDelete={removeSegment}
          onDuplicate={duplicateSegment}
          onRefreshSystem={refreshSystem}
          onMessage={(type, text) => setMsg({ type, text })}
        />
      ) : commsTab === "triggermailing" ? (
        <AutoAndTriggersPanel brandName={brandName} onFlash={setMsg} />
      ) : commsTab === "surveys" ? (
        <SurveysPanel targets={targets} segments={segments} brandName={brandName} />
      ) : (
        <UnifiedHistoryPanel
          from={historyFrom}
          to={historyTo}
          onFromChange={setHistoryFrom}
          onToChange={setHistoryTo}
          onCopyToDraft={(d) => {
            setCopyDraft(d);
            setCommsTab("mailings");
          }}
          onFlash={setMsg}
        />
      )}
    </div>
  );
}
