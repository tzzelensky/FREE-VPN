import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteWebappBanner,
  generateWebappBannerPrompt,
  loadWebappBannersAdmin,
  reorderWebappBanners,
  updateWebappBanner,
  updateWebappBannerInterval,
  uploadWebappBanner,
  webappBannerImageUrl,
  type WebappBannerActionType,
  type WebappBannersAdminDto,
} from "../api";
import { compressImageForPanelUpload } from "../compressAvatar";
import HomeBannerCarousel from "../mysub-new/components/HomeBannerCarousel";
import type { MySubWebAppController } from "../mysub-new/types";
import "./WebAppBannersPanel.css";

/* --------------------------------------------------------------------------
   Vector SVG Icons
   -------------------------------------------------------------------------- */

function IconGripVertical({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="5" r="1.2" fill="currentColor" />
      <circle cx="9" cy="12" r="1.2" fill="currentColor" />
      <circle cx="9" cy="19" r="1.2" fill="currentColor" />
      <circle cx="15" cy="5" r="1.2" fill="currentColor" />
      <circle cx="15" cy="12" r="1.2" fill="currentColor" />
      <circle cx="15" cy="19" r="1.2" fill="currentColor" />
    </svg>
  );
}

function IconTrash({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
  );
}

function IconUploadCloud({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
      <path d="M12 12v9" />
      <path d="m16 16-4-4-4 4" />
    </svg>
  );
}

function IconSparkles({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
      <path d="M5 3v4" />
      <path d="M19 17v4" />
      <path d="M3 5h4" />
      <path d="M17 19h4" />
    </svg>
  );
}

function IconCopy({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
      <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
    </svg>
  );
}

