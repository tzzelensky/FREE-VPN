import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyRealitySni,
  cancelRealityScan,
  getRealityScan,
  rollbackRealitySni,
  startRealityScan,
  uploadRealityScanCsv,
  verifyRealityCandidate,
  type RealityCandidateDto,
  type RealityScanDto,
  type RealityVerifyResultDto,
  type ServerSubscriptionSettingsDto,
} from "../api";
import Spinner from "./Spinner";
import { adminT, getAdminLanguage, useAdminI18n } from "../i18n/adminI18n";
import { dateLocaleForLang } from "../i18n/types";

type Props = {
  serverId: number;
  /** Несохранённые правки формы — применение SNI сохранит настройки из БД и затрёт их. */
  formDirty: boolean;
  onApplied: (settings: ServerSubscriptionSettingsDto) => void;
  onToast: (type: "ok" | "err", text: string) => void;
};

const POLL_MS = 4000;

const FLAG_LABELS: Record<string, string> = {
  own_ip: "IP самой ноды",
  ip_domain: "в сертификате IP",
  wildcard: "wildcard-сертификат",
  vpn_like: "похоже на VPN/прокси",
  not_tls13: "нет TLS 1.3",
  not_h2: "нет h2",
  weak_curve: "нет X25519",
};

function apiErrorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  try {
    const j = JSON.parse(raw) as { message?: string; error?: string };
    return j.message || j.error || raw;
  } catch {
    return raw;
  }
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(dateLocaleForLang(getAdminLanguage()));
}

function VerifyCell({ v }: { v: RealityVerifyResultDto | undefined }) {
  if (!v) return <span className="reality-scan__muted">{adminT("не проверен")}</span>;
  return (
    <div className="reality-scan-verify">
      <span className={`pill ${v.ok ? "ok" : "bad"}`}>{v.ok ? adminT("годен") : adminT("не годен")}</span>
      <span className="reality-scan-verify__meta">
        {v.http_code ?? "—"} · {v.latency_ms != null ? `${v.latency_ms} ${adminT("мс")}` : "—"}
        {v.group ? ` · ${v.group}` : ""}
      </span>
      {v.problems.map((p) => (
        <span key={p} className="field-hint err">
          {p}
        </span>
      ))}
      {v.warnings.map((w) => (
        <span key={w} className="reality-scan-verify__warn">
          {w}
        </span>
      ))}
    </div>
  );
}

