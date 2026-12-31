import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  deletePanelAvatar,
  fetchPanelDeepseekApiKey,
  fetchPanelSystemInfo,
  fetchPanelTelegramBotToken,
  importPanelSettings,
  resetPanelSettings,
  testTelegramAdminMessage,
  testTelegramBot,
  uploadPanelAvatar,
  type PanelSettingsPatchPayload,
} from "../api";
import { usePanelSettings } from "../panelSettingsContext";
import type { PanelSettings } from "../panelSettingsTypes";
import { DEFAULT_DECOY_SHOP, DEFAULT_WHITELIST_OFFER_TEXT } from "../panelSettingsTypes";
import { normalizePanelAccessPath, panelAccessPathError } from "../panelAccessPath";
import { invalidatePublicSiteMetaCache } from "../usePublicSiteMeta";
import {
  findSettingById,
  settingDomId,
  PANEL_SETTINGS_SEARCH_CATALOG,
} from "../panelSettingsSearchCatalog";
import { readFileAsDataUrl } from "../avatarCrop";
import AdminModalBackdrop from "./AdminModalBackdrop";
import AvatarCropModal from "./AvatarCropModal";
import SettingsNav from "./panel-settings/SettingsNav";
import BrandTab from "./panel-settings/tabs/BrandTab";
import NavVpnTab from "./panel-settings/tabs/NavVpnTab";
import BotTab from "./panel-settings/tabs/BotTab";
import AiAgentsTab from "./panel-settings/tabs/AiAgentsTab";
import AppearanceTab from "./panel-settings/tabs/AppearanceTab";
import SystemTab from "./panel-settings/tabs/SystemTab";
import type { MsgState, SettingsTabId } from "./panel-settings/types";
import { syncAdminLanguageFromPanelSettings, useAdminI18n } from "../i18n/adminI18n";

function cloneSettings(s: PanelSettings): PanelSettings {
  return JSON.parse(JSON.stringify(s)) as PanelSettings;
}

