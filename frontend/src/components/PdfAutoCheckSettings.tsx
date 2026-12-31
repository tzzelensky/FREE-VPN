import { useState } from "react";
import {
  loadPdfReceiptUsages,
  testPdfReceiptParse,
  type PdfAutoCheckDto,
  type PdfReceiptTestResultDto,
  type PdfReceiptUsageDto,
  type ShopPaymentMethodsDto,
} from "../api";
import { formatPaymentPhone, isValidPaymentPhone, normalizePaymentPhone } from "../lib/shopPaymentMethods";
import { adminT, useAdminI18n } from "../i18n/adminI18n";
import Spinner from "./Spinner";

type Props = {
  value: PdfAutoCheckDto;
  paymentMethods: ShopPaymentMethodsDto;
  onChange: (next: PdfAutoCheckDto) => void;
};

const QUICK_AGE_MINUTES = [30, 60, 120, 360, 1440] as const;

function formatAgeLabel(min: number): string {
  if (min < 60) return adminT("{n} мин", { n: min });
  if (min % 60 === 0) return adminT("{n} ч", { n: min / 60 });
  return adminT("{n} мин", { n: min });
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error(adminT("Не удалось прочитать PDF-файл")));
    reader.readAsDataURL(file);
  });
}

function formatIsoShort(iso: string, lang: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  return d.toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
}

