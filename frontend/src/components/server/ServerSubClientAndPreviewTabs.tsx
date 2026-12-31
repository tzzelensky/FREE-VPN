import type { ServerSubscriptionSettingsDto, SubscriptionCheckItemDto } from "../../api";
import { useAdminI18n } from "../../i18n/adminI18n";
import Spinner from "../Spinner";
import { FormRow, Seg, SwitchRow } from "./ServerSubFormControls";
import { SNIFF_DEFAULTS } from "./serverSubscriptionSettingsHelpers";

export function ServerSubClientTab({
  settings,
  patchSettings,
  resetMuxDefaults,
  dnsServersText,
  err,
}: {
  settings: ServerSubscriptionSettingsDto;
  patchSettings: (patch: Partial<ServerSubscriptionSettingsDto>) => void;
  resetMuxDefaults: () => void;
  dnsServersText: string;
  err: (field: string) => string | undefined;
}) {
  const { t } = useAdminI18n();
  return (
    <div className="server-sub-form">
      <h4 className="server-sub-section">MUX</h4>
      <SwitchRow
        label="MUX"
        hint={t("outbound.mux только в клиентской подписке. Для совместимости обычно выключен.")}
        on={settings.mux.enabled}
        onToggle={() => patchSettings({ mux: { ...settings.mux, enabled: !settings.mux.enabled } })}
      />
      {settings.mux.enabled ? (
        <>
          <FormRow label="concurrency">
            <input
              className="input server-sub-input--short"
              type="number"
              value={settings.mux.concurrency}
              onChange={(e) => patchSettings({ mux: { ...settings.mux, concurrency: Number(e.target.value) } })}
            />
          </FormRow>
          <FormRow label="xudpConcurrency">
            <input
              className="input server-sub-input--short"
              type="number"
              value={settings.mux.xudp_concurrency}
              onChange={(e) => patchSettings({ mux: { ...settings.mux, xudp_concurrency: Number(e.target.value) } })}
            />
          </FormRow>
          <FormRow label="xudpProxyUDP443">
            <div className="server-sub-input-row">
              <input
                className="input server-sub-input--short"
                value={settings.mux.xudp_proxy_udp443}
                onChange={(e) => patchSettings({ mux: { ...settings.mux, xudp_proxy_udp443: e.target.value } })}
              />
              <button type="button" className="btn btn-sm ghost" onClick={resetMuxDefaults}>
                {t("По умолчанию")}
              </button>
            </div>
          </FormRow>
        </>
      ) : null}

      <h4 className="server-sub-section">Sniffing</h4>
      <SwitchRow
        label="Sniffing"
        hint={t("Sniffing на VLESS inbound сервера (destOverride: http, tls, quic) + локальные inbounds в подписке.")}
        on={settings.sniffing?.enabled ?? true}
        onToggle={() =>
          patchSettings({
            sniffing: {
              ...(settings.sniffing ?? SNIFF_DEFAULTS),
              enabled: !(settings.sniffing?.enabled ?? true),
            },
          })
        }
      />

      <h4 className="server-sub-section">DNS</h4>
      <FormRow
        label="queryStrategy"
        hint={t("Записывается в config.json на сервере и в JSON подписки. Для мобильных сетей обычно UseIPv4.")}
        error={err("dns.query_strategy")}
      >
        <Seg
          value={settings.dns.query_strategy}
          options={[
            { value: "UseIP", label: "UseIP" },
            { value: "UseIPv4", label: "IPv4" },
            { value: "UseIPv6", label: "IPv6" },
            { value: "UseIPv4v6", label: "IPv4v6" },
          ]}
          onChange={(query_strategy) => patchSettings({ dns: { ...settings.dns, query_strategy } })}
        />
      </FormRow>
      <FormRow label={t("DNS-серверы")} hint={t("По одному на строку.")}>
        <textarea
          className="input mono"
          rows={3}
          value={dnsServersText}
          onChange={(e) =>
            patchSettings({
              dns: {
                ...settings.dns,
                servers: e.target.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
              },
            })
          }
        />
      </FormRow>
    </div>
  );
}

export function ServerSubPreviewTab({
  busy,
  runPreview,
  runCheck,
  serverFlag,
  previewJson,
  previewUri,
  checklist,
  checkSummary,
  outcomeLines,
  liveOutcome,
  onToast,
}: {
  busy: boolean;
  runPreview: () => Promise<void>;
  runCheck: () => Promise<void>;
  serverFlag: string;
  previewJson: string;
  previewUri: string;
  checklist: SubscriptionCheckItemDto[];
  checkSummary: { ok: number; warn: number; err: number };
  outcomeLines: string[];
  liveOutcome: string[];
  onToast: (type: "ok" | "err", text: string) => void;
}) {
  const { t } = useAdminI18n();
  return (
    <div className="server-sub-preview-tab">
      <div className="server-sub-preview-actions">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void runPreview()}>
          {busy ? <Spinner /> : t("Обновить предпросмотр")}
        </button>
        <button type="button" className="btn btn-sm ghost" disabled={busy} onClick={() => void runCheck()}>
          {t("Проверить настройки")}
        </button>
        <span className="muted server-sub-preview-actions__note">
          {t("Имя узла в предпросмотре — «{name}».", { name: `${serverFlag ? `${serverFlag} ` : ""}TEST` })}
        </span>
      </div>

      {previewJson ? (
        <div className="server-sub-preview-block">
          <div className="server-sub-preview-block__head">
            <span>JSON</span>
            <button
              type="button"
              className="btn btn-sm ghost"
              onClick={() => void navigator.clipboard.writeText(previewJson).then(() => onToast("ok", t("JSON скопирован")))}
            >
              {t("Копировать")}
            </button>
          </div>
          <pre className="server-sub-preview mono">{previewJson}</pre>
        </div>
      ) : (
        <p className="server-sub-preview-empty muted">
          {busy ? t("Формирую предпросмотр…") : t("Нажмите «Обновить предпросмотр», чтобы увидеть итоговый JSON и VLESS.")}
        </p>
      )}
      {previewUri ? (
        <div className="server-sub-preview-block">
          <div className="server-sub-preview-block__head">
            <span>VLESS</span>
            <button
              type="button"
              className="btn btn-sm ghost"
              onClick={() => void navigator.clipboard.writeText(previewUri).then(() => onToast("ok", t("VLESS-ссылка скопирована")))}
            >
              {t("Копировать")}
            </button>
          </div>
          <pre className="server-sub-preview server-sub-preview--line mono">{previewUri}</pre>
        </div>
      ) : null}

      {checklist.length ? (
        <details className="server-sub-collapse" open={checkSummary.err > 0}>
          <summary>
            {t("Проверка: {count} ок", { count: checkSummary.ok })}
            {checkSummary.warn ? t(" · {count} предупр.", { count: checkSummary.warn }) : ""}
            {checkSummary.err ? t(" · {count} ошибок", { count: checkSummary.err }) : ""}
          </summary>
          <ul className="server-sub-checklist">
            {checklist.map((item, i) => (
              <li key={`${item.level}-${i}`} className={`server-sub-checklist__item is-${item.level}`}>
                {item.level === "ok" ? "✅" : item.level === "warn" ? "⚠️" : "❌"} {item.text}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <details className="server-sub-collapse">
        <summary>{t("В итоговую подписку попадёт")}</summary>
        <ul className="server-sub-outcome">
          {(outcomeLines.length ? outcomeLines : liveOutcome).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