export default function PanelSettingsModal({
  open,
  onClose,
  onLogout,
  focusSettingId = null,
}: {
  open: boolean;
  onClose: () => void;
  onLogout: () => void;
  focusSettingId?: string | null;
}) {
  const { t } = useAdminI18n();
  const { settings, telegram, deepseek, applyPatch, refresh, avatarUrl } =
    usePanelSettings();
  const [tab, setTab] = useState<SettingsTabId>("brand");
  const [draft, setDraft] = useState<PanelSettings | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<MsgState>(null);
  const [botTokenEdit, setBotTokenEdit] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [tokenRevealBusy, setTokenRevealBusy] = useState(false);
  const [deepseekKeyEdit, setDeepseekKeyEdit] = useState("");
  const [showDeepseekKey, setShowDeepseekKey] = useState(false);
  const [revealedDeepseekKey, setRevealedDeepseekKey] = useState<string | null>(null);
  const [deepseekRevealBusy, setDeepseekRevealBusy] = useState(false);
  const [clearDeepseekKey, setClearDeepseekKey] = useState(false);
  const [botTest, setBotTest] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarCropOpen, setAvatarCropOpen] = useState(false);
  const [avatarCropSrc, setAvatarCropSrc] = useState<string | null>(null);
  const [systemInfo, setSystemInfo] = useState<Record<string, unknown> | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);
  const lastSyncedAtRef = useRef(0);

  const [activeFocusSettingId, setActiveFocusSettingId] = useState<string | null>(focusSettingId);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setActiveFocusSettingId(focusSettingId);
  }, [focusSettingId]);

  const effectiveFocusId = activeFocusSettingId ?? focusSettingId;
  const focusEntry = useMemo(() => findSettingById(effectiveFocusId), [effectiveFocusId]);
  const focusCard = focusEntry?.card ?? null;
  const tabFocusId = focusEntry && tab === focusEntry.tab ? effectiveFocusId : null;
  const tabFocusCard = focusEntry && tab === focusEntry.tab ? focusCard : null;

  useLayoutEffect(() => {
    if (!open || !focusEntry) return;
    setTab(focusEntry.tab);
  }, [open, effectiveFocusId, focusEntry]);

  const filteredSearchEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return PANEL_SETTINGS_SEARCH_CATALOG.filter((entry) => {
      if (entry.title.toLowerCase().includes(q)) return true;
      if (entry.subtitle.toLowerCase().includes(q)) return true;
      return entry.keywords.some((k) => k.toLowerCase().includes(q));
    }).slice(0, 8);
  }, [searchQuery]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    }
    if (searchOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [searchOpen]);

  function handleSelectSearchEntry(entry: (typeof PANEL_SETTINGS_SEARCH_CATALOG)[number]) {
    setTab(entry.tab);
    setActiveFocusSettingId(entry.id);
    setSearchOpen(false);
    setSearchQuery("");
    window.setTimeout(() => {
      const el = document.getElementById(settingDomId(entry.id));
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 120);
  }

  useEffect(() => {
    if (!open) return;
    setMsg(null);
    setBotTest(null);
  }, [tab, open]);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      lastSyncedAtRef.current = 0;
      setAvatarCropOpen(false);
      return;
    }
    if (!settings) return;
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    lastSyncedAtRef.current = settings.updatedAt;
    const cloned = cloneSettings(settings);
    cloned.vpnDisplay = {
      serverOrder: Array.isArray(cloned.vpnDisplay?.serverOrder) ? [...cloned.vpnDisplay.serverOrder] : [],
      entryOrder: Array.isArray(cloned.vpnDisplay?.entryOrder) ? [...cloned.vpnDisplay.entryOrder] : [],
    };
    cloned.panel.subscriptionBanner = {
      ...{
        enabled: false,
        text: "",
        whitelistText: "",
        telegramUrl: "",
        telegramLinkText: "тех. поддержку",
      },
      ...cloned.panel.subscriptionBanner,
    };
    cloned.panel.whitelistOffer = {
      enabled: cloned.panel.whitelistOffer?.enabled === true,
      text: cloned.panel.whitelistOffer?.text?.trim() || DEFAULT_WHITELIST_OFFER_TEXT,
    };
    const prevDecoy = cloned.panel.decoyShop;
    cloned.panel.decoyShop = {
      ...DEFAULT_DECOY_SHOP,
      ...(prevDecoy ?? {}),
      intro:
        Array.isArray(prevDecoy?.intro) && prevDecoy.intro.length > 0
          ? [...prevDecoy.intro]
          : [...DEFAULT_DECOY_SHOP.intro],
      items:
        Array.isArray(prevDecoy?.items) && prevDecoy.items.length > 0
          ? prevDecoy.items.map((i) => ({ ...i }))
          : DEFAULT_DECOY_SHOP.items.map((i) => ({ ...i })),
    };
    cloned.telegram = {
      ...cloned.telegram,
      aiAssistantEnabled: cloned.telegram.aiAssistantEnabled !== false,
      geminiModel: cloned.telegram.geminiModel || "gemini-3.5-flash-lite",
      geminiHttpsProxy: cloned.telegram.geminiHttpsProxy ?? "",
    };
    cloned.aiAgents = {
      deepseekModel: cloned.aiAgents?.deepseekModel || "deepseek-chat",
      deepseekBaseUrl: cloned.aiAgents?.deepseekBaseUrl || "https://api.deepseek.com",
      deepseekPrompt: cloned.aiAgents?.deepseekPrompt || "",
    };
    setDraft(cloned);
    setDirty(false);
    setBotTokenEdit("");
    setShowToken(false);
    setRevealedToken(null);
    setDeepseekKeyEdit("");
    setClearDeepseekKey(false);
    setShowDeepseekKey(false);
    setRevealedDeepseekKey(null);
    setBotTest(null);
    setAvatarPreview(null);
    setTab(focusEntry?.tab ?? "brand");
    setMsg(null);
  }, [open, settings, focusEntry]);

  useEffect(() => {
    if (open && tab === "system") {
      void fetchPanelSystemInfo().then(setSystemInfo).catch(() => setSystemInfo(null));
    }
  }, [open, tab]);

  function patchDraft(fn: (d: PanelSettings) => PanelSettings) {
    setDraft((prev) => {
      if (!prev) return prev;
      setDirty(true);
      return fn(prev);
    });
  }

  function requestClose() {
    if (dirty && !window.confirm(t("Есть несохранённые изменения. Закрыть без сохранения?"))) return;
    syncAdminLanguageFromPanelSettings(settings?.ui?.language ?? "ru");
    onClose();
  }

  async function save(closeAfter: boolean) {
    if (!draft) return;
    if (!draft.panel.title.trim()) {
      setMsg({ type: "err", text: t("Название панели не может быть пустым.") });
      return;
    }
    const accessPathErr = panelAccessPathError(normalizePanelAccessPath(draft.security.panelAccessPath ?? ""));
    if (accessPathErr) {
      setMsg({ type: "err", text: accessPathErr });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const payload: PanelSettingsPatchPayload = {
        settings: draft,
      };
      if (botTokenEdit.trim()) payload.botToken = botTokenEdit.trim();
      if (clearDeepseekKey) payload.clearDeepseekApiKey = true;
      else if (deepseekKeyEdit.trim()) payload.deepseekApiKey = deepseekKeyEdit.trim();
      const r = await applyPatch(payload);
      invalidatePublicSiteMetaCache();
      lastSyncedAtRef.current = r.settings.updatedAt;
      setDirty(false);
      setBotTokenEdit("");
      setDeepseekKeyEdit("");
      setClearDeepseekKey(false);
      setShowDeepseekKey(false);
      setRevealedDeepseekKey(null);
      setMsg({ type: "ok", text: t("Настройки сохранены.") });
      if (closeAfter) onClose();
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  }

  function openAvatarCrop(src?: string | null) {
    setAvatarCropSrc(src ?? avatarPreview ?? avatarUrl ?? null);
    setAvatarCropOpen(true);
  }

  async function onAvatarCropSave(dataUrl: string, mime: string) {
    setBusy(true);
    try {
      setAvatarPreview(dataUrl);
      const uploaded = await uploadPanelAvatar(dataUrl, mime);
      setDraft((d) =>
        d
          ? {
              ...d,
              panel: { ...d.panel, avatarPath: uploaded.settings.panel.avatarPath },
              updatedAt: uploaded.settings.updatedAt,
            }
          : d,
      );
      await refresh();
      setAvatarCropOpen(false);
      setMsg({ type: "ok", text: "Аватарка обновлена." });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function onAvatarFile(file: File | null) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setMsg({ type: "err", text: "Исходный файл больше 5 МБ." });
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setAvatarCropSrc(dataUrl);
      setAvatarCropOpen(true);
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    }
  }

  async function toggleShowBotToken() {
    if (showToken) {
      setShowToken(false);
      setRevealedToken(null);
      return;
    }
    if (botTokenEdit.trim()) {
      setShowToken(true);
      return;
    }
    if (!telegram?.botTokenConfigured) return;
    setTokenRevealBusy(true);
    try {
      const { botToken } = await fetchPanelTelegramBotToken();
      setRevealedToken(botToken);
      setShowToken(true);
    } catch (e) {
      setMsg({ type: "err", text: `Не удалось получить токен: ${String(e)}` });
    } finally {
      setTokenRevealBusy(false);
    }
  }

  async function toggleShowDeepseekKey() {
    if (showDeepseekKey) {
      setShowDeepseekKey(false);
      setRevealedDeepseekKey(null);
      return;
    }
    if (deepseekKeyEdit.trim()) {
      setShowDeepseekKey(true);
      return;
    }
    if (!deepseek?.apiKeyConfigured || clearDeepseekKey) return;
    setDeepseekRevealBusy(true);
    try {
      const { deepseekApiKey } = await fetchPanelDeepseekApiKey();
      setRevealedDeepseekKey(deepseekApiKey);
      setShowDeepseekKey(true);
    } catch (e) {
      setMsg({ type: "err", text: `Не удалось получить DeepSeek API key: ${String(e)}` });
    } finally {
      setDeepseekRevealBusy(false);
    }
  }

  if (!open || !draft) return null;

  const avatarDisplaySrc = avatarPreview ?? avatarUrl ?? null;
  const footerMeta = dirty
    ? "Есть несохранённые изменения"
    : msg?.type === "ok"
      ? msg.text
      : msg?.type === "err"
        ? msg.text
        : "Все изменения сохранены";

  return (
    <>
      <AdminModalBackdrop className="panel-settings-backdrop" onClose={requestClose}>
        <div className="modal panel-settings-modal macos-window">
          {/* Window Titlebar */}
          <header className="macos-titlebar panel-settings-head">
            <div className="window-title">
              <span>{t("Настройки")}</span>
              <span className="window-title-bullet">•</span>
              <strong>{draft.panel.title || t("Панель управления")}</strong>
            </div>

            <div className="macos-titlebar-right">
              <div className="macos-search-field-wrap" ref={searchContainerRef}>
                <div className="macos-search-field">
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    aria-hidden
                  >
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.35-4.35" />
                  </svg>
                  <input
                    type="text"
                    className="macos-search-input"
                    placeholder={t("Поиск настроек")}
                    value={searchQuery}
                    onFocus={() => setSearchOpen(true)}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setSearchOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setSearchOpen(false);
                      } else if (e.key === "Enter" && filteredSearchEntries.length > 0) {
                        handleSelectSearchEntry(filteredSearchEntries[0]);
                      }
                    }}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      className="macos-search-clear"
                      onClick={() => {
                        setSearchQuery("");
                        setSearchOpen(false);
                      }}
                      aria-label={t("Очистить поиск")}
                    >
                      ×
                    </button>
                  ) : null}
                </div>

                {searchOpen && filteredSearchEntries.length > 0 ? (
                  <div className="macos-spotlight-dropdown" role="listbox">
                    {filteredSearchEntries.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="macos-spotlight-item"
                        onClick={() => handleSelectSearchEntry(item)}
                      >
                        <div className="macos-spotlight-item__title">{t(item.title)}</div>
                        <div className="macos-spotlight-item__subtitle">{t(item.subtitle)}</div>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                className="ghost modal-close macos-close-btn"
                onClick={requestClose}
                aria-label={t("Закрыть")}
              >
                ×
              </button>
            </div>
          </header>

          <div className="panel-settings-shell">
            <SettingsNav tab={tab} onChange={setTab} />

            <div className="modal-body panel-settings-body">
              {msg ? <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`}>{msg.text}</div> : null}

              {tab === "brand" ? (
                <BrandTab
                  draft={draft}
                  patchDraft={patchDraft}
                  busy={busy}
                  avatarDisplaySrc={avatarDisplaySrc}
                  avatarInputRef={avatarInputRef}
                  focusSettingId={tabFocusId}
                  focusCard={tabFocusCard}
                  onOpenAvatarCrop={() => openAvatarCrop()}
                  onAvatarFile={(f) => void onAvatarFile(f)}
                  onDeleteAvatar={() => {
                    void (async () => {
                      setBusy(true);
                      try {
                        await deletePanelAvatar();
                        await refresh();
                        setAvatarPreview(null);
                        setMsg({ type: "ok", text: t("Аватарка удалена.") });
                      } catch (e) {
                        setMsg({ type: "err", text: String(e) });
                      } finally {
                        setBusy(false);
                      }
                    })();
                  }}
                />
              ) : null}

              {tab === "navVpn" ? (
                <NavVpnTab
                  draft={draft}
                  patchDraft={patchDraft}
                  focusSettingId={tabFocusId}
                  focusCard={tabFocusCard}
                />
              ) : null}

              {tab === "bot" ? (
                <BotTab
                  draft={draft}
                  patchDraft={patchDraft}
                  telegram={telegram}
                  busy={busy}
                  botTokenEdit={botTokenEdit}
                  setBotTokenEdit={setBotTokenEdit}
                  showToken={showToken}
                  revealedToken={revealedToken}
                  tokenRevealBusy={tokenRevealBusy}
                  onToggleShowToken={() => void toggleShowBotToken()}
                  setDirty={setDirty}
                  setMsg={setMsg}
                  botTest={botTest}
                  focusSettingId={tabFocusId}
                  focusCard={tabFocusCard}
                  onTestBot={() => {
                    void (async () => {
                      setBusy(true);
                      setBotTest(null);
                      try {
                        const r = await testTelegramBot(botTokenEdit.trim() || undefined);
                        if (r.ok) {
                          const name = r.username ? `@${r.username}` : r.name ?? "бот";
                          setBotTest({ type: "ok", text: t("Бот подключён. {name} — всё в порядке.", { name }) });
                        } else {
                          setBotTest({
                            type: "err",
                            text: r.error ?? r.message ?? t("Ошибка подключения к Telegram."),
                          });
                        }
                      } catch (e) {
                        setBotTest({ type: "err", text: String(e) });
                      } finally {
                        setBusy(false);
                      }
                    })();
                  }}
                  onTestMessage={() => {
                    void (async () => {
                      setBusy(true);
                      try {
                        await save(false);
                        const r = await testTelegramAdminMessage();
                        setMsg(
                          r.ok
                            ? { type: "ok", text: t("Тестовое сообщение отправлено.") }
                            : { type: "err", text: r.error ?? t("Ошибка") },
                        );
                      } catch (e) {
                        setMsg({ type: "err", text: String(e) });
                      } finally {
                        setBusy(false);
                      }
                    })();
                  }}
                />
              ) : null}

              {tab === "aiAgents" ? (
                <AiAgentsTab
                  draft={draft}
                  patchDraft={patchDraft}
                  deepseekConfigured={Boolean(deepseek?.apiKeyConfigured)}
                  deepseekMasked={deepseek?.apiKeyMasked ?? ""}
                  deepseekKeyEdit={deepseekKeyEdit}
                  setDeepseekKeyEdit={setDeepseekKeyEdit}
                  showDeepseekKey={showDeepseekKey}
                  revealedDeepseekKey={revealedDeepseekKey}
                  deepseekRevealBusy={deepseekRevealBusy}
                  clearDeepseekKey={clearDeepseekKey}
                  setClearDeepseekKey={setClearDeepseekKey}
                  onToggleShowDeepseek={toggleShowDeepseekKey}
                  setDirty={setDirty}
                  setMsg={setMsg}
                  busy={busy}
                  focusSettingId={tabFocusId}
                />
              ) : null}

              {tab === "appearance" ? (
                <AppearanceTab
                  draft={draft}
                  patchDraft={patchDraft}
                  focusSettingId={tabFocusId}
                />
              ) : null}

              {tab === "system" ? (
                <SystemTab
                  draft={draft}
                  patchDraft={patchDraft}
                  busy={busy}
                  systemInfo={systemInfo}
                  setMsg={setMsg}
                  setDirty={setDirty}
                  setBusy={setBusy}
                  focusSettingId={tabFocusId}
                  onImport={async (parsed) => {
                    await importPanelSettings(parsed);
                    await refresh();
                  }}
                  onReset={async () => {
                    await resetPanelSettings();
                    await refresh();
                  }}
                  onPasswordChanged={() => {
                    onClose();
                    onLogout();
                    window.location.assign("/login");
                  }}
                />
              ) : null}
            </div>
          </div>

          <footer className="macos-footer panel-settings-footer">
            <div
              className={`panel-settings-footer__meta ${
                dirty
                  ? "is-dirty"
                  : msg?.type === "err"
                    ? "is-err"
                    : msg?.type === "ok"
                      ? "is-ok"
                      : "is-synced"
              }`}
            >
              <span className="status-dot-indicator" aria-hidden />
              <span>{footerMeta}</span>
            </div>
            <div className="panel-settings-footer__actions">
              <button
                type="button"
                className="btn-apple-pill btn-apple-pill--secondary"
                disabled={busy}
                onClick={requestClose}
              >
                {t("Отменить")}
              </button>
              <button
                type="button"
                className="btn-apple-done"
                disabled={busy || !dirty}
                onClick={() => void save(false)}
              >
                {busy ? t("Сохранение...") : t("Готово")}
              </button>
            </div>
          </footer>
        </div>
      </AdminModalBackdrop>
      <AvatarCropModal
        open={avatarCropOpen}
        initialSrc={avatarCropSrc}
        busy={busy}
        onClose={() => {
          if (!busy) setAvatarCropOpen(false);
        }}
        onSave={onAvatarCropSave}
      />
    </>
  );
}
