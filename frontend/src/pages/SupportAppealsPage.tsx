import { useCallback, useEffect, useState } from "react";
import PageLoadingState from "../components/PageLoadingState";
import PageSectionHero from "../components/PageSectionHero";
import SettingsToggleRow from "../components/SettingsToggleRow";
import AiChip, { IconSparkle } from "../components/AiChip";
import { useModalEscape } from "../hooks/useModalEscape";
import { adminT, useAdminI18n } from "../i18n/adminI18n";
import {
  completeSupportAppeal,
  deleteSupportAppeal,
  improveSupportAppealText,
  loadSupportAppeals,
  saveSupportAppealsConfig,
  supportAppealPhotoUrl,
  supportAppealReplyPhotoUrl,
  takeSupportAppeal,
  type SupportAppealDto,
  type SupportAppealsConfigDto,
} from "../api";

type PhotoViewerState = {
  appealId: string;
  kind: "user" | "reply";
  index: number;
  total: number;
};

function statusLabel(s: SupportAppealDto["status"]): string {
  if (s === "new") return adminT("Новое");
  if (s === "ai_answered") return adminT("Ответил AI");
  if (s === "in_progress") return adminT("В работе");
  return adminT("Закрыто");
}

function userLabel(a: SupportAppealDto): string {
  if (a.tg_username) return `@${a.tg_username.replace(/^@/, "")}`;
  if (a.tg_first_name) return a.tg_first_name;
  return `TG ${a.tg_user_id}`;
}

function formatWhen(iso: string, lang: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  return d.toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function photoCount(a: SupportAppealDto): number {
  return a.photo_count ?? a.photo_file_ids.length + (a.photo_paths?.length ?? 0);
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

async function fileToDataUrl(file: File): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error(adminT("Не удалось прочитать фото")));
    r.onload = () => resolve(String(r.result ?? ""));
    r.readAsDataURL(file);
  });
}