export default function PdfAutoCheckSettings({ value, paymentMethods, onChange }: Props) {
  const { t, lang } = useAdminI18n();
  const [recipientDraft, setRecipientDraft] = useState("");
  const [recipientErr, setRecipientErr] = useState("");
  const [testAmount, setTestAmount] = useState("");
  const [testing, setTesting] = useState(false);
  const [testErr, setTestErr] = useState("");
  const [testRes, setTestRes] = useState<PdfReceiptTestResultDto | null>(null);
  const [usagesOpen, setUsagesOpen] = useState(false);
  const [usagesLoading, setUsagesLoading] = useState(false);
  const [usagesErr, setUsagesErr] = useState("");
  const [usages, setUsages] = useState<PdfReceiptUsageDto[]>([]);

  const patch = (p: Partial<PdfAutoCheckDto>) => onChange({ ...value, ...p });

  const autoPhones = Array.from(
    new Set(
      (paymentMethods.custom ?? [])
        .filter((c) => c.kind === "phone" && c.enabled && isValidPaymentPhone(c.phone))
        .map((c) => normalizePaymentPhone(c.phone))
        .filter(Boolean),
    ),
  );

  const hasAnyRecipient = value.recipients.length > 0 || autoPhones.length > 0;

  function addRecipient() {
    const raw = recipientDraft.replace(/\s+/g, " ").trim();
    if (!raw) return;
    setRecipientErr("");
    if (value.recipients.length >= 20) {
      setRecipientErr(t("Можно указать не более 20 получателей."));
      return;
    }
    const normalizedPhone = isValidPaymentPhone(raw) ? normalizePaymentPhone(raw) : "";
    const entry = normalizedPhone || raw.slice(0, 120);
    if (value.recipients.some((r) => r.toLowerCase() === entry.toLowerCase())) {
      setRecipientErr(t("Такой получатель уже добавлен."));
      return;
    }
    patch({ recipients: [...value.recipients, entry] });
    setRecipientDraft("");
  }

  function removeRecipient(idx: number) {
    patch({ recipients: value.recipients.filter((_, i) => i !== idx) });
  }

  const screenshotsOn = value.screenshots_enabled !== false;

  async function onTestFileChange(file: File | null) {
    if (!file) return;
    setTestErr("");
    setTestRes(null);
    setTesting(true);
    try {
      const b64 = await fileToBase64(file);
      const amt = Number(testAmount);
      const res = await testPdfReceiptParse({
        pdf_base64: b64,
        ...(Number.isFinite(amt) && amt > 0 ? { expected_amount_rub: amt } : {}),
        recipients: value.recipients,
        max_age_minutes: value.max_age_minutes,
        screenshots_enabled: screenshotsOn,
      });
      setTestRes(res);
    } catch (e) {
      setTestErr(e instanceof Error ? e.message : String(e));
    } finally {
      setTesting(false);
    }
  }

  async function toggleUsages() {
    const next = !usagesOpen;
    setUsagesOpen(next);
    if (!next) return;
    setUsagesLoading(true);
    setUsagesErr("");
    try {
      const res = await loadPdfReceiptUsages(30);
      setUsages(res.usages ?? []);
    } catch (e) {
      setUsagesErr(e instanceof Error ? e.message : String(e));
    } finally {
      setUsagesLoading(false);
    }
  }

  return (
    <section
      id="shop-pdf-auto-check"
      className={`shop-redesign-card shop-pdf-check-card${value.enabled ? " is-active" : ""}`}
      style={{ animationDelay: "50ms" }}
    >
      <div className="shop-pdf-check__head">
        <div className="shop-pdf-check__head-left">
          <div className="shop-pdf-check__badge-icon" aria-hidden>
            🧾
          </div>
          <div className="shop-pdf-check__title-wrap">
            <h2>
              {t("Автопроверка чеков (PDF и скриншоты)")}
              <span className={`pill ${value.enabled ? "pill-online" : "pill-offline"}`}>
                {value.enabled ? t("Включено") : t("Выключено")}
              </span>
            </h2>
            <p>
              {t("Мгновенное подтверждение оплат в боте и WebApp по скриншоту перевода (AI Vision) или PDF-квитанции. Спорные чеки передаются администратору, как раньше.")}
            </p>
          </div>
        </div>
        <button
          type="button"
          className={`toggle ${value.enabled ? "on" : ""}`}
          title={value.enabled ? t("Автопроверка чеков включена") : t("Автопроверка чеков выключена")}
          aria-label={t("Включить автопроверку чеков")}
          aria-pressed={value.enabled}
          onClick={() => patch({ enabled: !value.enabled })}
        />
      </div>

      {!value.enabled ? (
        <div className="shop-pdf-check__off-preview">
          <span>
            {t("При включении бот проверяет банк, статус операции, сумму, дату/время, получателя и уникальность номера транзакции как по скриншотам/фото (через AI Vision), так и по PDF-квитанциям. Проверить реальные чеки можно ниже ещё до включения свитча.")}
          </span>
        </div>
      ) : (
        <div className="shop-pdf-check__body">
          {!hasAnyRecipient ? (
            <div className="shop-pdf-check__alert is-warn" role="status">
              <strong>{t("Не настроен получатель.")}</strong>{" "}
              {t("Добавьте имя или телефон получателя ниже (или включите способ оплаты по номеру телефона), иначе все чеки будут уходить администратору на ручную проверку.")}
            </div>
          ) : null}

          <div className="shop-pdf-check__grid">
            <div className="shop-pdf-check__box">
              <span className="shop-pdf-check__box-label">{t("👤 Получатели в чеке")}</span>
              <p className="field-hint" style={{ margin: 0 }}>
                {t("Укажите телефон, ФИО/имя получателя из чека (например,")} <code>Иван И.</code> {t("или")}{" "}
                <code>Иван Сергеевич И.</code>) {t("или маску карты")} <code>*1234</code>.
              </p>

              {autoPhones.length > 0 ? (
                <div className="shop-pdf-check__chips">
                  {autoPhones.map((phone) => (
                    <span key={`auto-${phone}`} className="shop-pdf-check__chip is-auto" title={t("Подтянуто из способов оплаты")}>
                      📱 {formatPaymentPhone(phone)}
                      <span className="shop-pdf-check__chip-sub">{t("из способов оплаты")}</span>
                    </span>
                  ))}
                </div>
              ) : null}

              {value.recipients.length > 0 ? (
                <div className="shop-pdf-check__chips">
                  {value.recipients.map((rec, idx) => (
                    <span key={`${rec}-${idx}`} className="shop-pdf-check__chip">
                      <span>{isValidPaymentPhone(rec) ? formatPaymentPhone(rec) : rec}</span>
                      <button
                        type="button"
                        className="shop-pdf-check__chip-del"
                        onClick={() => removeRecipient(idx)}
                        title={t("Удалить «{name}»", { name: rec })}
                        aria-label={t("Удалить «{name}»", { name: rec })}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              ) : autoPhones.length === 0 ? (
                <p className="field-hint" style={{ margin: 0 }}>
                  {t("Пока не добавлено ни одного получателя.")}
                </p>
              ) : null}

              <div className="shop-pdf-check__add-row">
                <input
                  type="text"
                  className="input"
                  value={recipientDraft}
                  onChange={(e) => {
                    setRecipientDraft(e.target.value);
                    if (recipientErr) setRecipientErr("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addRecipient();
                    }
                  }}
                  placeholder={t("Например: Иван И. или +79991234567")}
                  maxLength={120}
                  autoComplete="off"
                />
                <button type="button" className="primary" onClick={addRecipient} disabled={!recipientDraft.trim()}>
                  {t("Добавить")}
                </button>
              </div>
              {recipientErr ? <p className="shop-pdf-check__err-text">{recipientErr}</p> : null}
            </div>

            <div className="shop-pdf-check__box">
              <span className="shop-pdf-check__box-label">{t("⏱️ Режимы и окно времени")}</span>
              <div className="shop-toggle-row shop-pdf-check__subtoggle" style={{ borderTop: "none", paddingTop: 0 }}>
                <div>
                  <label>{t("Распознавать скриншоты и фото (AI Vision)")}</label>
                  <p className="field-hint" style={{ marginTop: "0.2rem" }}>
                    {t("Читает скриншоты экранов оплаты из Сбера, Т-Банка, Альфы, ВТБ, Озона и СБП через Gemini Vision.")}
                  </p>
                </div>
                <button
                  type="button"
                  className={`toggle toggle-sm ${screenshotsOn ? "on" : ""}`}
                  aria-label={t("Распознавать скриншоты и фото")}
                  aria-pressed={screenshotsOn}
                  onClick={() => patch({ screenshots_enabled: !screenshotsOn })}
                />
              </div>

              <div className="form-field" style={{ margin: 0 }}>
                <label htmlFor="pdf-check-max-age">{t("Допустимая давность чека (минут)")}</label>
                <div className="shop-pdf-check__age-row">
                  <input
                    id="pdf-check-max-age"
                    type="number"
                    className="input"
                    min={5}
                    max={1440}
                    step={5}
                    value={value.max_age_minutes}
                    onChange={(e) => {
                      const n = Math.floor(Number(e.target.value));
                      patch({
                        max_age_minutes: Number.isFinite(n) ? Math.max(5, Math.min(1440, n)) : 120,
                      });
                    }}
                  />
                  <span className="field-hint" style={{ margin: 0 }}>
                    {t("мин. (от 5 до 1440)")}
                  </span>
                </div>
                <div className="shop-pdf-check__quick-chips">
                  {QUICK_AGE_MINUTES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`shop-pdf-check__quick-btn${value.max_age_minutes === m ? " is-active" : ""}`}
                      onClick={() => patch({ max_age_minutes: m })}
                    >
                      {formatAgeLabel(m)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="shop-toggle-row shop-pdf-check__subtoggle">
                <div>
                  <label>{t("Уведомлять админа об автоподтверждении")}</label>
                  <p className="field-hint" style={{ marginTop: "0.2rem" }}>
                    {t("Отправляет короткое инфо-сообщение без кнопок, когда чек подтвердился автоматически.")}
                  </p>
                </div>
                <button
                  type="button"
                  className={`toggle toggle-sm ${value.notify_admin_on_auto_confirm ? "on" : ""}`}
                  aria-label={t("Уведомлять админа об автоподтверждении")}
                  aria-pressed={value.notify_admin_on_auto_confirm}
                  onClick={() => patch({ notify_admin_on_auto_confirm: !value.notify_admin_on_auto_confirm })}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="shop-pdf-check__tools">
        <div className="shop-pdf-check__test-box">
          <div className="shop-pdf-check__test-head">
            <div>
              <strong>{t("🧪 Проверить распознавание чека (скриншот или PDF)")}</strong>
              <p className="field-hint" style={{ margin: "0.15rem 0 0" }}>
                {t("Загрузите скриншот (PNG/JPG/WEBP) или PDF-чек из банка — проверка учитывает текущие настройки получателей и окна времени.")}
              </p>
            </div>
            <div className="shop-pdf-check__test-controls">
              <input
                type="number"
                className="input shop-pdf-check__test-amount"
                placeholder={t("Сумма, ₽")}
                min={1}
                value={testAmount}
                onChange={(e) => setTestAmount(e.target.value)}
              />
              <label className="shop-pdf-check__upload-btn">
                <input
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp"
                  hidden
                  disabled={testing}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    e.target.value = "";
                    void onTestFileChange(file);
                  }}
                />
                {testing ? (
                  <>
                    <Spinner /> {t("Проверка…")}
                  </>
                ) : (
                  t("Загрузить чек (PDF / скрин)")
                )}
              </label>
            </div>
          </div>

          {testErr ? <div className="flash err">{testErr}</div> : null}

          {testRes ? (
            <>
              <div
                className={`shop-pdf-check__verdict ${
                  testRes.would_auto_confirm && !testRes.needs_admin_review ? "is-ok" : "is-warn"
                }`}
                role="status"
              >
                {testRes.would_auto_confirm
                  ? testRes.needs_admin_review
                    ? t("⚠️ Чек автоподтвердится с алертом админу на перепроверку ({reasons})", {
                        reasons: (testRes.review_reasons ?? []).join(", ") || t("нет № чека/даты"),
                      })
                    : t("✅ Чек распознан и пройдёт автопроверку")
                  : t("⚠️ Чек уйдёт администратору: {reason}", {
                      reason: testRes.failure_reason || t("не прошёл автопроверку"),
                    })}
              </div>
              <div className="shop-pdf-check__test-result">
                <div className="shop-pdf-check__test-item">
                  <span>{t("Банк")}</span>
                  <strong>
                    {testRes.bank ? testRes.bank_label : t("Не распознан")}
                    {testRes.source === "screenshot"
                      ? ` · ${t("Скриншот")}`
                      : testRes.source === "pdf_vision"
                        ? " · PDF + AI"
                        : " · PDF"}
                  </strong>
                </div>
                <div className="shop-pdf-check__test-item">
                  <span>{t("Статус")}</span>
                  <strong className={testRes.status_ok && testRes.lines_count > 0 ? "is-ok" : "is-bad"}>
                    {testRes.lines_count === 0
                      ? testRes.source === "screenshot"
                        ? t("Не распознан")
                        : t("Нет текстового слоя")
                      : testRes.status_ok
                        ? t("Успешно")
                        : testRes.status_reason || t("Не подтверждён")}
                  </strong>
                </div>
                <div className="shop-pdf-check__test-item">
                  <span>{t("Сумма")}</span>
                  <strong
                    className={
                      testRes.amount_matches === true
                        ? "is-ok"
                        : testRes.amount_matches === false
                          ? "is-bad"
                          : ""
                    }
                  >
                    {testRes.amount_rub != null ? `${testRes.amount_rub} ₽` : "—"}
                  </strong>
                </div>
                <div className="shop-pdf-check__test-item">
                  <span>{t("Дата и время")}</span>
                  <strong className={testRes.date_valid ? "is-ok" : "is-warn"}>
                    {testRes.date_raw ?? "—"} {testRes.date_raw ? (testRes.date_valid ? "✓" : `(${t("вне окна")})`) : ""}
                  </strong>
                </div>
                <div className="shop-pdf-check__test-item">
                  <span>{t("Получатель")}</span>
                  <strong className={testRes.recipient_matched ? "is-ok" : "is-warn"}>
                    {[...testRes.recipient_phones, ...testRes.recipient_names, ...testRes.recipient_card_last4.map((c) => `*${c}`)].join(
                      " · ",
                    ) || "—"}
                    {testRes.recipient_matched_by ? ` (${t("совпало:")} ${testRes.recipient_matched_by})` : ""}
                  </strong>
                </div>
                <div className="shop-pdf-check__test-item">
                  <span>{t("№ транзакции")}</span>
                  <strong className={testRes.duplicate ? "is-bad" : ""}>
                    {testRes.tx_id ?? "—"}
                    {testRes.duplicate ? ` (${t("дубликат:")} ${testRes.duplicate_session_id})` : ""}
                  </strong>
                </div>
              </div>
            </>
          ) : null}
        </div>

        <div className="shop-pdf-check__usages-wrap">
          <button type="button" className="ghost btn-sm" onClick={() => void toggleUsages()}>
            {usagesOpen ? t("Скрыть журнал авто-чеков") : t("Показать журнал авто-чеков")}
          </button>
          {usagesOpen ? (
            <div className="shop-pdf-check__usages-box">
              {usagesLoading ? (
                <div className="shop-pdf-check__usages-state">
                  <Spinner /> {t("Загрузка…")}
                </div>
              ) : usagesErr ? (
                <div className="flash err">{usagesErr}</div>
              ) : usages.length === 0 ? (
                <p className="field-hint" style={{ margin: 0 }}>
                  {t("Пока нет автоподтверждённых чеков.")}
                </p>
              ) : (
                <div className="shop-pdf-check__usages-list">
                  {usages.map((u) => (
                    <div key={`${u.tx_key}-${u.session_id}`} className="shop-pdf-check__usage-row">
                      <span className="pill pill-online">
                        {u.bank_label || (u.bank === "sber" ? t("Сбер") : u.bank === "tbank" ? t("Т-Банк") : u.bank)}
                      </span>
                      <span className="pill">{u.source === "screenshot" ? t("Скрин") : "PDF"}</span>
                      {u.needs_admin_review ? <span className="pill pill-offline">{t("перепроверка")}</span> : null}
                      <strong>{u.amount_rub} ₽</strong>
                      <code>{u.tx_id}</code>
                      <span className="shop-pdf-check__usage-meta">
                        TG {u.tg_user_id} · {formatIsoShort(u.used_at, lang)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
