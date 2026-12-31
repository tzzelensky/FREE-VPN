import { useState, useMemo } from "react";
import AdminModalBackdrop from "./AdminModalBackdrop";
import {
  connectHysteria2Stream,
  patchServer,
  type ConnectHysteria2Payload,
  type NdjsonEvent,
  type ServerDto,
} from "../api";
import Spinner from "./Spinner";
import { useAdminI18n } from "../i18n/adminI18n";

type Props = {
  server: ServerDto;
  onClose: () => void;
  onSaved: (server: ServerDto) => void;
  onToast: (type: "ok" | "err", text: string) => void;
  onStreamAction?: (action: string, title: string, run: (emit: (ev: NdjsonEvent) => void) => Promise<void>) => void;
};

function generateSafePort(exclude?: number): number {
  for (let i = 0; i < 30; i++) {
    const p = 20000 + Math.floor(Math.random() * 40000);
    if (p >= 1024 && p <= 65535 && p !== exclude) return p;
  }
  return 36712;
}

function generateObfsPassword(): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*";
  let pass = "";
  for (let i = 0; i < 20; i++) {
    pass += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return pass;
}

export default function Hysteria2SettingsModal({
  server,
  onClose,
  onSaved,
  onToast,
  onStreamAction,
}: Props) {
  const { t } = useAdminI18n();
  const initialPort = server.hysteria2_port && server.hysteria2_port >= 1 ? server.hysteria2_port : 36712;
  const [port, setPort] = useState<number>(initialPort);
  const [portRange, setPortRange] = useState<string>(server.hysteria2_port_range ?? "");
  const [obfsEnabled, setObfsEnabled] = useState<boolean>(Boolean(server.hysteria2_obfs_enabled));
  const [obfsPassword, setObfsPassword] = useState<string>(server.hysteria2_obfs_password ?? "");
  const [showPassword, setShowPassword] = useState(false);
  const [upMbps, setUpMbps] = useState<number>(server.hysteria2_up_mbps ?? 0);
  const [downMbps, setDownMbps] = useState<number>(server.hysteria2_down_mbps ?? 0);
  const [masqueradeUrl, setMasqueradeUrl] = useState<string>(server.hysteria2_masquerade_url ?? "");
  const [sni, setSni] = useState<string>(server.hysteria2_sni || "www.cloudflare.com");

  const [busy, setBusy] = useState(false);
  const [busyMessage, setBusyMessage] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [activePreset, setActivePreset] = useState<string | null>(null);

  // Валидация
  const validationError = useMemo(() => {
    if (!Number.isFinite(port) || port < 1 || port > 65535) {
      return t("Основной порт UDP должен быть в диапазоне от 1 до 65535");
    }
    if (obfsEnabled && !obfsPassword.trim()) {
      return t("Укажите пароль для обфускации Salamander или сгенерируйте случайный");
    }
    if (portRange.trim()) {
      const match = portRange.trim().match(/^(\d+)[:-](\d+)$/);
      if (!match) {
        return t("Диапазон порт-хоппинга должен быть в формате 20000:50000 или 20000-50000");
      }
      const p1 = Number(match[1]);
      const p2 = Number(match[2]);
      if (p1 < 1 || p2 > 65535 || p1 >= p2) {
        return t("Неверный диапазон портов: начальный порт должен быть меньше конечного (от 1 до 65535)");
      }
    }
    return null;
  }, [port, obfsEnabled, obfsPassword, portRange, t]);

  function applyPreset(id: "standard" | "obfs" | "hop") {
    setActivePreset(id);
    if (id === "standard") {
      setObfsEnabled(false);
      setPortRange("");
      setUpMbps(0);
      setDownMbps(0);
      setMasqueradeUrl("");
      onToast("ok", t("Пресет «Стандартная скорость» выбран."));
    } else if (id === "obfs") {
      setObfsEnabled(true);
      if (!obfsPassword.trim()) {
        setObfsPassword(generateObfsPassword());
      }
      setMasqueradeUrl("https://www.cloudflare.com");
      setUpMbps(0);
      setDownMbps(0);
      onToast("ok", t("Пресет «Обход блокировок (Salamander)» выбран."));
    } else if (id === "hop") {
      setObfsEnabled(true);
      if (!obfsPassword.trim()) {
        setObfsPassword(generateObfsPassword());
      }
      setPortRange("20000-50000");
      setMasqueradeUrl("https://www.apple.com");
      onToast("ok", t("Пресет «Порт-хоппинг (Анти-блокировка)» выбран."));
    }
  }

  async function handleSaveOnly() {
    if (validationError) {
      onToast("err", validationError);
      return;
    }
    setBusy(true);
    setBusyMessage(t("Сохранение настроек…"));
    try {
      const res = await patchServer(server.id, {
        hysteria2_port: port,
        hysteria2_sni: sni.trim() || "www.cloudflare.com",
        hysteria2_obfs_enabled: obfsEnabled ? 1 : 0,
        hysteria2_obfs_password: obfsPassword.trim(),
        hysteria2_up_mbps: upMbps,
        hysteria2_down_mbps: downMbps,
        hysteria2_masquerade_url: masqueradeUrl.trim(),
        hysteria2_port_range: portRange.trim(),
      });
      if (res.server) onSaved(res.server);
      onToast("ok", t("Настройки Hysteria 2 сохранены (без перезапуска)."));
      onClose();
    } catch (e) {
      onToast("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setBusyMessage("");
    }
  }

  async function handleApplyAndRestart() {
    if (validationError) {
      onToast("err", validationError);
      return;
    }

    const payload: ConnectHysteria2Payload = {
      port,
      sni: sni.trim() || "www.cloudflare.com",
      obfs_enabled: obfsEnabled ? 1 : 0,
      obfs_password: obfsPassword.trim(),
      up_mbps: upMbps,
      down_mbps: downMbps,
      masquerade_url: masqueradeUrl.trim(),
      port_range: portRange.trim(),
      rotatePort: false,
    };

    if (onStreamAction) {
      onClose();
      onStreamAction("hysteria2", t("Hysteria 2: настройка на порту {port}", { port }), async (emit) => {
        await connectHysteria2Stream(server.id, emit, payload);
      });
      return;
    }

    setBusy(true);
    setBusyMessage(t("Развертывание Hysteria 2 на сервере…"));
    setLogs([]);
    try {
      await connectHysteria2Stream(server.id, (ev) => {
        if (ev.type === "log" && ev.msg) {
          setLogs((prev) => [...prev, ev.msg]);
        } else if (ev.type === "done") {
          if (ev.ok) {
            onToast("ok", ev.detail || t("Hysteria 2 успешно настроена и запущена!"));
          } else {
            onToast("err", ev.detail || t("Ошибка настройки Hysteria 2"));
          }
        }
      }, payload);
      onClose();
    } catch (e) {
      onToast("err", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setBusyMessage("");
    }
  }

  return (
    <AdminModalBackdrop className="server-sub-modal-backdrop" onClose={onClose} escapeEnabled={!busy}>
      <div
        className="modal modal--wide server-sub-modal proto-settings-modal"
        role="dialog"
        aria-labelledby="hy2-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head server-sub-head">
          <div className="server-sub-head__title">
            <div className="proto-modal-title-row">
              <span className="proto-modal-icon" aria-hidden>🚀</span>
              <h2 id="hy2-modal-title">{t("Настройка Hysteria 2")}</h2>
              <span className="proto-modal-badge proto-modal-badge--udp">UDP / QUIC</span>
            </div>
            <p className="server-sub-head__meta">
              {server.country_flag ? `${server.country_flag} ` : ""}
              <strong>{server.name || server.host}</strong> · <code>{server.host}</code>
            </p>
          </div>
          <button type="button" className="ghost modal-close" onClick={onClose} disabled={busy} aria-label={t("Закрыть")}>
            ×
          </button>
        </div>

        <div className="modal-body server-sub-body" style={{ maxHeight: "78vh", overflowY: "auto" }}>
          {/* Плашка готовых пресетов в 1 клик */}
          <div className="proto-preset-bar">
            <button
              type="button"
              className={`proto-preset-btn ${activePreset === "standard" ? "is-active" : ""}`}
              onClick={() => applyPreset("standard")}
            >
              <span className="proto-preset-title">{t("⚡ Стандарт (1 Gbps)")}</span>
              <span className="proto-preset-desc">{t("Чистый протокол, максимальная скорость и отзывчивость")}</span>
            </button>
            <button
              type="button"
              className={`proto-preset-btn ${activePreset === "obfs" ? "is-active" : ""}`}
              onClick={() => applyPreset("obfs")}
            >
              <span className="proto-preset-title">{t("🛡️ Обход ТСПУ (Salamander)")}</span>
              <span className="proto-preset-desc">{t("Маскировка случайным шумом для защиты от замедлений")}</span>
            </button>
            <button
              type="button"
              className={`proto-preset-btn ${activePreset === "hop" ? "is-active" : ""}`}
              onClick={() => applyPreset("hop")}
            >
              <span className="proto-preset-title">{t("🏃 Порт-хоппинг")}</span>
              <span className="proto-preset-desc">{t("Диапазон портов против точечной блокировки UDP")}</span>
            </button>
          </div>

          <div className="server-sub-form">
            {/* Основной UDP порт */}
            <div className="server-sub-row">
              <div className="server-sub-row__label">
                <span>{t("Основной порт UDP")}</span>
              </div>
              <div className="server-sub-row__control">
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  <input
                    type="number"
                    className="input"
                    value={port || ""}
                    min={1}
                    max={65535}
                    onChange={(e) => setPort(Number(e.target.value))}
                    disabled={busy}
                    style={{ maxWidth: 160 }}
                  />
                  <button
                    type="button"
                    className="ghost btn-sm"
                    disabled={busy}
                    onClick={() => setPort(generateSafePort(port))}
                  >
                    {t("🎲 Случайный безопасный порт")}
                  </button>
                </div>
                <div className="proto-chips">
                  <span className="proto-chip" onClick={() => setPort(36712)}>
                    {t("36712 (стандартный)")}
                  </span>
                  <span className="proto-chip" onClick={() => setPort(443)}>
                    443 (HTTPS)
                  </span>
                  <span className="proto-chip" onClick={() => setPort(8443)}>
                    8443
                  </span>
                  <span className="proto-chip" onClick={() => setPort(generateSafePort(port))}>
                    {t("Случайный порт")}
                  </span>
                </div>
                <p className="proto-field-explain">
                  <strong>{t("Зачем это нужно:")}</strong>{" "}
                  {t("Порт UDP, на котором работает сервер. Если провайдер блокирует определенный порт, кнопка «Случайный порт» мгновенно решает проблему.")}
                </p>
              </div>
            </div>

            {/* Порт-хоппинг (диапазон) */}
            <div className="server-sub-row">
              <div className="server-sub-row__label">
                <span>{t("Порт-хоппинг (диапазон портов)")}</span>
              </div>
              <div className="server-sub-row__control">
                <input
                  type="text"
                  className="input"
                  placeholder={t("например: 20000-50000 (пусто = выключен)")}
                  value={portRange}
                  onChange={(e) => setPortRange(e.target.value)}
                  disabled={busy}
                />
                <div className="proto-chips">
                  <span className="proto-chip" onClick={() => setPortRange("20000-50000")}>
                    20000-50000
                  </span>
                  <span className="proto-chip" onClick={() => setPortRange("20000-40000")}>
                    20000-40000
                  </span>
                  <span className="proto-chip" onClick={() => setPortRange("30000-60000")}>
                    30000-60000
                  </span>
                  {portRange ? (
                    <span className="proto-chip" onClick={() => setPortRange("")} style={{ color: "var(--danger)" }}>
                      {t("✕ Очистить")}
                    </span>
                  ) : null}
                </div>
                <p className="proto-field-explain">
                  <strong>{t("Зачем это нужно:")}</strong>{" "}
                  {t("Клиент периодически перескакивает между портами внутри диапазона. Даже если один UDP-порт попадёт под временную глушилку цензуры, соединение останется стабильным.")}
                </p>
              </div>
            </div>

            {/* Обфускация Salamander */}
            <div className="server-sub-row">
              <div className="server-sub-row__label">
                <span>{t("Маскировка Salamander")}</span>
              </div>
              <div className="server-sub-row__control">
                <div style={{ display: "flex", alignItems: "center", gap: "0.8rem", marginBottom: "0.5rem" }}>
                  <button
                    type="button"
                    className={`toggle ${obfsEnabled ? "on" : ""}`}
                    aria-pressed={obfsEnabled}
                    disabled={busy}
                    onClick={() => {
                      const next = !obfsEnabled;
                      setObfsEnabled(next);
                      if (next && !obfsPassword.trim()) {
                        setObfsPassword(generateObfsPassword());
                      }
                    }}
                  />
                  <span style={{ fontSize: "0.88rem", fontWeight: 600 }}>
                    {obfsEnabled ? t("Включена (Salamander)") : t("Выключена (чистый UDP)")}
                  </span>
                </div>

                {obfsEnabled ? (
                  <div style={{ marginTop: "0.5rem" }}>
                    <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                      <input
                        type={showPassword ? "text" : "password"}
                        className="input"
                        placeholder={t("Секретный ключ обфускации")}
                        value={obfsPassword}
                        onChange={(e) => setObfsPassword(e.target.value)}
                        disabled={busy}
                        style={{ maxWidth: 320 }}
                      />
                      <button
                        type="button"
                        className="ghost btn-sm"
                        onClick={() => setShowPassword((v) => !v)}
                        disabled={busy}
                      >
                        {showPassword ? t("Скрыть") : t("Показать")}
                      </button>
                      <button
                        type="button"
                        className="ghost btn-sm"
                        onClick={() => setObfsPassword(generateObfsPassword())}
                        disabled={busy}
                      >
                        {t("🎲 Сгенерировать")}
                      </button>
                    </div>
                  </div>
                ) : null}

                <p className="proto-field-explain">
                  <strong>{t("Зачем это нужно:")}</strong>{" "}
                  {t("Salamander шифрует заголовки пакетов псевдослучайным шумом. Системы ТСПУ провайдеров не могут распознать протокол Hysteria 2 и не режут скорость.")}
                </p>
              </div>
            </div>

            {/* Скорость Up / Down */}
            <div className="server-sub-row">
              <div className="server-sub-row__label">
                <span>{t("Лимит скорости")}</span>
              </div>
              <div className="server-sub-row__control">
                <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "center" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem" }}>
                    <span>{t("Исходящая (Up):")}</span>
                    <input
                      type="number"
                      className="input"
                      value={upMbps || ""}
                      placeholder={t("0 = без лимита")}
                      min={0}
                      max={100000}
                      onChange={(e) => setUpMbps(Math.max(0, Number(e.target.value)))}
                      disabled={busy}
                      style={{ width: 120 }}
                    />
                    <span>Mbps</span>
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.82rem" }}>
                    <span>{t("Входящая (Down):")}</span>
                    <input
                      type="number"
                      className="input"
                      value={downMbps || ""}
                      placeholder={t("0 = без лимита")}
                      min={0}
                      max={100000}
                      onChange={(e) => setDownMbps(Math.max(0, Number(e.target.value)))}
                      disabled={busy}
                      style={{ width: 120 }}
                    />
                    <span>Mbps</span>
                  </label>
                </div>
                <div className="proto-chips">
                  <span
                    className={`proto-chip ${upMbps === 0 && downMbps === 0 ? "is-active" : ""}`}
                    onClick={() => {
                      setUpMbps(0);
                      setDownMbps(0);
                    }}
                  >
                    {t("🚀 Без лимита (1 Gbps)")}
                  </span>
                  <span
                    className={`proto-chip ${upMbps === 100 && downMbps === 100 ? "is-active" : ""}`}
                    onClick={() => {
                      setUpMbps(100);
                      setDownMbps(100);
                    }}
                  >
                    100 Mbps
                  </span>
                  <span
                    className={`proto-chip ${upMbps === 300 && downMbps === 300 ? "is-active" : ""}`}
                    onClick={() => {
                      setUpMbps(300);
                      setDownMbps(300);
                    }}
                  >
                    300 Mbps
                  </span>
                  <span
                    className={`proto-chip ${upMbps === 500 && downMbps === 500 ? "is-active" : ""}`}
                    onClick={() => {
                      setUpMbps(500);
                      setDownMbps(500);
                    }}
                  >
                    500 Mbps
                  </span>
                </div>
                <p className="proto-field-explain">
                  <strong>{t("Зачем это нужно:")}</strong>{" "}
                  {t("Позволяет равномерно распределять канал между пользователями или ограничивать скорость в соответствии с тарифом хостинга.")}
                </p>
              </div>
            </div>

            {/* Маскировка Masquerade URL */}
            <div className="server-sub-row">
              <div className="server-sub-row__label">
                <span>{t("Маскировка (Masquerade URL)")}</span>
              </div>
              <div className="server-sub-row__control">
                <input
                  type="text"
                  className="input"
                  placeholder={t("например: https://www.bing.com")}
                  value={masqueradeUrl}
                  onChange={(e) => setMasqueradeUrl(e.target.value)}
                  disabled={busy}
                />
                <div className="proto-chips">
                  <span className="proto-chip" onClick={() => setMasqueradeUrl("https://www.bing.com")}>
                    Bing
                  </span>
                  <span className="proto-chip" onClick={() => setMasqueradeUrl("https://www.cloudflare.com")}>
                    Cloudflare
                  </span>
                  <span className="proto-chip" onClick={() => setMasqueradeUrl("https://www.apple.com")}>
                    Apple
                  </span>
                  <span className="proto-chip" onClick={() => setMasqueradeUrl("https://www.microsoft.com")}>
                    Microsoft
                  </span>
                </div>
                <p className="proto-field-explain">
                  <strong>{t("Зачем это нужно:")}</strong>{" "}
                  {t("Если кто-то попытается зайти на ваш сервер обычным браузером по HTTPS, сервер вернет страницу выбранного сайта, не выдавая факт работы VPN.")}
                </p>
              </div>
            </div>

            {/* SNI */}
            <div className="server-sub-row">
              <div className="server-sub-row__label">
                <span>SNI (Server Name)</span>
              </div>
              <div className="server-sub-row__control">
                <input
                  type="text"
                  className="input"
                  placeholder="www.cloudflare.com"
                  value={sni}
                  onChange={(e) => setSni(e.target.value)}
                  disabled={busy}
                />
                <div className="proto-chips">
                  <span className="proto-chip" onClick={() => setSni("www.cloudflare.com")}>
                    www.cloudflare.com
                  </span>
                  <span className="proto-chip" onClick={() => setSni("www.bing.com")}>
                    www.bing.com
                  </span>
                  <span className="proto-chip" onClick={() => setSni("gateway.icloud.com")}>
                    gateway.icloud.com
                  </span>
                </div>
                <p className="proto-field-explain">
                  <strong>{t("Зачем это нужно:")}</strong>{" "}
                  {t("Имя хоста для TLS-сертификата. По умолчанию используется проверенный домен Cloudflare с авто-пинингом сертификата.")}
                </p>
              </div>
            </div>
          </div>

          {busy && (
            <div style={{ marginTop: "1rem", padding: "0.8rem", background: "var(--surface)", borderRadius: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.5rem" }}>
                <Spinner /> <span style={{ fontWeight: 600 }}>{busyMessage}</span>
              </div>
              {logs.length > 0 && (
                <pre style={{ fontSize: "0.75rem", maxHeight: 120, overflowY: "auto", margin: 0, opacity: 0.8 }}>
                  {logs.slice(-5).join("\n")}
                </pre>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
          <div>
            {validationError ? (
              <span style={{ color: "var(--danger)", fontSize: "0.82rem" }}>⚠️ {validationError}</span>
            ) : null}
          </div>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button type="button" className="ghost" onClick={onClose} disabled={busy}>
              {t("Отмена")}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={handleSaveOnly}
              disabled={busy || Boolean(validationError)}
              title={t("Сохранить настройки в панели без передеплоя")}
            >
              {t("Сохранить без перезапуска")}
            </button>
            <button
              type="button"
              className="primary"
              onClick={handleApplyAndRestart}
              disabled={busy || Boolean(validationError)}
            >
              {busy ? (
                <>
                  <Spinner /> {t("Применяем…")}
                </>
              ) : (
                t("Применить и перезапустить")
              )}
            </button>
          </div>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
