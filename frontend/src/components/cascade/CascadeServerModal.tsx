import { FormEvent, useEffect, useState, type SVGProps } from "react";
import type { CascadeServerDto, CascadeServerInputDto, CascadeServersPayloadDto } from "../../api";
import AdminModalBackdrop from "../AdminModalBackdrop";
import Spinner from "../Spinner";
import { useAdminI18n } from "../../i18n/adminI18n";

type PanelServer = CascadeServersPayloadDto["panel_servers"][number];

type Props = {
  open: boolean;
  /** null — создание нового моста. */
  server: CascadeServerDto | null;
  panelServers: PanelServer[];
  onClose: () => void;
  onSubmit: (input: CascadeServerInputDto) => Promise<void>;
};

type FieldKey = "name" | "host" | "server_id" | "ssh_port" | "ports";
type FieldErrors = Partial<Record<FieldKey, string>>;

const FINGERPRINTS = ["chrome", "firefox", "safari", "ios", "android", "edge", "random", "randomized"];

function IconBridge(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <path d="M3 18h18M5 18V9m14 9V9M3 9c3 0 6-3 9-3s6 3 9 3M9 18v-4m6 4v-4" />
    </svg>
  );
}

function IconSsh(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4" />
    </svg>
  );
}

function IconNetwork(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <circle cx="12" cy="12" r="2" />
      <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
    </svg>
  );
}

const digits = (v: string) => v.replace(/\D/g, "").slice(0, 5);

