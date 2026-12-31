import { useEffect, useMemo, useRef, useState } from "react";
import { useAdminI18n } from "../i18n/adminI18n";
import AdminModalBackdrop from "./AdminModalBackdrop";
import {
  SUBSCRIPTION_FINGERPRINTS,
  SUBSCRIPTION_SNI_PRESETS,
  SUBSCRIPTION_XHTTP_MODES,
  fetchSubscriptionSettingGenerators,
  fetchVlessAuthGenerator,
  checkServerSubscriptionSettings,
  loadServerSubscriptionSettings,
  previewServerSubscriptionSettings,
  resetServerSubscriptionSettings,
  saveServerSubscriptionSettings,
  syncServerSubscriptionSettings,
  type ServerDto,
  type ServerSubscriptionSettingsDto,
  type ServerSubscriptionSettingsVlessDto,
  type SubscriptionCheckItemDto,
} from "../api";
import RealitySniScanner from "./RealitySniScanner";
import Spinner from "./Spinner";
import { ServerSubClientTab, ServerSubPreviewTab } from "./server/ServerSubClientAndPreviewTabs";
import { FormRow, Seg, SwitchRow } from "./server/ServerSubFormControls";
import {
  MUX_DEFAULTS,
  SUB_TABS,
  SUB_TAB_STORAGE_KEY,
  authModeLabel,
  buildLocalOutcomeLines,
  defaultVlessBlock,
  ensureSettingsVless,
  maskSecret,
  parseApiErrors,
  readStoredTab,
  resolveLocalEncryption,
  sniPresetValue,
  syncLocalVless,
  tabForField,
  validateSettings,
  type FieldErrors,
  type SubTab,
} from "./server/serverSubscriptionSettingsHelpers";

type Props = {
  server: ServerDto;
  onClose: () => void;
  onSaved: (server: ServerDto) => void;
  onToast: (type: "ok" | "err", text: string) => void;
};