async function compressImage(file: File): Promise<{ base64: string; mime: string; name: string }> {
  if (!file.type.startsWith("image/")) {
    return { base64: await fileToDataUrl(file), mime: file.type || "application/octet-stream", name: file.name };
  }
  const imageBitmap = await createImageBitmap(file);
  const maxSide = 1280;
  const scale = Math.min(1, maxSide / Math.max(imageBitmap.width, imageBitmap.height));
  const w = Math.max(1, Math.round(imageBitmap.width * scale));
  const h = Math.max(1, Math.round(imageBitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(adminT("Не удалось обработать фото."));
  ctx.drawImage(imageBitmap, 0, 0, w, h);
  imageBitmap.close();
  return { base64: canvas.toDataURL("image/jpeg", 0.72), mime: "image/jpeg", name: "reply.jpg" };
}

export default function SupportAppealsPage() {
  const { t, lang } = useAdminI18n();
  const [appeals, setAppeals] = useState<SupportAppealDto[]>([]);
  const [config, setConfig] = useState<SupportAppealsConfigDto>({ enabled: true, ai_first_line_enabled: false });
  const [savingAiCfg, setSavingAiCfg] = useState(false);
  const [loading, setLoading] = useState(true);
  const [takingId, setTakingId] = useState<string | null>(null);
  const [viewAppeal, setViewAppeal] = useState<SupportAppealDto | null>(null);
  const [completeAppeal, setCompleteAppeal] = useState<SupportAppealDto | null>(null);
  const [completeText, setCompleteText] = useState("");
  const [completePhotos, setCompletePhotos] = useState<File[]>([]);
  const [completeBusy, setCompleteBusy] = useState(false);
  const [completeFormError, setCompleteFormError] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [textBeforeAi, setTextBeforeAi] = useState<string | null>(null);
  const [aiError, setAiError] = useState("");
  const [photoViewer, setPhotoViewer] = useState<PhotoViewerState | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useModalEscape(() => {
    if (photoViewer) {
      setPhotoViewer(null);
      return;
    }
    if (completeAppeal && !completeBusy) {
      setCompleteAppeal(null);
      return;
    }
    if (viewAppeal) setViewAppeal(null);
  }, Boolean(photoViewer || completeAppeal || viewAppeal));

  const refresh = useCallback(async () => {
    setLoading(true);
    setMsg(null);
    try {
      const r = await loadSupportAppeals();
      setAppeals(r.appeals ?? []);
      if (r.config) setConfig(r.config);
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!photoViewer) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "ArrowLeft") {
        setPhotoViewer((v) => (v && v.index > 0 ? { ...v, index: v.index - 1 } : v));
      }
      if (e.key === "ArrowRight") {
        setPhotoViewer((v) => (v && v.index < v.total - 1 ? { ...v, index: v.index + 1 } : v));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [photoViewer]);

  async function onTake(id: string) {
    setTakingId(id);
    setMsg(null);
    try {
      const r = await takeSupportAppeal(id);
      setAppeals((prev) => prev.map((a) => (a.id === id ? r.appeal : a)));
      setMsg({ type: "ok", text: t("Обращение взято в работу. Пользователю отправлено уведомление.") });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setTakingId(null);
    }
  }

  function openComplete(a: SupportAppealDto) {
    setCompleteAppeal(a);
    setCompleteText("");
    setCompletePhotos([]);
    setCompleteFormError("");
    setAiBusy(false);
    setTextBeforeAi(null);
    setAiError("");
  }

  async function runImproveReply() {
    const draft = completeText.trim();
    if (!draft || completeBusy || aiBusy) return;
    setAiError("");
    setAiBusy(true);
    const snapshot = completeText;
    try {
      const { improved } = await improveSupportAppealText(draft);
      const next = improved.trim();
      if (!next) {
        setAiError(t("ИИ вернул пустой текст."));
        return;
      }
      setTextBeforeAi(snapshot);
      setCompleteText(next);
    } catch (e) {
      setAiError(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  }

  async function submitComplete() {
    if (!completeAppeal) return;
    const reply_text = completeText.trim();
    if (!reply_text) {
      setCompleteFormError(t("Введите текст ответа пользователю."));
      return;
    }
    setCompleteFormError("");
    setCompleteBusy(true);
    setMsg(null);
    try {
      const photos: Array<{ base64: string; mime?: string; name?: string }> = [];
      for (const f of completePhotos.slice(0, 5)) {
        const c = await compressImage(f);
        photos.push({ base64: c.base64, mime: c.mime, name: c.name });
      }
      const r = await completeSupportAppeal(completeAppeal.id, { reply_text, photos });
      setAppeals((prev) => prev.map((a) => (a.id === completeAppeal.id ? r.appeal : a)));
      setCompleteAppeal(null);
      setMsg({ type: "ok", text: t("Обращение завершено. Пользователю отправлен ответ в Telegram.") });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setCompleteBusy(false);
    }
  }

  function photoUrlFor(view: PhotoViewerState): string {
    return view.kind === "user"
      ? supportAppealPhotoUrl(view.appealId, view.index)
      : supportAppealReplyPhotoUrl(view.appealId, view.index);
  }

  function openPhotoViewer(a: SupportAppealDto, kind: "user" | "reply", index: number) {
    const total = kind === "user" ? photoCount(a) : (a.admin_reply_photo_paths?.length ?? 0);
    if (total <= 0) return;
    setPhotoViewer({ appealId: a.id, kind, index: Math.min(index, total - 1), total });
  }

  async function onDeleteAppeal(id: string) {
    if (!window.confirm(t("Удалить это обращение? Данные и вложения будут удалены безвозвратно."))) return;
    setDeletingId(id);
    setMsg(null);
    try {
      await deleteSupportAppeal(id);
      setAppeals((prev) => prev.filter((a) => a.id !== id));
      if (viewAppeal?.id === id) setViewAppeal(null);
      if (photoViewer?.appealId === id) setPhotoViewer(null);
      setMsg({ type: "ok", text: t("Обращение удалено.") });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setDeletingId(null);
    }
  }

  async function onToggleAiFirstLine() {
    setSavingAiCfg(true);
    setMsg(null);
    try {
      const next = await saveSupportAppealsConfig({
        ...config,
        ai_first_line_enabled: !config.ai_first_line_enabled,
      });
      setConfig(next);
      setMsg({
        type: "ok",
        text: next.ai_first_line_enabled
          ? t("AI-первая линия поддержки (DeepSeek) включена.")
          : t("AI-первая линия поддержки выключена."),
      });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setSavingAiCfg(false);
    }
  }

  function statusBadgeClass(status: SupportAppealDto["status"]): string {
    if (status === "new") return "badge warn";
    if (status === "ai_answered") return "badge ok";
    if (status === "in_progress") return "badge ok";
    return "badge muted";
  }

  function renderAppealActions(a: SupportAppealDto) {
    return (
      <div className="appeals-row-actions">
        <button
          type="button"
          className="ghost appeals-icon-btn"
          title={t("Просмотреть обращение")}
          aria-label={t("Просмотреть обращение")}
          onClick={() => setViewAppeal(a)}
        >
          <EyeIcon />
          {photoCount(a) > 0 ? <span className="appeals-photo-badge">{photoCount(a)}</span> : null}
        </button>
        {a.status === "new" || a.status === "ai_answered" ? (
          <button type="button" className="primary" disabled={takingId === a.id} onClick={() => void onTake(a.id)}>
            {takingId === a.id ? "…" : t("Взять в работу")}
          </button>
        ) : a.status === "in_progress" ? (
          <button type="button" className="ghost" onClick={() => openComplete(a)}>
            {t("Завершить")}
          </button>
        ) : null}
        <button
          type="button"
          className="ghost appeals-delete-btn"
          disabled={deletingId === a.id}
          onClick={() => void onDeleteAppeal(a.id)}
        >
          {deletingId === a.id ? "…" : t("Удалить")}
        </button>
      </div>
    );
  }

  function renderPhotoGrid(a: SupportAppealDto, kind: "user" | "reply") {
    const count =
      kind === "user"
        ? photoCount(a)
        : (a.admin_reply_photo_paths?.length ?? 0);
    if (count <= 0) return <p className="sub">{t("Нет вложений.")}</p>;
    return (
      <div className="appeals-photo-grid">
        {Array.from({ length: count }, (_, i) => {
          const src =
            kind === "user" ? supportAppealPhotoUrl(a.id, i) : supportAppealReplyPhotoUrl(a.id, i);
          return (
            <button
              key={`${kind}-${i}`}
              type="button"
              className="appeals-photo-thumb"
              title={t("Открыть фото")}
              onClick={() => openPhotoViewer(a, kind, i)}
            >
              <img src={src} alt="" loading="lazy" />
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <>
      <PageSectionHero
        title={t("Обращения")}
        helpCards={[
          {
            kicker: t("Тикеты"),
            title: t("Обращения в поддержку"),
            text: t("Заявки из бота и WebApp: статусы, очередь и история."),
          },
          {
            kicker: t("Вложения"),
            title: t("Фото и файлы"),
            text: t("Просмотр вложений пользователя прямо в панели."),
          },
          {
            kicker: t("Ответ"),
            title: t("Ответ пользователю"),
            text: t("Ответ в Telegram с текстом и при необходимости фото."),
          },
        ]}
        actions={
          <>
            <button
              type="button"
              className="ghost"
              disabled={loading}
              onClick={() => void refresh()}
              aria-label={t("Обновить обращения")}
              style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}
            >
              <svg
                className={`servers-refresh-icon ${loading ? "is-spinning" : ""}`}
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                aria-hidden
              >
                <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
              </svg>
              <span>{loading ? t("Обновление…") : t("Обновить")}</span>
            </button>
          </>
        }
      >
        {msg ? <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`}>{msg.text}</div> : null}
      </PageSectionHero>

      <section className="panel" style={{ marginTop: "1rem" }}>
        <SettingsToggleRow
          label={t("AI-первая линия поддержки (DeepSeek)")}
          hint={t("Типовые вопросы из бота и WebApp получают быстрый автоответ с кнопками «Помогло — закрыть» / «Проблема не решена». Оплата, возвраты и фото всегда передаются человеку.")}
          on={Boolean(config.ai_first_line_enabled)}
          disabled={savingAiCfg}
          onToggle={() => void onToggleAiFirstLine()}
        />
      </section>

      <section className="panel appeals-panel" style={{ marginTop: "1rem" }}>
          <h2 style={{ marginTop: 0 }}>{t("Список обращений")}</h2>
          {loading ? (
            <PageLoadingState />
          ) : appeals.length === 0 ? (
            <p className="sub">{t("Обращений пока нет.")}</p>
          ) : (
            <>
              <div className="appeals-mobile-list" aria-label={t("Список обращений")}>
              {appeals.map((a) => (
                <article key={a.id} className="appeals-mobile-card">
                  <div className="appeals-mobile-card-head">
                    <time className="appeals-mobile-date">{formatWhen(a.created_at, lang)}</time>
                    <span className={statusBadgeClass(a.status)}>{statusLabel(a.status)}</span>
                  </div>
                  <div className="appeals-user-cell">{userLabel(a)}</div>
                  <p className="appeals-mobile-text">{a.text_preview ?? a.text}</p>
                  <div className="appeals-mobile-meta">
                    <span>{a.source === "webapp" ? "WebApp" : t("Бот")}</span>
                    {photoCount(a) > 0 ? <span className="appeals-mobile-photos">📷 {photoCount(a)}</span> : null}
                  </div>
                  {renderAppealActions(a)}
                </article>
              ))}
            </div>
            <div className="table-wrap appeals-table-wrap">
              <table className="data-table appeals-table">
                <thead>
                  <tr>
                    <th>{t("Дата")}</th>
                    <th>{t("Пользователь")}</th>
                    <th>{t("Источник")}</th>
                    <th>{t("Статус")}</th>
                    <th aria-label={t("Просмотр")} />
                    <th>{t("Действия")}</th>
                  </tr>
                </thead>
                <tbody>
                  {appeals.map((a) => (
                    <tr key={a.id}>
                      <td className="appeals-td-nowrap">{formatWhen(a.created_at, lang)}</td>
                      <td>
                        <div className="appeals-user-cell">{userLabel(a)}</div>
                        <div className="appeals-text-preview" title={a.text}>
                          {a.text_preview ?? (a.text.length > 80 ? `${a.text.slice(0, 80)}…` : a.text)}
                        </div>
                      </td>
                      <td className="appeals-td-nowrap">{a.source === "webapp" ? "WebApp" : t("Бот")}</td>
                      <td className="appeals-td-nowrap">
                        <span className={statusBadgeClass(a.status)}>{statusLabel(a.status)}</span>
                      </td>
                      <td className="appeals-td-actions">
                        <button
                          type="button"
                          className="ghost appeals-icon-btn"
                          title={t("Просмотреть обращение")}
                          aria-label={t("Просмотреть обращение")}
                          onClick={() => setViewAppeal(a)}
                        >
                          <EyeIcon />
                          {photoCount(a) > 0 ? <span className="appeals-photo-badge">{photoCount(a)}</span> : null}
                        </button>
                      </td>
                      <td className="appeals-td-actions">
                        <div className="appeals-row-actions appeals-row-actions-inline">
                          {a.status === "new" ? (
                            <button
                              type="button"
                              className="primary"
                              disabled={takingId === a.id}
                              onClick={() => void onTake(a.id)}
                            >
                              {takingId === a.id ? "…" : t("Взять в работу")}
                            </button>
                          ) : a.status === "in_progress" ? (
                            <button type="button" className="ghost" onClick={() => openComplete(a)}>
                              {t("Завершить")}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="ghost appeals-delete-btn"
                            disabled={deletingId === a.id}
                            onClick={() => void onDeleteAppeal(a.id)}
                          >
                            {deletingId === a.id ? "…" : t("Удалить")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {viewAppeal ? (
        <div className="modal-backdrop">
          <div className="modal appeals-view-modal">
            <div className="modal-head">
              <h2>{t("Обращение")}</h2>
              <button type="button" className="ghost modal-close" onClick={() => setViewAppeal(null)}>
                ×
              </button>
            </div>
            <div className="modal-body">
              <p className="sub" style={{ marginTop: 0 }}>
                {userLabel(viewAppeal)} · {viewAppeal.source === "webapp" ? "WebApp" : t("Бот")} · {formatWhen(viewAppeal.created_at, lang)}
              </p>
              <div className="appeals-view-text">{viewAppeal.text}</div>
              <h3 className="appeals-view-subtitle">{t("Вложения пользователя")}</h3>
              {renderPhotoGrid(viewAppeal, "user")}
              {viewAppeal.status === "closed" && viewAppeal.admin_reply_text ? (
                <>
                  <h3 className="appeals-view-subtitle">{t("Ответ администратора")}</h3>
                  <div className="appeals-view-text">{viewAppeal.admin_reply_text}</div>
                  {renderPhotoGrid(viewAppeal, "reply")}
                </>
              ) : null}
            </div>
            <div className="modal-footer appeals-modal-footer">
              {viewAppeal.status === "in_progress" ? (
                <button type="button" className="primary" onClick={() => { setViewAppeal(null); openComplete(viewAppeal); }}>
                  {t("Завершить обращение")}
                </button>
              ) : null}
              <button
                type="button"
                className="ghost appeals-delete-btn"
                disabled={deletingId === viewAppeal.id}
                onClick={() => void onDeleteAppeal(viewAppeal.id)}
              >
                {deletingId === viewAppeal.id ? t("Удаление…") : t("Удалить обращение")}
              </button>
              <button type="button" className="ghost" onClick={() => setViewAppeal(null)}>
                {t("Закрыть")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {completeAppeal ? (
        <div className="modal-backdrop">
          <div className="modal appeals-complete-modal">
            <div className="modal-head">
              <h2>{t("Завершить обращение")}</h2>
              <button type="button" className="ghost modal-close" disabled={completeBusy} onClick={() => setCompleteAppeal(null)}>
                ×
              </button>
            </div>
            <div className="modal-body">
              <p className="sub" style={{ marginTop: 0 }}>
                {t("Сообщение уйдёт пользователю {user} в Telegram.", { user: userLabel(completeAppeal) })}
              </p>
              <div className="form-field" style={{ marginTop: "0.75rem" }}>
                <label>{t("Ответ пользователю")}</label>
                <div className="comms-wiz-textarea-wrap">
                  <textarea
                    className="comms-textarea comms-wiz-textarea"
                    rows={6}
                    value={completeText}
                    onChange={(e) => {
                      setCompleteFormError("");
                      setCompleteText(e.target.value);
                    }}
                    placeholder={t("Текст ответа…")}
                    maxLength={8000}
                    disabled={completeBusy || aiBusy}
                  />
                  <AiChip
                    label={t("Улучшить текст")}
                    expand="left"
                    busy={aiBusy}
                    disabled={completeBusy || aiBusy || !completeText.trim()}
                    onClick={() => void runImproveReply()}
                  >
                    <IconSparkle />
                  </AiChip>
                </div>
                {textBeforeAi != null ? (
                  <button
                    type="button"
                    className="ghost btn-sm comms-wiz-ai-revert"
                    disabled={completeBusy || aiBusy}
                    onClick={() => setCompleteText(textBeforeAi)}
                  >
                    {t("Вернуть до обработки")}
                  </button>
                ) : null}
                {aiError ? <p className="field-hint err">{aiError}</p> : null}
                {completeFormError ? <p className="field-hint err">{completeFormError}</p> : null}
              </div>
              <div className="form-field" style={{ marginTop: "0.65rem" }}>
                <label>{t("Фото к ответу (необязательно)")}</label>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={completeBusy || completePhotos.length >= 5}
                  onChange={(e) => {
                    const list = Array.from(e.target.files ?? []);
                    setCompletePhotos((prev) => [...prev, ...list].slice(0, 5));
                    e.target.value = "";
                  }}
                />
                <p className="field-hint">
                  {completePhotos.length ? t("Файлов: {count}", { count: completePhotos.length }) : t("До 5 изображений")}
                </p>
              </div>
            </div>
            <div className="modal-footer appeals-modal-footer">
              <button type="button" className="ghost" disabled={completeBusy} onClick={() => setCompleteAppeal(null)}>
                {t("Отмена")}
              </button>
              <button type="button" className="primary" disabled={completeBusy} onClick={() => void submitComplete()}>
                {completeBusy ? t("Отправка…") : t("Завершить и отправить")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {photoViewer ? (
        <div className="modal-backdrop appeals-photo-backdrop">
          <div className="appeals-photo-viewer">
            <button type="button" className="ghost appeals-photo-viewer-close" aria-label={t("Закрыть")} onClick={() => setPhotoViewer(null)}>
              ×
            </button>
            <div className="appeals-photo-viewer-stage">
              {photoViewer.index > 0 ? (
                <button
                  type="button"
                  className="ghost appeals-photo-nav appeals-photo-nav-prev"
                  aria-label={t("Предыдущее фото")}
                  onClick={() => setPhotoViewer({ ...photoViewer, index: photoViewer.index - 1 })}
                >
                  ‹
                </button>
              ) : null}
              <img
                key={`${photoViewer.appealId}-${photoViewer.kind}-${photoViewer.index}`}
                src={photoUrlFor(photoViewer)}
                alt=""
                className="appeals-photo-viewer-img"
              />
              {photoViewer.index < photoViewer.total - 1 ? (
                <button
                  type="button"
                  className="ghost appeals-photo-nav appeals-photo-nav-next"
                  aria-label={t("Следующее фото")}
                  onClick={() => setPhotoViewer({ ...photoViewer, index: photoViewer.index + 1 })}
                >
                  ›
                </button>
              ) : null}
            </div>
            <div className="appeals-photo-viewer-bar">
              <span className="sub">
                {photoViewer.index + 1} / {photoViewer.total}
              </span>
              <a
                className="ghost appeals-photo-download"
                href={photoUrlFor(photoViewer)}
                download={`appeal-${photoViewer.appealId}-${photoViewer.kind}-${photoViewer.index + 1}.jpg`}
              >
                {t("Скачать")}
              </a>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