function portOk(v: string): boolean {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

export default function CascadeServerModal({ open, server, panelServers, onClose, onSubmit }: Props) {
  const { t } = useAdminI18n();
  const isEdit = server != null;
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [source, setSource] = useState<"server" | "manual">("manual");
  const [serverId, setServerId] = useState("");
  const [host, setHost] = useState("");
  const [sshPort, setSshPort] = useState("22");
  const [sshUser, setSshUser] = useState("root");
  const [sshPassword, setSshPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [hostKey, setHostKey] = useState("");
  const [autoPort, setAutoPort] = useState("8442");
  const [mainPort, setMainPort] = useState("8443");
  const [aiPort, setAiPort] = useState("8444");
  const [apiPort, setApiPort] = useState("10089");
  const [sni, setSni] = useState("www.microsoft.com");
  const [fingerprint, setFingerprint] = useState("firefox");
  const [memory, setMemory] = useState("256");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const s = server;
    setName(s?.name ?? "");
    setNote(s?.note ?? "");
    setSource(s?.source ?? "manual");
    setServerId(s?.server_id ? String(s.server_id) : "");
    setHost(s?.host ?? "");
    setSshPort(String(s?.ssh_port ?? 22));
    setSshUser(s?.ssh_user ?? "root");
    setSshPassword("");
    setClearPassword(false);
    setHostKey(s?.ssh_host_key_sha256 ?? "");
    setAutoPort(String(s?.auto_port ?? 8442));
    setMainPort(String(s?.main_port ?? 8443));
    setAiPort(String(s?.ai_port ?? 8444));
    setApiPort(String(s?.api_port ?? 10089));
    setSni(s?.sni ?? "www.microsoft.com");
    setFingerprint(s?.fingerprint ?? "firefox");
    setMemory(String(s?.memory_limit_mb ?? 256));
    setErrors({});
    setSubmitError(null);
    setSubmitting(false);
  }, [open, server]);

  if (!open) return null;

  function validate(): FieldErrors {
    const e: FieldErrors = {};
    if (name.trim().length < 2) e.name = t("Введите название моста");
    if (source === "server" && !serverId) e.server_id = t("Выберите сервер панели");
    if (source === "manual" && !host.trim()) e.host = t("Введите IP или домен моста");
    if (source === "manual" && !portOk(sshPort)) e.ssh_port = t("Порт от 1 до 65535");
    const ports = [autoPort, mainPort, aiPort, apiPort];
    if (!ports.every(portOk)) e.ports = t("Все порты — числа от 1 до 65535");
    else if (new Set(ports.map(Number)).size !== ports.length) e.ports = t("Порты KK-Auto, основного входа, +AI и API должны различаться");
    return e;
  }

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    const next = validate();
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const input: CascadeServerInputDto = {
      name: name.trim(),
      note: note.trim(),
      server_id: source === "server" ? Number(serverId) : null,
      host: source === "manual" ? host.trim() : "",
      ssh_port: Number(sshPort),
      ssh_user: sshUser.trim() || "root",
      ssh_host_key_sha256: hostKey.trim(),
      auto_port: Number(autoPort),
      main_port: Number(mainPort),
      ai_port: Number(aiPort),
      api_port: Number(apiPort),
      sni: sni.trim(),
      fingerprint,
      memory_limit_mb: Number(memory) || 256,
      ...(clearPassword ? { clear_ssh_password: true } : sshPassword ? { ssh_password: sshPassword } : {}),
    };
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmit(input);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  const fieldClass = (key: FieldKey, extra = "") =>
    `add-server-field${errors[key] ? " add-server-field--error" : ""}${extra ? ` ${extra}` : ""}`;

  return (
    <AdminModalBackdrop className="add-server-modal-backdrop" onClose={onClose} escapeEnabled={!submitting}>
      <div
        className="modal add-server-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cascade-server-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head add-server-modal__head">
          <div className="add-server-modal__head-text">
            <div className="add-server-modal__title-row">
              <span className="add-server-modal__title-icon" aria-hidden>
                <IconBridge />
              </span>
              <h2 id="cascade-server-modal-title">{isEdit ? t("Изменить каскадный сервер") : t("Новый каскадный сервер")}</h2>
            </div>
            <p className="add-server-modal__subtitle">
              {t("РУ-мост, через который клиенты подключаются к зарубежным ключам каскада. Xray каскада и Reality-ключи разворачиваются на мосту при синхронизации.")}
            </p>
          </div>
          <button
            type="button"
            className="ghost modal-close add-server-modal__close"
            aria-label={t("Закрыть")}
            disabled={submitting}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <form className="add-server-form" onSubmit={(e) => void submit(e)} noValidate>
          <div className="modal-body add-server-modal__body">
            <section className="add-server-section">
              <div className="add-server-section__head">
                <span className="add-server-section__icon" aria-hidden>
                  <IconBridge width={20} height={20} />
                </span>
                <h3 className="add-server-section__title">{t("Основное")}</h3>
              </div>
              <div className="add-server-form__grid">
                <label className={fieldClass("name")}>
                  <span className="add-server-field__label">{t("Название")}</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Например, RU-мост Москва")} autoComplete="off" />
                  {errors.name ? <span className="add-server-field__error">{errors.name}</span> : null}
                </label>
                <label className="add-server-field">
                  <span className="add-server-field__label">{t("Заметка")}</span>
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("Хостер, тариф, особенности")} autoComplete="off" />
                </label>
              </div>
            </section>

            <section className="add-server-section">
              <div className="add-server-section__head">
                <span className="add-server-section__icon" aria-hidden>
                  <IconSsh />
                </span>
                <div>
                  <h3 className="add-server-section__title">{t("Подключение к мосту")}</h3>
                  <p className="add-server-section__sub">{t("По SSH панель ставит и обновляет Xray каскада")}</p>
                </div>
              </div>
              <div className="add-server-form__grid">
                <div className="add-server-field add-server-form__span-2">
                  <span className="add-server-field__label">{t("Источник")}</span>
                  <div className="add-server-auth-tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={source === "manual"}
                      className={`add-server-auth-tab ${source === "manual" ? "active" : ""}`}
                      onClick={() => setSource("manual")}
                    >
                      {t("✍️ IP и SSH вручную")}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={source === "server"}
                      className={`add-server-auth-tab ${source === "server" ? "active" : ""}`}
                      onClick={() => setSource("server")}
                      disabled={panelServers.length === 0}
                      title={panelServers.length === 0 ? t("В панели нет серверов") : undefined}
                    >
                      {t("🖥️ Сервер из панели")}
                    </button>
                  </div>
                </div>

                {source === "server" ? (
                  <label className={fieldClass("server_id", "add-server-form__span-2")}>
                    <span className="add-server-field__label">{t("Сервер панели")}</span>
                    <select value={serverId} onChange={(e) => setServerId(e.target.value)}>
                      <option value="">{t("— выберите —")}</option>
                      {panelServers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} · {p.host}
                        </option>
                      ))}
                    </select>
                    <span className="add-server-field__hint">{t("SSH-доступ берётся из настроек этого сервера")}</span>
                    {errors.server_id ? <span className="add-server-field__error">{errors.server_id}</span> : null}
                  </label>
                ) : (
                  <>
                    <label className={fieldClass("host", "add-server-form__span-2")}>
                      <span className="add-server-field__label">{t("IP или домен моста")}</span>
                      <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="203.0.113.10" autoComplete="off" />
                      <span className="add-server-field__hint">{t("Этот адрес получат клиенты в каскадных ссылках")}</span>
                      {errors.host ? <span className="add-server-field__error">{errors.host}</span> : null}
                    </label>
                    <label className="add-server-field">
                      <span className="add-server-field__label">{t("SSH пользователь")}</span>
                      <input value={sshUser} onChange={(e) => setSshUser(e.target.value)} placeholder="root" autoComplete="off" />
                    </label>
                    <label className={fieldClass("ssh_port")}>
                      <span className="add-server-field__label">{t("SSH порт")}</span>
                      <input value={sshPort} onChange={(e) => setSshPort(digits(e.target.value))} inputMode="numeric" autoComplete="off" />
                      {errors.ssh_port ? <span className="add-server-field__error">{errors.ssh_port}</span> : null}
                    </label>
                    <label className="add-server-field">
                      <span className="add-server-field__label">{t("SSH пароль")}</span>
                      <input
                        type="password"
                        value={sshPassword}
                        disabled={clearPassword}
                        onChange={(e) => setSshPassword(e.target.value)}
                        placeholder={server?.ssh_password_configured ? t("•••••• сохранён") : t("Пусто — вход по SSH-ключу")}
                        autoComplete="new-password"
                      />
                      {server?.ssh_password_configured ? (
                        <label className="cascade-modal-check">
                          <input type="checkbox" checked={clearPassword} onChange={(e) => setClearPassword(e.target.checked)} />
                          <span>{t("Удалить сохранённый пароль")}</span>
                        </label>
                      ) : (
                        <span className="add-server-field__hint">{t("Хранится зашифрованным, не показывается")}</span>
                      )}
                    </label>
                    <label className="add-server-field">
                      <span className="add-server-field__label">SHA256 host key</span>
                      <input value={hostKey} onChange={(e) => setHostKey(e.target.value)} placeholder={t("Необязательно")} autoComplete="off" />
                      <span className="add-server-field__hint">{t("Пусто — подтвердится при первом подключении")}</span>
                    </label>
                  </>
                )}
              </div>
            </section>

            <section className="add-server-section">
              <div className="add-server-section__head">
                <span className="add-server-section__icon" aria-hidden>
                  <IconNetwork />
                </span>
                <div>
                  <h3 className="add-server-section__title">{t("Входы и Reality")}</h3>
                  <p className="add-server-section__sub">{t("Порты на мосту, которые попадут в подписки клиентов")}</p>
                </div>
              </div>
              <div className={`add-server-form__grid cascade-modal-ports${errors.ports ? " add-server-field--error" : ""}`}>
                <label className="add-server-field">
                  <span className="add-server-field__label">KK-Auto</span>
                  <input value={autoPort} onChange={(e) => setAutoPort(digits(e.target.value))} inputMode="numeric" />
                </label>
                <label className="add-server-field">
                  <span className="add-server-field__label">{t("Основной вход")}</span>
                  <input value={mainPort} onChange={(e) => setMainPort(digits(e.target.value))} inputMode="numeric" />
                </label>
                <label className="add-server-field">
                  <span className="add-server-field__label">{t("Вход +AI")}</span>
                  <input value={aiPort} onChange={(e) => setAiPort(digits(e.target.value))} inputMode="numeric" />
                </label>
                <label className="add-server-field">
                  <span className="add-server-field__label">{t("API статистики")}</span>
                  <input value={apiPort} onChange={(e) => setApiPort(digits(e.target.value))} inputMode="numeric" />
                </label>
                {errors.ports ? <span className="add-server-field__error add-server-form__span-2">{errors.ports}</span> : null}
                <label className="add-server-field">
                  <span className="add-server-field__label">{t("SNI (маскировка)")}</span>
                  <input value={sni} onChange={(e) => setSni(e.target.value)} placeholder="www.microsoft.com" autoComplete="off" />
                </label>
                <label className="add-server-field">
                  <span className="add-server-field__label">Fingerprint</span>
                  <select value={fingerprint} onChange={(e) => setFingerprint(e.target.value)}>
                    {(FINGERPRINTS.includes(fingerprint) ? FINGERPRINTS : [fingerprint, ...FINGERPRINTS]).map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="add-server-field">
                  <span className="add-server-field__label">{t("Лимит памяти Xray, МБ")}</span>
                  <input value={memory} onChange={(e) => setMemory(digits(e.target.value))} inputMode="numeric" />
                </label>
                <div className="add-server-field">
                  <span className="add-server-field__label">{t("Reality-ключи")}</span>
                  <span className="cascade-modal-keys">
                    {server?.reality_public_key
                      ? `pbk ${server.reality_public_key.slice(0, 10)}… · sid ${server.reality_short_id || "—"}`
                      : t("Сгенерируются при первой синхронизации")}
                  </span>
                </div>
              </div>
            </section>
          </div>

          {submitError ? (
            <div className="flash err cascade-modal-error" role="alert">
              {submitError}
            </div>
          ) : null}
          <div className="modal-footer add-server-modal__footer">
            <button type="button" className="ghost add-server-modal__cancel" disabled={submitting} onClick={onClose}>
              {t("Отмена")}
            </button>
            <button type="submit" className="primary add-server-modal__submit" disabled={submitting}>
              {submitting ? (
                <>
                  <Spinner />
                  <span>{t("Сохраняем…")}</span>
                </>
              ) : isEdit ? (
                t("Сохранить")
              ) : (
                t("Добавить мост")
              )}
            </button>
          </div>
        </form>
      </div>
    </AdminModalBackdrop>
  );
}
