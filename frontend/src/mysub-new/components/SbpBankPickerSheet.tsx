import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { loadSbpBanks, type SbpBankDto } from "../../api";
import { openExternalUrl } from "../../lib/openExternalUrl";
import { useWebAppI18n } from "../../i18n/webappI18n";

type ViewportBox = { top: number; height: number };

/** Видимая область над клавиатурой: WebView Telegram не всегда сжимает layout viewport. */
function useVisualViewportBox(active: boolean): ViewportBox | null {
  const [box, setBox] = useState<ViewportBox | null>(null);
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!active || !vv) {
      setBox(null);
      return;
    }
    const update = () => setBox({ top: Math.max(0, vv.offsetTop), height: Math.round(vv.height) });
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [active]);
  return box;
}

const SBP_LAST_BANK_KEY = "mn_sbp_last_bank";

export const POPULAR_SBP_BANKS: Array<{ label: string; schema: string; match: RegExp }> = [
  { label: "Т-Банк", schema: "bank100000000004", match: /т-банк|тинькофф|t-bank|tinkoff/i },
  { label: "Сбер", schema: "bank100000000111", match: /сбер|sber/i },
  { label: "Альфа", schema: "bank100000000008", match: /альфа|alfa/i },
  { label: "ВТБ", schema: "bank100000000005", match: /втб|vtb/i },
  { label: "Озон", schema: "bank100000000273", match: /озон|ozon/i },
];

export function readLastSbpBankSchema(): string {
  try {
    return window.localStorage.getItem(SBP_LAST_BANK_KEY) ?? "";
  } catch {
    return "";
  }
}

export function storeLastSbpBankSchema(schema: string): void {
  try {
    window.localStorage.setItem(SBP_LAST_BANK_KEY, schema);
  } catch {
    /* приватный режим WebView */
  }
}

type Props = {
  open: boolean;
  phone?: string;
  amount?: number;
  onClose: () => void;
};

export function sbpOpenBridgeUrl(bank: Pick<SbpBankDto, "schema">, phone?: string, amount?: number): string {
  const qs = new URLSearchParams({ bank: bank.schema.trim() });
  if (phone) qs.set("phone", phone);
  if (typeof amount === "number" && Number.isFinite(amount) && amount > 0) {
    qs.set("amount", String(Math.round(amount * 100) / 100));
  }
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/api/mysub/sbp-open?${qs.toString()}`;
}

/** WebView Telegram падает на bankXXX:// и intent:// — открываем https-мост во внешнем браузере. */
function openBankApp(bank: SbpBankDto, phone?: string, amount?: number): void {
  const schema = bank.schema.trim();
  if (!schema) return;
  storeLastSbpBankSchema(schema);
  if (phone) void navigator.clipboard?.writeText(phone).catch(() => undefined);
  openExternalUrl(sbpOpenBridgeUrl(bank, phone, amount));
}

export default function SbpBankPickerSheet({ open, phone, amount, onClose }: Props) {
  const { t } = useWebAppI18n();
  const [banks, setBanks] = useState<SbpBankDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [lastBankSchema, setLastBankSchema] = useState<string>(() => readLastSbpBankSchema());

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setErr(null);
    void loadSbpBanks()
      .then((r) => {
        setBanks(r.banks);
        if (r.banks.length === 0) setErr(t("Не удалось загрузить список банков."));
      })
      .catch((e) => setErr(String(e)))
      .finally(() => setLoading(false));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const viewport = useVisualViewportBox(open);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle ? banks.filter((b) => b.name.toLowerCase().includes(needle)) : banks;
    if (!lastBankSchema || needle) return list;
    const idx = list.findIndex((b) => b.schema === lastBankSchema);
    if (idx <= 0) return list;
    return [list[idx]!, ...list.slice(0, idx), ...list.slice(idx + 1)];
  }, [banks, q, lastBankSchema]);

  const quickChips = useMemo(() => {
    return POPULAR_SBP_BANKS.map((p) => {
      const found = banks.find((b) => b.schema === p.schema || p.match.test(b.name));
      return {
        label: p.label,
        bank: found ?? { id: p.schema, name: p.label, schema: p.schema, logoUrl: "", packageName: "" },
      };
    });
  }, [banks]);

  const pickBank = (bank: SbpBankDto) => {
    setLastBankSchema(bank.schema.trim());
    openBankApp(bank, phone, amount);
    onClose();
  };

  if (!open || typeof document === "undefined") return null;

  const sheetStyle = viewport
    ? ({ top: `${viewport.top}px`, height: `${viewport.height}px`, bottom: "auto" } as CSSProperties)
    : undefined;

  return createPortal(
    <div className="mn-sbp-sheet" role="dialog" aria-modal="true" aria-label={t("Выбор банка")} style={sheetStyle}>
      <button type="button" className="mn-sbp-sheet__backdrop" aria-label={t("Закрыть")} onClick={onClose} />
      <div className="mn-sbp-sheet__panel">
        <div className="mn-sbp-sheet__head">
          <div>
            <h3 className="mn-sbp-sheet__title">{t("Выберите банк")}</h3>
            <p className="mn-sbp-sheet__sub">{t("Откроется приложение банка для перевода по номеру")}</p>
          </div>
          <button type="button" className="mn-sbp-sheet__close" aria-label={t("Закрыть")} onClick={onClose}>
            ×
          </button>
        </div>
        <div className="mn-sbp-sheet__search">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("Поиск банка…")}
            autoComplete="off"
            enterKeyHint="search"
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </div>
        <div className="mn-sbp-sheet__chips" aria-label={t("Популярные банки")}>
          {quickChips.map(({ label, bank }) => (
            <button
              key={label}
              type="button"
              className={`mn-sbp-sheet__chip${lastBankSchema === bank.schema ? " is-last" : ""}`}
              onClick={() => pickBank(bank)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="mn-sbp-sheet__list" role="list">
          {loading ? <p className="mn-sbp-sheet__empty">{t("Загрузка банков…")}</p> : null}
          {!loading && err ? <p className="mn-sbp-sheet__empty">{err}</p> : null}
          {!loading && !err && filtered.length === 0 ? (
            <p className="mn-sbp-sheet__empty">{t("Ничего не найдено")}</p>
          ) : null}
          {filtered.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`mn-sbp-sheet__bank${lastBankSchema === b.schema ? " is-last" : ""}`}
              role="listitem"
              onClick={() => pickBank(b)}
            >
              {b.logoUrl ? (
                <img className="mn-sbp-sheet__logo" src={b.logoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
              ) : (
                <span className="mn-sbp-sheet__logo mn-sbp-sheet__logo--fallback" aria-hidden>
                  {b.name.trim()[0]?.toUpperCase() ?? "Б"}
                </span>
              )}
              <span className="mn-sbp-sheet__name">{b.name}</span>
              <span className="mn-sbp-sheet__chevron" aria-hidden>
                →
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.querySelector(".mn-app") ?? document.body,
  );
}