function IconCheck({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function IconExternalLink({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

function IconImage({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </svg>
  );
}

function IconLayers({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 17 12 22 22 17" />
      <polyline points="2 12 12 17 22 12" />
    </svg>
  );
}

function IconClock({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

function IconRefresh({ size = 16, spinning = false }: { size?: number; spinning?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={spinning ? { animation: "wabSpin 1s linear infinite" } : undefined}
    >
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </svg>
  );
}

/* --------------------------------------------------------------------------
   Helpers & Preview Mock
   -------------------------------------------------------------------------- */

async function fileToImageDataUrl(file: File): Promise<string> {
  const mime = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();
  const okMime = mime === "image/png" || mime === "image/jpeg" || mime === "image/jpg";
  const okExt = /\.(png|jpe?g)$/i.test(name);
  if (!okMime && !okExt) {
    throw new Error("Нужен PNG или JPEG файл");
  }
  const compressed = await compressImageForPanelUpload(file, { maxSide: 1440, maxBytes: 900_000 });
  return compressed.dataUrl;
}

const previewCtrl = {
  setTab: () => {},
  setPayIsGift: () => {},
  switchPayProduct: () => {},
  setPayIsTest: () => {},
  data: { referral: { enabled: true }, support_appeals: { enabled: true } },
  gameVisible: true,
  hasActiveSubscription: true,
} as unknown as MySubWebAppController;

const AI_QUICK_CHIPS = [
  { label: "🎁 Подарок", prompt: "Подарок подписки Telegram VPN другу, яркий подарочный бокс с бантиком, неоновые искры" },
  { label: "⚡ Скидка 20%", prompt: "Скидка на годовую подписку 20%, неоновая цифра 20%, динамичный кибер-фон" },
  { label: "🚀 10 Gbps", prompt: "Сверхскоростной безлимитный трафик, футуристичный спидометр, синие световые линии" },
  { label: "🛡️ Приватность", prompt: "Полная анонимность и безопасность без логов, цифровой неоновый щит на тёмном фоне" },
  { label: "🎮 Низкий пинг", prompt: "Идеально для онлайн-игр и Discord, ультранизкий пинг, стилистика киберспорта" },
];

/* --------------------------------------------------------------------------
   Main Component
   -------------------------------------------------------------------------- */

export default function WebAppBannersPanel() {
  const [data, setData] = useState<WebappBannersAdminDto | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [brief, setBrief] = useState("");
  const [prompt, setPrompt] = useState("");
  const [promptBusy, setPromptBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  // Drag & Drop reorder and Drag-to-Delete state
  const [draggedBannerId, setDraggedBannerId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [dragIndices, setDragIndices] = useState<{ source: number; target: number; stride: number } | null>(null);
  const [trashHovered, setTrashHovered] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const trashRef = useRef<HTMLDivElement>(null);
  const pointerDrag = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    sourceIdx: number;
    stride: number;
    rowCenters: number[];
    targetIdx: number;
    trash: boolean;
  } | null>(null);
  const pointerDragCleanup = useRef<(() => void) | null>(null);

  const reload = useCallback(async () => {
    const next = await loadWebappBannersAdmin();
    setData(next);
  }, []);

  useEffect(() => {
    void reload().catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [reload]);

  useEffect(() => {
    if (!msg) return;
    const t = window.setTimeout(() => setMsg(""), 3500);
    return () => window.clearTimeout(t);
  }, [msg]);

  useEffect(() => {
    return () => pointerDragCleanup.current?.();
  }, []);

  const previewBanners = useMemo(() => {
    if (!data) return [];
    return data.banners
      .filter((b) => b.enabled)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((b) => ({
        id: b.id,
        image_url: webappBannerImageUrl(b.image_path),
        action_type: b.action_type,
        action_value: b.action_value,
      }));
  }, [data]);

  const activeCount = useMemo(() => {
    return (data?.banners ?? []).filter((b) => b.enabled).length;
  }, [data]);

  async function onUpload(file: File | null) {
    if (!file || !data) return;
    if (data.banners.length >= data.max) {
      setErr(`Достигнут лимит: максимум ${data.max} баннеров`);
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const image_base64 = await fileToImageDataUrl(file);
      await uploadWebappBanner({ image_base64, action_type: "none", enabled: true });
      await reload();
      setMsg("✓ Баннер успешно добавлен в слот");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function patchBanner(id: string, patch: Parameters<typeof updateWebappBanner>[1]) {
    setBusy(true);
    setErr("");
    try {
      await updateWebappBanner(id, patch);
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function changeInterval(delta: number) {
    if (!data) return;
    const current = data.interval_sec ?? 10;
    const next = Math.max(2, Math.min(60, current + delta));
    if (next === current) return;
    setBusy(true);
    try {
      const res = await updateWebappBannerInterval(next);
      setData((prev) => (prev ? { ...prev, interval_sec: res.interval_sec } : prev));
      setMsg(`✓ Время показа изменено на ${next} сек`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function removeBanner(id: string) {
    setBusy(true);
    try {
      await deleteWebappBanner(id);
      await reload();
      setMsg("✓ Баннер удалён");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setDraggedBannerId(null);
      setTrashHovered(false);
    }
  }

  // Drag and Drop reordering logic
  async function handleReorderIndices(fromIdx: number, toIdx: number) {
    if (!data || fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;

    const nextBanners = data.banners.slice();
    const [moved] = nextBanners.splice(fromIdx, 1);
    if (!moved) return;
    nextBanners.splice(toIdx, 0, moved);
    const nextIds = nextBanners.map((b) => b.id);

    // Optimistically update order immediately so the tile doesn't snap back before reload.
    setData((prev) =>
      prev
        ? {
            ...prev,
            banners: nextBanners.map((b, i) => ({ ...b, sort_order: i })),
          }
        : prev,
    );
    setBusy(true);
    try {
      await reorderWebappBanners(nextIds);
      await reload();
      setMsg("✓ Порядок баннеров сохранён");
    } catch (err) {
      await reload().catch(() => {});
      setErr(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function finishPointerDrag(cancelled = false) {
    const drag = pointerDrag.current;
    if (!drag) return;
    pointerDrag.current = null;
    setDraggedBannerId(null);
    setDragOffset({ dx: 0, dy: 0 });
    setDragIndices(null);
    setTrashHovered(false);
    if (cancelled) return;
    if (drag.trash) void removeBanner(drag.id);
    else if (drag.targetIdx !== drag.sourceIdx) void handleReorderIndices(drag.sourceIdx, drag.targetIdx);
  }

  function startPointerDrag(id: string, pointerId: number, startX: number, startY: number) {
    if (!data) return;
    pointerDragCleanup.current?.();
    const rows = Array.from(document.querySelectorAll<HTMLElement>(".wab-banner-row"));
    const rects = rows.map((r) => r.getBoundingClientRect());
    const sourceIdx = data.banners.findIndex((b) => b.id === id);
    if (sourceIdx < 0) return;
    const rowCenters = rects.map((r) => r.top + r.height / 2);
    const stride =
      rects.length >= 2
        ? Math.max(40, rects[1]!.top - rects[0]!.top)
        : Math.max(40, (rects[0]?.height ?? 84) + 12);

    pointerDrag.current = {
      id,
      pointerId,
      startX,
      startY,
      sourceIdx,
      stride,
      rowCenters,
      targetIdx: sourceIdx,
      trash: false,
    };
    setDraggedBannerId(id);
    setDragOffset({ dx: 0, dy: 0 });
    setDragIndices({ source: sourceIdx, target: sourceIdx, stride });
    setTrashHovered(false);

    const onMove = (event: PointerEvent) => {
      const drag = pointerDrag.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      setDragOffset({ dx, dy });

      const trashRect = trashRef.current?.getBoundingClientRect();
      const overTrash = Boolean(
        trashRect &&
          event.clientX >= trashRect.left &&
          event.clientX <= trashRect.right &&
          event.clientY >= trashRect.top &&
          event.clientY <= trashRect.bottom,
      );
      drag.trash = overTrash;
      setTrashHovered(overTrash);

      if (!overTrash && drag.rowCenters.length > 0) {
        const draggedCenterY = (drag.rowCenters[drag.sourceIdx] ?? event.clientY) + dy;
        let nextTarget = drag.sourceIdx;
        if (dy > 0) {
          for (let i = drag.sourceIdx + 1; i < drag.rowCenters.length; i++) {
            if (draggedCenterY > drag.rowCenters[i]!) nextTarget = i;
          }
        } else if (dy < 0) {
          for (let i = drag.sourceIdx - 1; i >= 0; i--) {
            if (draggedCenterY < drag.rowCenters[i]!) nextTarget = i;
          }
        }
        if (nextTarget !== drag.targetIdx) {
          drag.targetIdx = nextTarget;
          setDragIndices({ source: drag.sourceIdx, target: nextTarget, stride: drag.stride });
        }
      }
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("blur", onCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(safetyTimer);
      if (pointerDragCleanup.current === cleanup) pointerDragCleanup.current = null;
    };
    const cancel = () => {
      cleanup();
      finishPointerDrag(true);
    };
    const onUp = (event: PointerEvent) => {
      if (pointerDrag.current?.pointerId !== event.pointerId) return;
      cleanup();
      finishPointerDrag(false);
    };
    const onCancel = () => cancel();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    const safetyTimer = window.setTimeout(cancel, 15_000);

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("blur", onCancel);
    window.addEventListener("keydown", onKeyDown);
    pointerDragCleanup.current = cleanup;
  }

  async function onGeneratePrompt() {
    if (!brief.trim() || promptBusy) return;
    setPromptBusy(true);
    setErr("");
    try {
      const res = await generateWebappBannerPrompt(brief);
      setPrompt(res.prompt);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setPromptBusy(false);
    }
  }

  function copyPromptToClipboard() {
    if (!prompt) return;
    void navigator.clipboard.writeText(prompt).then(() => {
      setCopied(true);
      setMsg("✓ Промпт скопирован");
      setTimeout(() => setCopied(false), 2000);
    });
  }

  const size = data?.recommended_size ?? { width: 720, height: 168 };
  const intervalSec = data?.interval_sec ?? 10;

  if (!data && !err) {
    return (
      <div className="wab-root">
        <div className="wab-compact-preview__empty">
          <IconRefresh size={24} spinning />
          <span style={{ marginLeft: "0.5rem" }}>Загрузка баннеров WebApp…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="wab-root">
      {err ? <div className="flash err">{err}</div> : null}
      {msg ? <div className="flash ok">{msg}</div> : null}

      {/* --------------------------------------------------------------------
          1. Top Metrics Bento Row (KPIs + Регулировка секунд)
          -------------------------------------------------------------------- */}
      <div className="wab-metrics-row">
        <div className="wab-metric-card">
          <div className="wab-metric-card__icon">
            <IconLayers size={20} />
          </div>
          <div className="wab-metric-card__info">
            <span className="wab-metric-card__label">Баннеров в слоте</span>
            <div className="wab-metric-card__value">
              {data?.banners.length ?? 0} <span className="wab-metric-card__sub">/ {data?.max ?? 5}</span>
            </div>
            <span className="wab-metric-card__sub">
              {activeCount} {activeCount === 1 ? "активен" : "активно"} на главной
            </span>
          </div>
        </div>

        <div className="wab-metric-card">
          <div className="wab-metric-card__icon">
            <IconClock size={20} />
          </div>
          <div className="wab-metric-card__info">
            <span className="wab-metric-card__label">Время показа баннера</span>
            <div className="wab-interval-stepper">
              <button
                type="button"
                className="wab-stepper-btn"
                disabled={busy || intervalSec <= 2}
                onClick={() => void changeInterval(-1)}
                title="Уменьшить на 1 секунду"
              >
                −
              </button>
              <span className="wab-stepper-val">{intervalSec} сек</span>
              <button
                type="button"
                className="wab-stepper-btn"
                disabled={busy || intervalSec >= 60}
                onClick={() => void changeInterval(1)}
                title="Увеличить на 1 секунду"
              >
                +
              </button>
            </div>
            <span className="wab-metric-card__sub">Автолистание в WebApp</span>
          </div>
        </div>

        <div className="wab-metric-card">
          <div className="wab-metric-card__icon">
            <IconImage size={20} />
          </div>
          <div className="wab-metric-card__info">
            <span className="wab-metric-card__label">Размер изображения</span>
            <div className="wab-metric-card__value">
              {size.width}×{size.height} <span className="wab-metric-card__sub">px</span>
            </div>
            <span className="wab-metric-card__sub">PNG / JPEG • Автокомпрессия</span>
          </div>
        </div>

        <div className="wab-metric-card" style={{ cursor: "pointer" }} onClick={() => fileInputRef.current?.click()}>
          <div className="wab-metric-card__icon" style={{ background: "rgba(74, 222, 128, 0.15)", color: "var(--ok)" }}>
            <IconUploadCloud size={20} />
          </div>
          <div className="wab-metric-card__info">
            <span className="wab-metric-card__label">Быстрая загрузка</span>
            <div className="wab-metric-card__value" style={{ fontSize: "0.95rem" }}>
              Загрузить файл
            </div>
            <span className="wab-metric-card__sub">PNG / JPEG до 900 КБ</span>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------
          2. Compact Tools Grid (Загрузка + Компактное Живое Превью рядом)
          -------------------------------------------------------------------- */}
      <div className="wab-tools-grid">
        {/* Left: Compact Dropzone */}
        <div
          className={`wab-dropzone${dragActive ? " wab-dropzone--active" : ""}${
            (data?.banners.length ?? 0) >= (data?.max ?? 5) ? " wab-dropzone--disabled" : ""
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            if ((data?.banners.length ?? 0) < (data?.max ?? 5)) setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const f = e.dataTransfer.files?.[0] ?? null;
            void onUpload(f);
          }}
          onClick={() => {
            if ((data?.banners.length ?? 0) < (data?.max ?? 5) && !busy) {
              fileInputRef.current?.click();
            }
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            hidden
            disabled={busy || (data?.banners.length ?? 0) >= (data?.max ?? 5)}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              e.target.value = "";
              void onUpload(f);
            }}
          />
          <div className="wab-dropzone__icon-wrap">
            <IconUploadCloud size={22} />
          </div>
          <div className="wab-dropzone__content">
            <p className="wab-dropzone__text">
              Перетащите файл или <span style={{ color: "var(--accent)" }}>выберите</span>
            </p>
            <p className="wab-dropzone__sub">
              {size.width}×{size.height} px • До {data?.max ?? 5} баннеров
            </p>
          </div>
        </div>

        {/* Right: Ultra-Compact Live Preview Slot */}
        <div className="wab-compact-preview">
          <div className="wab-compact-preview__header">
            <h4 className="wab-compact-preview__title">
              <IconImage size={15} />
              <span>Живое превью слота</span>
            </h4>
            <span className="wab-compact-preview__badge">
              Свайп пальцем/мышью • {intervalSec} с
            </span>
          </div>

          <div className="wab-compact-preview__slot">
            {previewBanners.length ? (
              <HomeBannerCarousel
                banners={previewBanners}
                ctrl={previewCtrl}
                previewOnly
                intervalSec={intervalSec}
              />
            ) : (
              <div className="wab-compact-preview__empty">
                <span>Нет активных баннеров</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------
          3. Banners List Bento Card (Drag & Drop Reorder + Drag-to-Delete)
          -------------------------------------------------------------------- */}
      <div className="wab-bento-card">
        <div className="wab-bento-card__head">
          <div className="wab-bento-card__title-group">
            <div className="wab-bento-card__title-icon">
              <IconLayers size={18} />
            </div>
            <div>
              <h3 className="wab-bento-card__title">Список баннеров</h3>
              <p className="muted" style={{ margin: 0, fontSize: "0.76rem" }}>
                Зажмите ручку <span style={{ color: "var(--text)" }}>⋮⋮</span> и перетаскивайте для изменения порядка или в корзину для удаления
              </p>
            </div>
          </div>
          <span className="wab-bento-card__badge wab-bento-card__badge--accent">
            {data?.banners.length ?? 0} из {data?.max ?? 5} заполнено
          </span>
        </div>

        {/* Корзина появляется поверх страницы, не сдвигая строки во время захвата. */}
        {draggedBannerId ? (
          <div
            ref={trashRef}
            className={`wab-trash-target${trashHovered ? " wab-trash-target--hover" : ""}`}
          >
            <div className="wab-trash-target__icon">
              <IconTrash size={22} />
            </div>
            <span>Перетащите баннер сюда для удаления</span>
          </div>
        ) : null}

        {data?.banners.length ? (
          <div className="wab-banners-list">
            {data.banners.map((b, idx) => {
              const isDraggingThis = draggedBannerId === b.id;
              let shiftY = 0;
              if (!isDraggingThis && dragIndices && !trashHovered) {
                if (dragIndices.source < dragIndices.target && idx > dragIndices.source && idx <= dragIndices.target) {
                  shiftY = -dragIndices.stride;
                } else if (dragIndices.source > dragIndices.target && idx >= dragIndices.target && idx < dragIndices.source) {
                  shiftY = dragIndices.stride;
                }
              }
              const rowStyle = isDraggingThis
                ? {
                    transform: `translate3d(${Math.round(dragOffset.dx * 0.2)}px, ${Math.round(dragOffset.dy)}px, 0) scale(${
                      trashHovered ? 0.92 : 1.02
                    }) rotate(${trashHovered ? 0 : -0.6}deg)`,
                  }
                : shiftY !== 0
                  ? { transform: `translate3d(0, ${shiftY}px, 0)` }
                  : undefined;

              return (
                <article
                  key={b.id}
                  data-banner-id={b.id}
                  style={rowStyle}
                  className={`wab-banner-row${!b.enabled ? " wab-banner-row--disabled" : ""}${
                    isDraggingThis ? " wab-banner-row--dragging" : ""
                  }${isDraggingThis && trashHovered ? " wab-banner-row--trash-target" : ""}`}
                >
                  {/* Единый захват мышью и касанием. */}
                  <div
                    className="wab-banner-row__handle"
                    onPointerDown={(e) => {
                      if (busy || (e.pointerType === "mouse" && e.button !== 0)) return;
                      e.preventDefault();
                      startPointerDrag(b.id, e.pointerId, e.clientX, e.clientY);
                    }}
                    title="Зажмите и перетаскивайте для изменения порядка или в корзину"
                  >
                    <IconGripVertical size={18} />
                  </div>

                  {/* Thumbnail Preview */}
                  <div className="wab-banner-row__thumb-container">
                    <img
                      src={webappBannerImageUrl(b.image_path)}
                      alt={`Баннер #${idx + 1}`}
                      className="wab-banner-row__thumb"
                      draggable={false}
                    />
                    <span className="wab-banner-row__thumb-badge">
                      {size.width}×{size.height}
                    </span>
                  </div>

                  {/* Controls & Action Destination */}
                  <div className="wab-banner-row__body">
                    <div className="wab-banner-row__status-bar">
                      {/* Bento Animated Toggle Switch */}
                      <label className="wab-switch">
                        <input
                          type="checkbox"
                          checked={b.enabled}
                          disabled={busy}
                          onChange={(e) => void patchBanner(b.id, { enabled: e.target.checked })}
                        />
                        <span className="wab-switch__track">
                          <span className="wab-switch__knob" />
                        </span>
                        <span className="wab-switch__label">
                          {b.enabled ? (
                            <span style={{ color: "var(--ok)" }}>Активен в карусели</span>
                          ) : (
                            <span style={{ color: "var(--muted)" }}>Скрыт</span>
                          )}
                        </span>
                      </label>
                    </div>

                    {/* Action Link Config */}
                    <div className="wab-banner-row__action-config">
                      <select
                        value={b.action_type}
                        disabled={busy}
                        style={{
                          padding: "0.4rem 0.6rem",
                          borderRadius: "9px",
                          border: "1px solid var(--border)",
                          background: "var(--surface-2)",
                          color: "var(--text)",
                          fontSize: "0.82rem",
                          fontWeight: 500,
                        }}
                        onChange={(e) => {
                          const action_type = e.target.value as WebappBannerActionType;
                          const action_value =
                            action_type === "open"
                              ? data?.open_targets[0]?.id ?? "subscription"
                              : action_type === "url"
                                ? b.action_type === "url"
                                  ? b.action_value
                                  : ""
                                : null;
                          void patchBanner(b.id, { action_type, action_value });
                        }}
                      >
                        <option value="none">🚫 Без перехода</option>
                        <option value="open">📱 Экран WebApp</option>
                        <option value="url">🔗 Внешняя ссылка</option>
                      </select>

                      {b.action_type === "open" ? (
                        <select
                          value={b.action_value ?? ""}
                          disabled={busy}
                          style={{
                            padding: "0.4rem 0.6rem",
                            borderRadius: "9px",
                            border: "1px solid var(--border)",
                            background: "var(--input-bg)",
                            color: "var(--text)",
                            fontSize: "0.82rem",
                          }}
                          onChange={(e) =>
                            void patchBanner(b.id, { action_type: "open", action_value: e.target.value })
                          }
                        >
                          {(data?.open_targets ?? []).map((t) => (
                            <option key={t.id} value={t.id}>
                              Экран: {t.label}
                            </option>
                          ))}
                        </select>
                      ) : null}

                      {b.action_type === "url" ? (
                        <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                          <input
                            type="url"
                            placeholder="https://t.me/... или https://..."
                            defaultValue={b.action_value ?? ""}
                            disabled={busy}
                            style={{
                              padding: "0.4rem 0.6rem",
                              borderRadius: "9px",
                              border: "1px solid var(--border)",
                              background: "var(--input-bg)",
                              color: "var(--text)",
                              fontSize: "0.82rem",
                              flex: 1,
                            }}
                            onBlur={(e) =>
                              void patchBanner(b.id, {
                                action_type: "url",
                                action_value: e.target.value.trim() || null,
                              })
                            }
                          />
                          {b.action_value ? (
                            <a
                              href={b.action_value}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="wab-icon-btn wab-icon-btn--sm wab-icon-btn--ghost"
                              title="Проверить ссылку в новой вкладке"
                            >
                              <IconExternalLink size={14} />
                            </a>
                          ) : null}
                        </div>
                      ) : null}

                      {b.action_type === "none" ? (
                        <span style={{ fontSize: "0.76rem", color: "var(--muted)" }}>
                          Клик по баннеру ничего не открывает
                        </span>
                      ) : null}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="wab-compact-preview__empty" style={{ height: "80px", flexDirection: "column", gap: "4px" }}>
            <IconImage size={24} />
            <span>Баннеры ещё не загружены</span>
          </div>
        )}
      </div>

      {/* --------------------------------------------------------------------
          4. Ultra-Compact AI Prompt Studio (DeepSeek)
          -------------------------------------------------------------------- */}
      <div className="wab-ai-compact">
        <div className="wab-bento-card__head">
          <div className="wab-bento-card__title-group">
            <div
              className="wab-bento-card__title-icon"
              style={{ background: "rgba(139, 92, 246, 0.15)", color: "#a855f7" }}
            >
              <IconSparkles size={16} />
            </div>
            <div>
              <h4 className="wab-bento-card__title" style={{ fontSize: "0.92rem" }}>
                AI Banner Prompt Studio
              </h4>
              <span className="muted" style={{ fontSize: "0.73rem" }}>
                Промпты для Midjourney / Flux ({size.width}×{size.height})
              </span>
            </div>
          </div>
          {data?.deepseek_configured ? (
            <span
              className="wab-bento-card__badge"
              style={{
                background: "rgba(74, 222, 128, 0.15)",
                color: "var(--ok)",
                borderColor: "rgba(74, 222, 128, 0.3)",
              }}
            >
              ✓ DeepSeek
            </span>
          ) : (
            <span
              className="wab-bento-card__badge"
              style={{
                background: "rgba(248, 113, 113, 0.15)",
                color: "var(--danger)",
                borderColor: "rgba(248, 113, 113, 0.3)",
              }}
            >
              Ключ не настроен
            </span>
          )}
        </div>

        {/* Quick Style Chips */}
        <div className="wab-ai-chips">
          {AI_QUICK_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              className="wab-ai-chip"
              disabled={!data?.deepseek_configured || promptBusy}
              onClick={() => setBrief(chip.prompt)}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {/* Compact Input Bar with Embedded Animated Icon Button */}
        <div className="wab-ai-input-bar">
          <input
            type="text"
            className="wab-ai-input"
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void onGeneratePrompt();
            }}
            placeholder="Опишите идею баннера (например: Подарок подписки, неоновый бокс...)"
            disabled={!data?.deepseek_configured || promptBusy}
          />
          <button
            type="button"
            className="wab-ai-trigger-btn"
            disabled={!data?.deepseek_configured || promptBusy || !brief.trim()}
            onClick={() => void onGeneratePrompt()}
            title={promptBusy ? "Генерация промпта…" : "Сгенерировать промпт (Enter)"}
          >
            {promptBusy ? <IconRefresh size={17} spinning /> : <IconSparkles size={17} />}
          </button>
        </div>

        {/* Result Code Box */}
        {prompt ? (
          <div className="wab-ai-result-box">
            <div className="wab-ai-result-header">
              <span>Готовый промпт:</span>
              <button
                type="button"
                className="wab-icon-btn wab-icon-btn--sm"
                onClick={copyPromptToClipboard}
                title="Скопировать промпт"
              >
                {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
              </button>
            </div>
            <pre className="wab-ai-result-text">{prompt}</pre>
          </div>
        ) : null}
      </div>
    </div>
  );
}