export default function RealitySniScanner({ serverId, formDirty, onApplied, onToast }: Props) {
  const { t } = useAdminI18n();
  const [scan, setScan] = useState<RealityScanDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [threads, setThreads] = useState(2);
  const [timeoutSec, setTimeoutSec] = useState(5);
  const [showRejected, setShowRejected] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  const running = scan?.job?.status === "running";

  const refresh = useCallback(async () => {
    try {
      setScan(await getRealityScan(serverId));
    } catch (e) {
      onToastRef.current("err", apiErrorText(e));
    } finally {
      setLoading(false);
    }
  }, [serverId]);

  useEffect(() => {
    setLoading(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(t);
  }, [running, refresh]);

  const prevStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const st = scan?.job?.status;
    if (prevStatus.current === "running" && st && st !== "running") {
      if (st === "done") onToastRef.current("ok", adminT("Сканирование завершено: кандидатов {count}.", { count: scan?.candidates.length ?? 0 }));
      else if (st === "failed") onToastRef.current("err", scan?.job?.error || adminT("Сканирование завершилось с ошибкой."));
    }
    prevStatus.current = st;
  }, [scan]);

  const rows = useMemo(() => {
    const list = scan?.candidates ?? [];
    return showRejected ? list : list.filter((c) => c.usable);
  }, [scan, showRejected]);
  const rejectedCount = (scan?.candidates.length ?? 0) - (scan?.candidates.filter((c) => c.usable).length ?? 0);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      onToast("err", apiErrorText(e));
    } finally {
      setBusy(null);
    }
  }

  function handleStart() {
    if (
      !window.confirm(
        t("Нода просканирует TLS на 443 у всех 256 адресов своей /24. Это заметно провайдеру и соседям по подсети. Запустить?"),
      )
    )
      return;
    void run("start", async () => {
      setScan(await startRealityScan(serverId, { threads, timeout_sec: timeoutSec }));
      onToast("ok", t("Сканирование запущено на ноде."));
    });
  }

  function handleCancel() {
    void run("cancel", async () => {
      setScan(await cancelRealityScan(serverId));
      onToast("ok", t("Сканирование остановлено."));
    });
  }

  function handleFile(file: File | undefined) {
    if (!file) return;
    void run("upload", async () => {
      const text = await file.text();
      const next = await uploadRealityScanCsv(serverId, text);
      setScan(next);
      onToast("ok", t("CSV загружен: кандидатов {count}.", { count: next.candidates.length }));
    });
    if (fileRef.current) fileRef.current.value = "";
  }

  function handleVerify(c: RealityCandidateDto) {
    void run(`verify:${c.domain}`, async () => {
      const r = await verifyRealityCandidate(serverId, c.ip, c.domain);
      setScan(r.scan);
      onToast(
        r.result.ok ? "ok" : "err",
        r.result.ok ? t("{domain} годится для Reality.", { domain: c.domain }) : `${c.domain}: ${r.result.problems.join("; ")}`,
      );
    });
  }

  function handleApply(c: RealityCandidateDto) {
    const v = scan?.verified[c.domain];
    const force = Boolean(v && !v.ok);
    const text = force
      ? t("{domain} не прошёл проверку ({problems}). Всё равно применить? Xray на ноде будет перезапущен.", {
          domain: c.domain,
          problems: v!.problems.join("; "),
        })
      : t("Применить {domain} как Reality SNI/dest? Домен проверится ещё раз, затем Xray на ноде перезапустится.", {
          domain: c.domain,
        });
    if (!window.confirm(text)) return;
    void run(`apply:${c.domain}`, async () => {
      const r = await applyRealitySni(serverId, { domain: c.domain, ip: c.ip, force });
      setScan(r.scan);
      if (r.settings) onApplied(r.settings);
      onToast("ok", `${t("SNI {domain} применён.", { domain: c.domain })} ${r.server_apply.detail}`);
    });
  }

  function handleRollback() {
    if (!scan?.previous_sni) return;
    if (!window.confirm(t("Вернуть прежний SNI {sni}? Xray на ноде будет перезапущен.", { sni: scan.previous_sni }))) return;
    void run("rollback", async () => {
      const r = await rollbackRealitySni(serverId);
      setScan(r.scan);
      if (r.settings) onApplied(r.settings);
      onToast("ok", t("Возвращён SNI {sni}.", { sni: scan.previous_sni! }));
    });
  }

  if (loading && !scan) {
    return (
      <div className="reality-scan">
        <Spinner />
      </div>
    );
  }
  if (!scan) return null;

  const job = scan.job;
  const pct = job && job.total > 0 ? Math.min(100, Math.round((job.progress / job.total) * 100)) : 0;
  const cooldown = scan.cooldown_until && !running ? scan.cooldown_until : null;

  return (
    <div className="reality-scan" data-testid="reality-sni-scanner">
      <div className="server-sub-warn reality-scan__warn">
        {t("Сканер запускается на самой ноде и проверяет TLS на 443 у соседей по её /24 (256 адресов) — так находится сайт, который для провайдера выглядит «родным» для этой подсети. Сканирование заметно хостеру: не чаще раза в 30 минут, 1–3 потока. Если сканировать с ноды нельзя — запустите RealiTLScanner у себя и загрузите CSV.")}
      </div>

      <div className="reality-scan__current">
        <span>
          {t("Текущий SNI:")} <b className="mono">{scan.current_sni || "—"}</b>
        </span>
        {scan.applied_sni ? (
          <span className="reality-scan__muted">
            {t("применён из подбора {dt}, прежний:", { dt: fmtTime(scan.applied_at) })} <span className="mono">{scan.previous_sni}</span>
          </span>
        ) : null}
        {scan.previous_sni ? (
          <button type="button" className="btn btn-sm ghost" disabled={busy !== null} onClick={handleRollback}>
            {busy === "rollback" ? <Spinner /> : t("Вернуть прежний SNI")}
          </button>
        ) : null}
      </div>

      <div className="reality-scan__controls">
        <label className="reality-scan__opt">
          {t("Потоки")}
          <select className="input" value={threads} disabled={running} onChange={(e) => setThreads(Number(e.target.value))}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="reality-scan__opt">
          {t("Таймаут, с")}
          <select
            className="input"
            value={timeoutSec}
            disabled={running}
            onChange={(e) => setTimeoutSec(Number(e.target.value))}
          >
            {[3, 5, 8, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {running ? (
          <button type="button" className="btn btn-sm danger" disabled={busy !== null} onClick={handleCancel}>
            {busy === "cancel" ? <Spinner /> : t("Отмена")}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== null || !scan.vless_deployed || Boolean(cooldown)}
            title={!scan.vless_deployed ? t("Сначала разверните VLESS на сервере") : undefined}
            onClick={handleStart}
          >
            {busy === "start" ? <Spinner /> : t("Сканировать соседей /24")}
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm ghost"
          disabled={busy !== null || running}
          onClick={() => fileRef.current?.click()}
        >
          {busy === "upload" ? <Spinner /> : t("Загрузить CSV")}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(e) => handleFile(e.target.files?.[0])}
        />
      </div>
      {cooldown ? (
        <div className="server-sub-field__hint">{t("Следующее сканирование ноды — после {dt}.", { dt: fmtTime(cooldown) })}</div>
      ) : null}

      {job ? (
        <div className="reality-scan__job">
          <div className="reality-scan__job-head">
            <span>
              {job.source === "csv" ? "CSV" : t("Подсеть {cidr}", { cidr: job.cidr || "—" })} · {fmtTime(job.started_at)}
            </span>
            <span className={`pill ${job.status === "done" ? "ok" : job.status === "failed" ? "bad" : ""}`.trim()}>
              {job.status === "running"
                ? t("идёт")
                : job.status === "done"
                  ? t("готово")
                  : job.status === "cancelled"
                    ? t("отменено")
                    : t("ошибка")}
            </span>
          </div>
          {job.source === "node" ? (
            <div className="reality-scan__progress" aria-label={t("Прогресс сканирования")}>
              <div className="reality-scan__bar" style={{ width: `${pct}%` }} />
              <span className="reality-scan__progress-text">
                {job.progress} / {job.total}
              </span>
            </div>
          ) : null}
          {job.error ? <div className="field-hint err">{job.error}</div> : null}
          {scan.poll_error ? <div className="field-hint err">{t("Нода не ответила:")} {scan.poll_error}</div> : null}
        </div>
      ) : null}

      {scan.candidates.length > 0 ? (
        <>
          <div className="reality-scan__list-head">
            <span>
              {t("Кандидатов:")} {scan.candidates.length - rejectedCount}
              {rejectedCount > 0 ? `, ${t("отсеяно:")} ${rejectedCount}` : ""}
            </span>
            {rejectedCount > 0 ? (
              <label className="reality-scan__toggle">
                <input type="checkbox" checked={showRejected} onChange={(e) => setShowRejected(e.target.checked)} />
                {t("показать отсеянные")}
              </label>
            ) : null}
          </div>
          {formDirty ? (
            <div className="server-sub-field__hint">
              {t("В форме есть несохранённые изменения — сохраните или отмените их, чтобы применить SNI.")}
            </div>
          ) : null}
          <div className="reality-scan__table">
            <table>
              <thead>
                <tr>
                  <th>{t("Домен")}</th>
                  <th>IP</th>
                  <th>TLS</th>
                  <th>{t("Проверка")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const v = scan.verified[c.domain];
                  const isCurrent = scan.current_sni === c.domain;
                  return (
                    <tr key={`${c.ip}-${c.domain}`} className={c.usable ? "" : "reality-scan__row--rejected"}>
                      <td>
                        <span className="mono">{c.domain}</span>
                        <div className="reality-scan__muted">{c.issuer || "—"}</div>
                        <div className="reality-scan__flags">
                          {isCurrent ? <span className="pill ok">{t("текущий")}</span> : null}
                          {c.flags.map((f) => (
                            <span key={f} className="badge warn">
                              {FLAG_LABELS[f] ? t(FLAG_LABELS[f]) : f}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="mono">{c.ip}</td>
                      <td>
                        {c.tls} · {c.alpn || "—"}
                        <div className="reality-scan__muted">{c.curve || "—"}</div>
                      </td>
                      <td>
                        <VerifyCell v={v} />
                      </td>
                      <td>
                        <div className="reality-scan__actions">
                          <button
                            type="button"
                            className="btn btn-sm ghost"
                            disabled={busy !== null}
                            onClick={() => handleVerify(c)}
                          >
                            {busy === `verify:${c.domain}` ? <Spinner /> : t("Проверить")}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy !== null || formDirty || isCurrent || !c.usable || scan.security !== "reality"}
                            onClick={() => handleApply(c)}
                          >
                            {busy === `apply:${c.domain}` ? <Spinner /> : t("Применить")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : job?.status === "done" ? (
        <div className="server-sub-field__hint">{t("Сканер не нашёл в подсети сайтов с TLS 1.3 + h2.")}</div>
      ) : null}
    </div>
  );
}