export default function ServerSubscriptionSettingsPanel({ server, onClose, onSaved, onToast }: Props) {
  const { t } = useAdminI18n();
  const [settings, setSettings] = useState<ServerSubscriptionSettingsDto | null>(null);
  const [savedJson, setSavedJson] = useState("");
  const [custom, setCustom] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [previewJson, setPreviewJson] = useState("");
  const [previewUri, setPreviewUri] = useState("");
  const [previewFor, setPreviewFor] = useState("");
  const [checklist, setChecklist] = useState<SubscriptionCheckItemDto[]>([]);
  const [outcomeLines, setOutcomeLines] = useState<string[]>([]);
  const [sniPreset, setSniPreset] = useState("www.microsoft.com");
  const [showPublicKey, setShowPublicKey] = useState(false);
  const [showPrivateKey, setShowPrivateKey] = useState(false);
  const [tab, setTabState] = useState<SubTab>(readStoredTab);
  const [sniScanOpen, setSniScanOpen] = useState(false);
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  function setTab(next: SubTab) {
    setTabState(next);
    try {
      localStorage.setItem(SUB_TAB_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }

  function showErrors(map: FieldErrors) {
    setErrors(map);
    const first = SUB_TABS.find((t) => Object.keys(map).some((f) => tabForField(f) === t.id));
    if (first) setTab(first.id);
  }

  const errorCounts = useMemo(() => {
    const counts: Partial<Record<SubTab, number>> = {};
    for (const f of Object.keys(errors)) {
      const t = tabForField(f);
      counts[t] = (counts[t] ?? 0) + 1;
    }
    return counts;
  }, [errors]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const r = await loadServerSubscriptionSettings(server.id);
        if (cancelled) return;
        const next = ensureSettingsVless(r.settings);
        setSettings(next);
        setSavedJson(JSON.stringify(next));
        setCustom(r.custom);
        setSniPreset(sniPresetValue(next.reality.server_name));
        setErrors({});
        setPreviewJson("");
        setPreviewUri("");
        setChecklist([]);
        setOutcomeLines([]);
      } catch (e) {
        if (!cancelled) onToastRef.current("err", String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [server.id]);

  useEffect(() => {
    if (!loading && settings && tab === "preview" && !previewFor) void runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  const dirty = useMemo(() => {
    if (!settings || !savedJson) return false;
    return JSON.stringify(settings) !== savedJson;
  }, [settings, savedJson]);

  const err = (field: string) => errors[field];

  function patchSettings(patch: Partial<ServerSubscriptionSettingsDto>) {
    setSettings((s) => (s ? syncLocalVless({ ...s, ...patch }) : s));
  }

  function patchVless(patch: Partial<ServerSubscriptionSettingsVlessDto>) {
    setSettings((s) => {
      if (!s) return s;
      const baseVless = s.vless ?? defaultVlessBlock(s.flow);
      const vless = { ...baseVless, ...patch, flow: s.flow };
      const encryption = (patch.encrypt_value ?? patch.encryption ?? resolveLocalEncryption(vless, "none")).trim() || "none";
      return syncLocalVless({
        ...s,
        vless: { ...vless, encryption },
        encryption,
      });
    });
  }

  function applyVlessAuthPair(pair: {
    auth_mode: "x25519" | "ml-kem-768";
    encrypt_value: string;
    decrypt_value: string;
    encryption: string;
  }) {
    const pq = pair.encryption.startsWith("mlkem");
    setSettings((s) => {
      if (!s) return s;
      const baseVless = s.vless ?? defaultVlessBlock(s.flow);
      const vless = {
        ...baseVless,
        auth_mode: pair.auth_mode,
        encrypt_value: pair.encrypt_value,
        decrypt_value: pair.decrypt_value,
        encryption: pair.encryption,
        flow: pq ? "" : s.flow,
      };
      return syncLocalVless({
        ...s,
        flow: pq ? "" : s.flow,
        vless,
        encryption: pair.encryption,
      });
    });
  }

  function runClientValidation(): boolean {
    if (!settings) return false;
    const map = validateSettings(settings);
    showErrors(map);
    const keys = Object.keys(map);
    if (keys.length > 0) {
      onToastRef.current("err", map[keys[0]!] ?? t("Исправьте ошибки в форме."));
    }
    return keys.length === 0;
  }

  const liveOutcome = useMemo(() => {
    if (!settings) return [];
    return buildLocalOutcomeLines(settings, server.host);
  }, [settings, server.host]);

  async function runCheck() {
    if (!settings) return;
    setBusy(true);
    try {
      const r = await checkServerSubscriptionSettings(server.id, settings);
      setChecklist(r.checklist);
      setOutcomeLines(r.outcome);
      const map: FieldErrors = {};
      for (const e of r.validation_errors) map[e.field] = e.message;
      setErrors(map);
      if (r.ok) onToastRef.current("ok", t("Проверка пройдена — настройки готовы к сохранению."));
      else onToastRef.current("err", t("Есть ошибки в настройках — см. список проверки."));
    } catch (e) {
      onToastRef.current("err", String(e));
    } finally {
      setBusy(false);
    }
  }

  async function runPreview() {
    if (!settings) return;
    if (!runClientValidation()) {
      return;
    }
    setBusy(true);
    try {
      const r = await previewServerSubscriptionSettings(server.id, settings, { testLabel: true });
      setPreviewFor(JSON.stringify(settings));
      setPreviewJson(JSON.stringify(r.json, null, 2));
      setPreviewUri(r.vless_uri);
      setChecklist(r.checklist ?? []);
      setOutcomeLines(r.outcome ?? []);
      setErrors({});
    } catch (e) {
      const map = parseApiErrors(String(e));
      if (map) showErrors(map);
      else onToast("err", String(e));
    } finally {
      setBusy(false);
    }
  }

  function openTab(next: SubTab) {
    setTab(next);
    if (next === "preview" && !busy && previewFor !== JSON.stringify(settings)) void runPreview();
  }

  async function persistSettings() {
    if (!settings) return false;
    if (!runClientValidation()) {
      return false;
    }
    setBusy(true);
    try {
      const r = await saveServerSubscriptionSettings(server.id, settings);
      const next = ensureSettingsVless(r.settings);
      setSettings(next);
      setSavedJson(JSON.stringify(next));
      setCustom(true);
      onSaved(r.server);
      if (r.server_apply?.ok) {
        const pushed = r.server_apply.pushed?.length ? ` · ${r.server_apply.pushed.join(", ")}` : "";
        const fw = r.server_apply.firewall;
        const fwMsg =
          fw && !fw.opened
            ? ` ${t("Внимание:")} ${fw.detail}${fw.manual_command ? ` (${fw.manual_command})` : ""}`
            : fw?.opened
              ? ` ${t("Firewall: порт {port}/tcp открыт.", { port: r.server_apply.applied_port ?? settings.vless_port })}`
              : "";
        onToast(
          "ok",
          `${t("Применено на сервере")}${r.server_apply.applied_port ? ` (${t("порт {port}", { port: r.server_apply.applied_port })})` : ""}${pushed}.${fwMsg} ${t("Обновите подписку в клиенте.")}`,
        );
      } else if (r.server_apply) {
        onToast(
          "err",
          t("{detail} Настройки сохранены в панели, но сервер не обновлён — нажмите «Из конфига» и сохраните снова.", {
            detail: r.server_apply.detail,
          }),
        );
      } else {
        onToast(
          "ok",
          t("Настройки подписки для сервера {name} сохранены.", { name: server.name || server.host }),
        );
      }
      return true;
    } catch (e) {
      const map = parseApiErrors(String(e));
      if (map) showErrors(map);
      else onToast("err", String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    if (!window.confirm(t("Сбросить настройки подписки к значениям по умолчанию (из конфига сервера)?"))) return;
    setBusy(true);
    try {
      const r = await resetServerSubscriptionSettings(server.id);
      setSettings(ensureSettingsVless(r.settings));
      setSavedJson(JSON.stringify(ensureSettingsVless(r.settings)));
      setCustom(false);
      setSniPreset(sniPresetValue(r.settings.reality.server_name));
      onSaved(r.server);
      setPreviewJson("");
      setPreviewUri("");
      onToast("ok", t("Настройки сброшены."));
    } catch (e) {
      onToast("err", String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleSync() {
    setBusy(true);
    try {
      const r = await syncServerSubscriptionSettings(server.id);
      setSettings(ensureSettingsVless(r.settings));
      setSniPreset(sniPresetValue(r.settings.reality.server_name));
      onSaved(r.server);
      onToast("ok", t("Настройки загружены из конфига сервера."));
    } catch (e) {
      onToast("err", String(e));
    } finally {
      setBusy(false);
    }
  }

  async function genShortId() {
    const r = await fetchSubscriptionSettingGenerators();
    patchSettings({ reality: { ...settings!.reality, short_id: r.short_id } });
  }

  async function genSpiderX() {
    const r = await fetchSubscriptionSettingGenerators();
    patchSettings({ reality: { ...settings!.reality, spider_x: r.spider_x } });
  }

  async function genRealityKeyPair() {
    setBusy(true);
    try {
      const r = await fetchSubscriptionSettingGenerators();
      patchSettings({
        reality: {
          ...settings!.reality,
          public_key: r.public_key,
          private_key: r.private_key,
        },
      });
      setShowPublicKey(true);
      setShowPrivateKey(true);
      onToast("ok", t("Reality-ключи сгенерированы."));
    } catch (e) {
      onToast("err", String(e));
    } finally {
      setBusy(false);
    }
  }

  async function selectVlessAuth(mode: "x25519" | "ml-kem-768") {
    setBusy(true);
    try {
      const pair = await fetchVlessAuthGenerator(server.id, mode);
      applyVlessAuthPair(pair);
      onToastRef.current("ok", t("{label} — пара сгенерирована на сервере через xray vlessenc.", { label: authModeLabel(mode) }));
    } catch (e) {
      onToastRef.current("err", String(e));
    } finally {
      setBusy(false);
    }
  }

  function clearVlessAuth() {
    patchVless({
      auth_mode: "",
      encrypt_value: "",
      decrypt_value: "",
      encryption: "none",
    });
    setErrors((prev) => {
      const next = { ...prev };
      delete next["vless.encrypt_value"];
      return next;
    });
    onToastRef.current("ok", t("VLESS encryption сброшен на none."));
  }

  function resetMuxDefaults() {
    patchSettings({ mux: { ...MUX_DEFAULTS } });
  }

  function handleClose() {
    if (dirty && !window.confirm(t("Есть несохранённые изменения. Закрыть без сохранения?"))) return;
    onClose();
  }

  const dnsServersText = useMemo(
    () => (settings?.dns.servers ?? []).join("\n"),
    [settings?.dns.servers],
  );

  const activeVlessPreset = useMemo(() => {
    if (!settings) return null;
    if (settings.network === "tcp" && settings.flow === "xtls-rprx-vision") return "vision";
    if (settings.network === "xhttp") return "xhttp";
    if (settings.network === "grpc") return "grpc";
    return null;
  }, [settings]);

  function applyVlessPreset(type: "vision" | "xhttp" | "grpc") {
    if (!settings) return;
    if (type === "vision") {
      patchSettings({
        network: "tcp",
        security: "reality",
        flow: "xtls-rprx-vision",
        reality: {
          ...settings.reality,
          fingerprint: "chrome",
        },
      });
      onToast("ok", t("Пресет «Reality + Vision (Стандарт)» применён."));
    } else if (type === "xhttp") {
      patchSettings({
        network: "xhttp",
        security: "reality",
        flow: "",
        xhttp: {
          path: settings.xhttp?.path && settings.xhttp.path !== "/" ? settings.xhttp.path : "/xhttp-path",
          host: settings.reality.server_name || "www.microsoft.com",
          mode: "packet-up",
          extra: settings.xhttp?.extra || "",
        },
        reality: {
          ...settings.reality,
          fingerprint: "chrome",
        },
      });
      onToast("ok", t("Пресет «XHTTP (Обход ТСПУ)» применён."));
    } else if (type === "grpc") {
      patchSettings({
        network: "grpc",
        security: "reality",
        flow: "",
        grpc: {
          service_name: settings.grpc?.service_name || "grpc-service",
          authority: settings.reality.server_name || "",
          multi_mode: true,
        },
        reality: {
          ...settings.reality,
          fingerprint: "chrome",
        },
      });
      onToast("ok", t("Пресет «gRPC (Мобильный)» применён."));
    }
  }

  if (loading || !settings) {
    return (
      <div className="modal-backdrop">
        <div className="modal modal--wide server-sub-modal">
          <div className="modal-body server-sub-loading">
            <Spinner /> {t("Загрузка…")}
          </div>
        </div>
      </div>
    );
  }

  const checkSummary = {
    ok: checklist.filter((c) => c.level === "ok").length,
    warn: checklist.filter((c) => c.level === "warn").length,
    err: checklist.filter((c) => c.level !== "ok" && c.level !== "warn").length,
  };
  const pqEncryption = resolveLocalEncryption(settings.vless ?? defaultVlessBlock(settings.flow), "none").startsWith("mlkem");
  const serverFlag = server.country_flag?.trim() || "";

  return (
    <AdminModalBackdrop className="server-sub-modal-backdrop" onClose={handleClose} escapeEnabled={!busy}>
      <div
        className="modal modal--wide server-sub-modal proto-settings-modal"
        role="dialog"
        aria-labelledby="server-sub-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head server-sub-head">
          <div className="server-sub-head__title">
            <div className="proto-modal-title-row">
              <span className="proto-modal-icon" aria-hidden>⚡</span>
              <h2 id="server-sub-title">{t("Настройка подписки и VLESS")}</h2>
              <span className="proto-modal-badge">Reality</span>
            </div>
            <p className="server-sub-head__meta">
              {serverFlag ? `${serverFlag} ` : ""}
              <strong>{server.name || server.host}</strong> · <code>{server.host}:{settings.vless_port}</code> · {settings.network}/{settings.security}
              {" · "}
              {custom ? t("сохранены вручную") : t("синхронизация с конфигом")}
            </p>
          </div>
          <button type="button" className="ghost modal-close" onClick={handleClose} aria-label={t("Закрыть")}>
            ×
          </button>
        </div>

        <nav className="server-sub-tabs" role="tablist">
          {SUB_TABS.map((tabItem) => (
            <button
              key={tabItem.id}
              type="button"
              role="tab"
              aria-selected={tab === tabItem.id}
              className={`server-sub-tabs__tab ${tab === tabItem.id ? "is-active" : ""}`.trim()}
              onClick={() => openTab(tabItem.id)}
            >
              {t(tabItem.label)}
              {errorCounts[tabItem.id] ? <span className="server-sub-tabs__badge">{errorCounts[tabItem.id]}</span> : null}
            </button>
          ))}
        </nav>

        <div className="modal-body server-sub-body">
          <div className="proto-preset-bar">
            <button
              type="button"
              className={`proto-preset-btn ${activeVlessPreset === "vision" ? "is-active" : ""}`}
              onClick={() => applyVlessPreset("vision")}
            >
              <div className="proto-preset-title">{t("⚡ Reality + Vision (Стандарт)")}</div>
              <div className="proto-preset-desc">{t("Классический TCP TLS + Vision. Максимальная скорость и стабильность.")}</div>
            </button>
            <button
              type="button"
              className={`proto-preset-btn ${activeVlessPreset === "xhttp" ? "is-active" : ""}`}
              onClick={() => applyVlessPreset("xhttp")}
            >
              <div className="proto-preset-title">{t("🛡️ XHTTP (Обход ТСПУ)")}</div>
              <div className="proto-preset-desc">{t("Транспорт HTTP/2 + HTTP/3. Эффективно пробивает жесткие блокировки.")}</div>
            </button>
            <button
              type="button"
              className={`proto-preset-btn ${activeVlessPreset === "grpc" ? "is-active" : ""}`}
              onClick={() => applyVlessPreset("grpc")}
            >
              <div className="proto-preset-title">{t("🚀 gRPC (Мобильный)")}</div>
              <div className="proto-preset-desc">{t("Мультиплексирование потоков в одном соединении для сотовой связи.")}</div>
            </button>
          </div>

          <p className="server-sub-note">
            {t("Только для этого сервера. «Сохранить и применить» записывает inbound на сервере и перезапускает Xray — pbk, shortId, SNI и порт на сервере и в подписке совпадут.")}
          </p>

          {tab === "main" ? (
            <div className="server-sub-form">
              <FormRow label={t("Адрес в подписке")}>
                <select
                  className="input"
                  value={settings.address_mode}
                  onChange={(e) => patchSettings({ address_mode: e.target.value as "host" | "custom" })}
                >
                  <option value="host">{t("Из поля сервера ({host})", { host: server.host })}</option>
                  <option value="custom">{t("Свой адрес / домен")}</option>
                </select>
              </FormRow>
              {settings.address_mode === "custom" ? (
                <FormRow label={t("Свой адрес")} error={err("address_override")}>
                  <input
                    className="input"
                    value={settings.address_override}
                    onChange={(e) => patchSettings({ address_override: e.target.value })}
                    placeholder="vpn.example.com"
                  />
                </FormRow>
              ) : null}
              <FormRow
                label={t("Порт")}
                hint={t("Порт VLESS в подписке и на сервере. При сохранении inbound переключится на него; UFW/firewalld откроет TCP автоматически.")}
                error={err("vless_port")}
              >
                <input
                  className="input server-sub-input--short"
                  type="number"
                  min={1}
                  max={65535}
                  value={settings.vless_port}
                  onChange={(e) => patchSettings({ vless_port: Number(e.target.value) || 443 })}
                />
              </FormRow>
              <FormRow label={t("Название (remarks)")} hint={t("Имя узла в клиенте; к нему добавляется имя пользователя.")} error={err("remarks")}>
                <input
                  className="input"
                  value={settings.remarks}
                  onChange={(e) => patchSettings({ remarks: e.target.value })}
                  placeholder="🇫🇷 My-VPN"
                />
              </FormRow>
            </div>
          ) : null}

          {tab === "vless" ? (
            <div className="server-sub-form">
              <FormRow
                label={t("Аутентификация")}
                hint={t("users[].encryption в JSON подписки. Пара генерируется на сервере через xray vlessenc.")}
              >
                <div className="server-sub-inline-buttons">
                  <Seg
                    value={settings.vless.auth_mode || "none"}
                    options={[
                      { value: "none", label: "none" },
                      { value: "x25519", label: "X25519" },
                      { value: "ml-kem-768", label: "ML-KEM-768" },
                    ]}
                    onChange={(v) => {
                      if (busy) return;
                      if (v === "none") clearVlessAuth();
                      else void selectVlessAuth(v);
                    }}
                  />
                  {settings.vless.auth_mode ? (
                    <button
                      type="button"
                      className="btn btn-sm ghost"
                      disabled={busy}
                      onClick={() => void selectVlessAuth(settings.vless.auth_mode as "x25519" | "ml-kem-768")}
                    >
                      {t("↻ Новая пара")}
                    </button>
                  ) : null}
                  {busy ? <Spinner /> : null}
                </div>
              </FormRow>
              <FormRow label={t("Шифрование")} hint={t("Попадает в outbounds[].settings.vnext[].users[].encryption")} error={err("vless.encrypt_value")}>
                <input
                  className="input mono"
                  value={settings.vless.encrypt_value}
                  onChange={(e) => {
                    const v = e.target.value;
                    patchVless({ encrypt_value: v, encryption: v.trim() || "none" });
                  }}
                  placeholder={settings.vless.auth_mode ? "mlkem768x25519plus.native.0rtt...." : "none"}
                />
              </FormRow>
              <FormRow label={t("Расшифрование")} hint={t("Для inbound на сервере; в подписку не попадает.")} error={err("vless.decrypt_value")}>
                <input
                  className="input mono"
                  value={settings.vless.decrypt_value}
                  onChange={(e) => patchVless({ decrypt_value: e.target.value })}
                  placeholder={t("Значение decrypt для inbound")}
                />
              </FormRow>
              <FormRow
                label="Flow"
                hint={t("users[].flow. Для REALITY + TCP обычно xtls-rprx-vision; пустое значение не попадёт в JSON и VLESS.")}
                error={err("flow")}
              >
                <Seg
                  value={settings.flow || "none"}
                  options={[
                    { value: "none", label: "none" },
                    { value: "xtls-rprx-vision", label: "xtls-rprx-vision" },
                  ]}
                  onChange={(v) => patchSettings({ flow: (v === "none" ? "" : v) as ServerSubscriptionSettingsDto["flow"] })}
                />
                <p className="proto-field-explain">
                  <strong>Flow (xtls-rprx-vision):</strong> {t("Устраняет характерные TLS сигнатуры VLESS внутри потока данных, маскируя его под обычный веб-трафик. Требует TCP и несовместим с gRPC/XHTTP.")}
                </p>
              </FormRow>
              {pqEncryption ? (
                <p className="server-sub-inline-warn server-sub-form__note">
                  {t("PQ-шифрование (mlkem): при сохранении на inbound запишется decryption, flow не используется.")}
                </p>
              ) : null}
            </div>
          ) : null}

          {tab === "transport" ? (
            <div className="server-sub-form">
              <FormRow label="Network" error={err("network")}>
                <Seg
                  value={settings.network}
                  options={[
                    { value: "tcp", label: "TCP" },
                    { value: "grpc", label: "gRPC" },
                    { value: "ws", label: "WS" },
                    { value: "xhttp", label: "XHTTP" },
                  ]}
                  onChange={(network) => {
                    const next: Partial<ServerSubscriptionSettingsDto> = { network };
                    if (network !== "tcp" && settings.flow === "xtls-rprx-vision") next.flow = "";
                    patchSettings(next);
                  }}
                />
              </FormRow>

              {settings.network === "tcp" ? (
                <FormRow label="Header type">
                  <select
                    className="input server-sub-input--short"
                    value={settings.tcp.header_type}
                    onChange={(e) => patchSettings({ tcp: { header_type: e.target.value } })}
                  >
                    <option value="none">none</option>
                  </select>
                </FormRow>
              ) : null}

              {settings.network === "grpc" ? (
                <>
                  <FormRow label="Service Name" hint={t("serviceName: попадёт в подписку и inbound.")} error={err("grpc.service_name")}>
                    <input
                      className="input mono"
                      value={settings.grpc.service_name}
                      onChange={(e) => patchSettings({ grpc: { ...settings.grpc, service_name: e.target.value } })}
                      placeholder="GunService"
                      autoComplete="off"
                    />
                  </FormRow>
                  <FormRow label="Authority" hint={t("Опциональный :authority для gRPC.")} error={err("grpc.authority")}>
                    <input
                      className="input mono"
                      value={settings.grpc.authority}
                      onChange={(e) => patchSettings({ grpc: { ...settings.grpc, authority: e.target.value } })}
                      placeholder={t("опционально")}
                      autoComplete="off"
                    />
                  </FormRow>
                  <SwitchRow
                    label="Multi Mode"
                    hint={t("multiMode в grpcSettings — нужен для совместимости с частью клиентов.")}
                    on={settings.grpc.multi_mode}
                    onToggle={() => patchSettings({ grpc: { ...settings.grpc, multi_mode: !settings.grpc.multi_mode } })}
                  />
                </>
              ) : null}

              {settings.network === "ws" ? (
                <>
                  <FormRow label="Path" hint={t("Путь WS, например /ws")}>
                    <input
                      className="input mono"
                      value={settings.ws.path}
                      onChange={(e) => patchSettings({ ws: { ...settings.ws, path: e.target.value } })}
                      placeholder="/ws"
                      autoComplete="off"
                    />
                  </FormRow>
                  <FormRow label="Host" hint={t("Заголовок Host (опционально)")}>
                    <input
                      className="input mono"
                      value={settings.ws.host}
                      onChange={(e) => patchSettings({ ws: { ...settings.ws, host: e.target.value } })}
                      placeholder="example.com"
                      autoComplete="off"
                    />
                  </FormRow>
                </>
              ) : null}

              {settings.network === "xhttp" ? (
                <>
                  <FormRow label="Path" hint={t("Должен начинаться с /")} error={err("xhttp.path")}>
                    <input
                      className="input mono"
                      value={settings.xhttp.path}
                      onChange={(e) => patchSettings({ xhttp: { ...settings.xhttp, path: e.target.value } })}
                      placeholder="/"
                      autoComplete="off"
                    />
                  </FormRow>
                  <FormRow label="Host" hint={t("Опциональный host для XHTTP")}>
                    <input
                      className="input mono"
                      value={settings.xhttp.host}
                      onChange={(e) => patchSettings({ xhttp: { ...settings.xhttp, host: e.target.value } })}
                      placeholder={t("опционально")}
                      autoComplete="off"
                    />
                  </FormRow>
                  <FormRow label="Mode" error={err("xhttp.mode")}>
                    <select
                      className="input server-sub-input--short"
                      value={settings.xhttp.mode}
                      onChange={(e) =>
                        patchSettings({
                          xhttp: { ...settings.xhttp, mode: e.target.value as ServerSubscriptionSettingsDto["xhttp"]["mode"] },
                        })
                      }
                    >
                      {SUBSCRIPTION_XHTTP_MODES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </FormRow>
                  <FormRow
                    label="Extra (JSON)"
                    hint={t("Расширенные параметры XHTTP для Happ и других клиентов. Оставьте пустым, если не нужны.")}
                    error={err("xhttp.extra")}
                  >
                    <textarea
                      className="input mono server-sub-xhttp-extra"
                      rows={4}
                      value={settings.xhttp.extra}
                      onChange={(e) => patchSettings({ xhttp: { ...settings.xhttp, extra: e.target.value } })}
                      placeholder='{"xmux":{"maxConcurrency":{"from":8,"to":16}}}'
                      spellCheck={false}
                    />
                  </FormRow>
                </>
              ) : null}
            </div>
          ) : null}

          {tab === "security" ? (
            <div className="server-sub-form">
              <FormRow label="Security" error={err("security")}>
                <Seg
                  value={settings.security}
                  options={[
                    { value: "none", label: "none" },
                    { value: "reality", label: "reality" },
                    { value: "tls", label: "tls" },
                  ]}
                  onChange={(security) => patchSettings({ security })}
                />
              </FormRow>
              <FormRow label="uTLS" hint={t("TLS-отпечаток (fingerprint) в клиентской подписке.")} error={err("reality.fingerprint")}>
                <select
                  className="input server-sub-input--short"
                  value={settings.reality.fingerprint}
                  onChange={(e) => patchSettings({ reality: { ...settings.reality, fingerprint: e.target.value } })}
                >
                  {SUBSCRIPTION_FINGERPRINTS.map((fp) => (
                    <option key={fp} value={fp}>
                      {fp}
                    </option>
                  ))}
                </select>
                {settings.reality.fingerprint === "unsafe" ? (
                  <span className="server-sub-inline-warn">{t("unsafe не рекомендуется для боевого использования.")}</span>
                ) : null}
              </FormRow>

              {settings.security === "none" ? (
                <p className="server-sub-form__note muted">{t("Транспорт без шифрования — подходит только для отладки.")}</p>
              ) : null}

              {settings.security === "reality" ? (
                <>
                  <h4 className="server-sub-section">REALITY</h4>
                  <FormRow label="SNI" hint="serverName / dest Reality." error={err("reality.server_name")}>
                    <div className="server-sub-input-row">
                      <select
                        className="input"
                        value={sniPreset}
                        onChange={(e) => {
                          const v = e.target.value;
                          setSniPreset(v);
                          if (v !== "custom") patchSettings({ reality: { ...settings.reality, server_name: v } });
                        }}
                      >
                        {SUBSCRIPTION_SNI_PRESETS.map((p) => (
                          <option key={p} value={p}>
                            {p === "custom" ? t("Свой SNI…") : p}
                          </option>
                        ))}
                      </select>
                      {sniPreset === "custom" ? (
                        <input
                          className="input"
                          value={settings.reality.server_name}
                          onChange={(e) => patchSettings({ reality: { ...settings.reality, server_name: e.target.value } })}
                          placeholder="www.example.com"
                        />
                      ) : null}
                    </div>
                    <div className="proto-chips">
                      {[
                        "dl.google.com",
                        "gateway.icloud.com",
                        "www.microsoft.com",
                        "www.apple.com",
                        "speedtest.net",
                      ].map((s) => (
                        <span
                          key={s}
                          className={`proto-chip ${settings.reality.server_name === s ? "is-active" : ""}`}
                          onClick={() => {
                            setSniPreset(s);
                            patchSettings({ reality: { ...settings.reality, server_name: s } });
                          }}
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                    <p className="proto-field-explain">
                      <strong>{t("Зачем это нужно:")}</strong> {t("Домен-маскировка для TLS рукопожатия (SNI). ТСПУ видит легитимный трафик к белому списку CDN или сервисов Apple/Google/Microsoft.")}
                    </p>
                  </FormRow>
                  <FormRow label="Short ID" error={err("reality.short_id")}>
                    <div className="server-sub-input-row">
                      <input
                        className="input mono"
                        value={settings.reality.short_id}
                        onChange={(e) => patchSettings({ reality: { ...settings.reality, short_id: e.target.value } })}
                      />
                      <button type="button" className="btn btn-sm ghost" title={t("Сгенерировать")} onClick={() => void genShortId()}>
                        ↻
                      </button>
                    </div>
                    <p className="proto-field-explain">
                      <strong>Short ID:</strong> {t("16-значный шестнадцатеричный идентификатор клиента в Reality. Защищает узел от активного зондирования и сканеров цензуры.")}
                    </p>
                  </FormRow>
                  <FormRow label="SpiderX" error={err("reality.spider_x")}>
                    <div className="server-sub-input-row">
                      <input
                        className="input mono"
                        value={settings.reality.spider_x}
                        onChange={(e) => patchSettings({ reality: { ...settings.reality, spider_x: e.target.value } })}
                      />
                      <button type="button" className="btn btn-sm ghost" title={t("Сгенерировать")} onClick={() => void genSpiderX()}>
                        ↻
                      </button>
                    </div>
                  </FormRow>
                  <FormRow label="Public Key" hint={t("publicKey (pbk) попадает в подписку клиента.")} error={err("reality.public_key")}>
                    <div className="server-sub-input-row">
                      <input
                        className="input mono"
                        value={showPublicKey ? settings.reality.public_key : maskSecret(settings.reality.public_key)}
                        readOnly={!showPublicKey}
                        onFocus={() => setShowPublicKey(true)}
                        onChange={(e) => patchSettings({ reality: { ...settings.reality, public_key: e.target.value } })}
                      />
                      <button type="button" className="btn btn-sm ghost" onClick={() => setShowPublicKey((v) => !v)}>
                        {showPublicKey ? t("Скрыть") : t("Показать")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm ghost"
                        onClick={() =>
                          void navigator.clipboard.writeText(settings.reality.public_key).then(() => onToast("ok", t("publicKey скопирован")))
                        }
                      >
                        {t("Копировать")}
                      </button>
                    </div>
                  </FormRow>
                  <FormRow label="Private Key" hint={t("Только для inbound на сервере; в клиентскую подписку не попадает.")}>
                    <div className="server-sub-input-row">
                      <input
                        className="input mono"
                        value={showPrivateKey ? settings.reality.private_key : maskSecret(settings.reality.private_key)}
                        readOnly={!showPrivateKey}
                        onFocus={() => setShowPrivateKey(true)}
                        onChange={(e) => patchSettings({ reality: { ...settings.reality, private_key: e.target.value } })}
                        placeholder="realitySettings.privateKey"
                      />
                      <button type="button" className="btn btn-sm ghost" onClick={() => setShowPrivateKey((v) => !v)}>
                        {showPrivateKey ? t("Скрыть") : t("Показать")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm ghost"
                        disabled={!settings.reality.private_key.trim()}
                        onClick={() =>
                          void navigator.clipboard.writeText(settings.reality.private_key).then(() => onToast("ok", t("privateKey скопирован")))
                        }
                      >
                        {t("Копировать")}
                      </button>
                    </div>
                  </FormRow>
                  <FormRow label={t("Ключи")}>
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void genRealityKeyPair()}>
                      {busy ? <Spinner /> : t("🎲 Сгенерировать новую пару ключей")}
                    </button>
                  </FormRow>
                  <SwitchRow
                    label="allowInsecure"
                    hint={t("Разрешает небезопасную проверку соединения. Для боевого конфига обычно выключено.")}
                    warn={t("Не рекомендуется для боевого использования.")}
                    on={settings.reality.allow_insecure}
                    onToggle={() =>
                      patchSettings({ reality: { ...settings.reality, allow_insecure: !settings.reality.allow_insecure } })
                    }
                  />
                  <SwitchRow
                    label="show"
                    hint={t("Debug-параметр REALITY. Обычно выключен.")}
                    warn={t("Для обычных подписок рекомендуется show=false.")}
                    on={settings.reality.show}
                    onToggle={() => patchSettings({ reality: { ...settings.reality, show: !settings.reality.show } })}
                  />

                  <details
                    className="server-sub-collapse"
                    open={sniScanOpen}
                    onToggle={(e) => setSniScanOpen((e.currentTarget as HTMLDetailsElement).open)}
                  >
                    <summary>{t("Подбор Reality SNI (RealiTLScanner)")}</summary>
                    {sniScanOpen ? (
                      <RealitySniScanner
                        serverId={server.id}
                        formDirty={dirty}
                        onApplied={(s) => {
                          const next = ensureSettingsVless(s);
                          setSettings(next);
                          setSavedJson(JSON.stringify(next));
                          setCustom(true);
                          setSniPreset(sniPresetValue(next.reality.server_name));
                        }}
                        onToast={onToast}
                      />
                    ) : null}
                  </details>
                </>
              ) : null}
            </div>
          ) : null}

          {tab === "client" ? (
            <ServerSubClientTab
              settings={settings}
              patchSettings={patchSettings}
              resetMuxDefaults={resetMuxDefaults}
              dnsServersText={dnsServersText}
              err={err}
            />
          ) : null}

          {tab === "preview" ? (
            <ServerSubPreviewTab
              busy={busy}
              runPreview={runPreview}
              runCheck={runCheck}
              serverFlag={serverFlag}
              previewJson={previewJson}
              previewUri={previewUri}
              checklist={checklist}
              checkSummary={checkSummary}
              outcomeLines={outcomeLines}
              liveOutcome={liveOutcome}
              onToast={onToast}
            />
          ) : null}
        </div>

        <div className="server-sub-sticky-bar">
          <div className="server-sub-sticky-bar__meta">
            {dirty ? <span className="server-sub-dirty">{t("Есть несохранённые изменения")}</span> : <span className="muted">{t("Все изменения сохранены")}</span>}
          </div>
          <div className="server-sub-sticky-bar__actions">
            <button type="button" className="btn btn-sm ghost" disabled={busy} onClick={() => void handleSync()}>
              {t("Из конфига")}
            </button>
            <button type="button" className="btn btn-sm ghost" disabled={busy} onClick={() => void handleReset()}>
              {t("Сбросить")}
            </button>
            <button type="button" className="btn btn-sm" onClick={handleClose}>
              {t("Закрыть")}
            </button>
            <button type="button" className="btn btn-sm primary" disabled={busy} onClick={() => void persistSettings()}>
              {busy ? <Spinner /> : t("Сохранить и применить")}
            </button>
          </div>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
