import { useState } from "react";
import type {
  ConfigVaultUrlPreviewItem,
  SubscriptionUserInfoDto,
  VlessCheckStatusDto,
} from "../api";
import { parseVaultErr } from "../lib/vaultUtils";

export type VaultLinkImportStep = "url" | "loading" | "select";
export type VaultLinkCheckResult = {
  status: VlessCheckStatusDto;
  latency_ms: number | null;
  error?: string | null;
};

function looksLikeSubscriptionBody(value: string): boolean {
  const t = value.trim();
  if (!t) return false;
  if (/^(vless|trojan|hysteria2?):\/\//im.test(t)) return true;
  if (t.length > 80 && !/^https?:\/\//i.test(t) && /^[A-Za-z0-9+/=\s_-]+$/.test(t)) return true;
  return false;
}

export function buildSelectedLinkImportPayload(
  sourceItems: ConfigVaultUrlPreviewItem[],
  selectedIds: Set<string>,
): { uris: string[]; names: Record<string, string>; selectedItems: ConfigVaultUrlPreviewItem[] } | null {
  const selectedItems = sourceItems.filter((x) => selectedIds.has(x.id));
  const uris = selectedItems.map((x) => x.uri);
  if (uris.length === 0) return null;
  const names: Record<string, string> = {};
  for (const it of selectedItems) {
    if (it.display_name) {
      names[it.uri] = it.display_name;
      const noHash = it.uri.includes("#") ? it.uri.slice(0, it.uri.indexOf("#")) : it.uri;
      names[noHash] = it.display_name;
      try {
        names[decodeURIComponent(it.uri)] = it.display_name;
        names[decodeURIComponent(noHash)] = it.display_name;
      } catch {
        /* ignore */
      }
    }
  }
  return { uris, names, selectedItems };
}

export function useVaultLinkImport(opts: {
  defaultGroupName: string;
  hostGroupPrefix: string;
  previewFn: (body: { url?: string; text?: string }) => Promise<{
    items?: ConfigVaultUrlPreviewItem[];
    user_info?: SubscriptionUserInfoDto | null;
  }>;
  checkPreviewFn: (uris: string[]) => Promise<{
    results?: Record<string, VaultLinkCheckResult>;
  }>;
  showToast: (type: "ok" | "err", text: string) => void;
}) {
  const { defaultGroupName, hostGroupPrefix, previewFn, checkPreviewFn, showToast } = opts;

  const [linkImportOpen, setLinkImportOpen] = useState(false);
  const [linkImportStep, setLinkImportStep] = useState<VaultLinkImportStep>("url");
  const [linkImportUrl, setLinkImportUrl] = useState("");
  const [linkImportText, setLinkImportText] = useState("");
  const [linkImportCreateGroup, setLinkImportCreateGroup] = useState(true);
  const [linkImportGroupName, setLinkImportGroupName] = useState("");
  const [linkImportNotifyOnExpiry, setLinkImportNotifyOnExpiry] = useState(false);
  const [linkImportExpiryNotifyDate, setLinkImportExpiryNotifyDate] = useState("");
  const [linkImportWhitelistOnly, setLinkImportWhitelistOnly] = useState(false);
  const [linkImportUserInfo, setLinkImportUserInfo] = useState<SubscriptionUserInfoDto | null>(null);
  const [linkImportItems, setLinkImportItems] = useState<ConfigVaultUrlPreviewItem[]>([]);
  const [linkImportSelected, setLinkImportSelected] = useState<Set<string>>(() => new Set());
  const [linkImportCheckResults, setLinkImportCheckResults] = useState<Record<string, VaultLinkCheckResult>>({});
  const [linkImportChecking, setLinkImportChecking] = useState(false);
  const [linkImportError, setLinkImportError] = useState<string | null>(null);

  function resetLinkImport() {
    setLinkImportStep("url");
    setLinkImportUrl("");
    setLinkImportText("");
    setLinkImportCreateGroup(true);
    setLinkImportGroupName("");
    setLinkImportNotifyOnExpiry(false);
    setLinkImportExpiryNotifyDate("");
    setLinkImportWhitelistOnly(false);
    setLinkImportUserInfo(null);
    setLinkImportItems([]);
    setLinkImportSelected(new Set());
    setLinkImportCheckResults({});
    setLinkImportChecking(false);
    setLinkImportError(null);
  }

  function openLinkImport() {
    resetLinkImport();
    setLinkImportOpen(true);
  }

  async function applyLinkImportPreview(body: { url?: string; text?: string }) {
    setLinkImportError(null);
    setLinkImportStep("loading");
    try {
      const r = await previewFn(body);
      const items = r.items ?? [];
      const selected = new Set(items.filter((x) => !x.already_exists).map((x) => x.id));
      setLinkImportItems(items);
      setLinkImportSelected(selected);
      setLinkImportCheckResults({});
      setLinkImportUserInfo(r.user_info ?? null);
      if (r.user_info?.expire) {
        const d = new Date(r.user_info.expire).toISOString().slice(0, 10);
        setLinkImportExpiryNotifyDate(d);
        setLinkImportNotifyOnExpiry(true);
      }
      if (!linkImportGroupName.trim()) {
        let suggested = defaultGroupName;
        if (body.url) {
          try {
            const u = new URL(body.url);
            suggested = `${hostGroupPrefix} (${u.hostname})`;
          } catch {
            suggested = `${hostGroupPrefix} ${new Date().toLocaleDateString("ru-RU")}`;
          }
        }
        setLinkImportGroupName(suggested);
      }
      setLinkImportStep("select");
    } catch (e) {
      setLinkImportError(parseVaultErr(e));
      setLinkImportStep("url");
    }
  }

  async function handleLinkImportPreview() {
    const url = linkImportUrl.trim();
    const text = linkImportText.trim();
    if (text) {
      await applyLinkImportPreview({ text, url: url || undefined });
      return;
    }
    if (!url) {
      setLinkImportError("Вставьте ссылку на подписку или содержимое ответа");
      return;
    }
    if (looksLikeSubscriptionBody(url)) {
      await applyLinkImportPreview({ text: url });
      return;
    }
    await applyLinkImportPreview({ url });
  }

  function toggleLinkImportItem(id: string, enabled: boolean) {
    setLinkImportSelected((prev) => {
      const next = new Set(prev);
      if (enabled) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function selectAllLinkImport(onlyNew: boolean) {
    setLinkImportSelected(
      new Set(
        linkImportItems.filter((x) => (onlyNew ? !x.already_exists : true)).map((x) => x.id),
      ),
    );
  }

  async function handleCheckPreviewKazan() {
    if (linkImportItems.length === 0 || linkImportChecking) return;
    setLinkImportChecking(true);
    try {
      const uris = linkImportItems.map((x) => x.uri);
      const res = await checkPreviewFn(uris);
      setLinkImportCheckResults(res.results || {});
      const resultsArr = Object.values(res.results || {});
      const okCount = resultsArr.filter((r) => r.status === "available").length;
      showToast(
        "ok",
        `Проверка через 🇷🇺 РУ-зонд: доступно ${okCount}/${resultsArr.length}`,
      );
    } catch (e) {
      showToast("err", `Ошибка проверки через зонд: ${parseVaultErr(e)}`);
    } finally {
      setLinkImportChecking(false);
    }
  }

  function handleLinkItemNameChange(id: string, newName: string) {
    const trimmed = newName.trim();
    setLinkImportItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        let nextUri = it.uri;
        if (trimmed) {
          const hash = `#${encodeURIComponent(trimmed)}`;
          const idx = nextUri.indexOf("#");
          nextUri = idx >= 0 ? nextUri.slice(0, idx) + hash : nextUri + hash;
        }
        return { ...it, display_name: trimmed || it.display_name, uri: nextUri };
      }),
    );
  }

  return {
    linkImportOpen,
    setLinkImportOpen,
    linkImportStep,
    setLinkImportStep,
    linkImportUrl,
    setLinkImportUrl,
    linkImportText,
    setLinkImportText,
    linkImportCreateGroup,
    setLinkImportCreateGroup,
    linkImportGroupName,
    setLinkImportGroupName,
    linkImportNotifyOnExpiry,
    setLinkImportNotifyOnExpiry,
    linkImportExpiryNotifyDate,
    setLinkImportExpiryNotifyDate,
    linkImportWhitelistOnly,
    setLinkImportWhitelistOnly,
    linkImportUserInfo,
    linkImportItems,
    setLinkImportItems,
    linkImportSelected,
    setLinkImportSelected,
    linkImportCheckResults,
    setLinkImportCheckResults,
    linkImportChecking,
    linkImportError,
    setLinkImportError,
    resetLinkImport,
    openLinkImport,
    handleLinkImportPreview,
    toggleLinkImportItem,
    selectAllLinkImport,
    handleCheckPreviewKazan,
    handleLinkItemNameChange,
  };
}
