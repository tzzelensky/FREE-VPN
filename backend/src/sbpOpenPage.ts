import type { SbpBank } from "./sbpBanksStore.js";

const PHONE_RE = /^\+\d{10,15}$/;

/** Хост, который банки регистрируют для своих СБП-схем (bankXXXX://qr.nspk.ru/...). */
const SBP_DEEPLINK_HOST = "qr.nspk.ru";

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function formatPhone(phone: string): string {
  const m = /^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return m ? `+7 ${m[1]} ${m[2]}-${m[3]}-${m[4]}` : phone;
}

export function sanitizeSbpPhone(raw: unknown): string {
  const s = String(raw ?? "").trim();
  return PHONE_RE.test(s) ? s : "";
}

export function sanitizeSbpAmount(raw: unknown): number | undefined {
  if (raw == null || String(raw).trim() === "") return undefined;
  const n = Number(String(raw).trim().replace(",", "."));
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) return undefined;
  return Math.round(n * 100) / 100;
}

export type SbpOpenPageOptions = {
  /** Возврат после неудачной попытки (fallback из Android intent) — не редиректим повторно. */
  notFound?: boolean;
  /** Сумма перевода в рублях (для отображения и копирования). */
  amount?: number;
};

/**
 * Промежуточная https-страница: Telegram WebApp умеет открывать только http(s),
 * а приложения банков — по кастомной схеме (bankXXXX://) или Android intent.
 * Без package в intent: многие банки ставятся не из Google Play.
 */
const SAFE_BANK_SCHEMA_RE = /^[a-z][a-z0-9+.-]{1,40}$/i;
const FORBIDDEN_BANK_SCHEMAS = new Set(["javascript", "data", "vbscript", "file", "about", "blob"]);

function isSafeBankSchema(schema: unknown): boolean {
  const s = String(schema ?? "").trim();
  return SAFE_BANK_SCHEMA_RE.test(s) && !FORBIDDEN_BANK_SCHEMAS.has(s.toLowerCase());
}

function safeLogoUrl(raw: string | undefined): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol === "https:" || u.protocol === "http:") return u.toString();
  } catch {
    /* ignore */
  }
  return "";
}

export function renderSbpOpenPage(bank: SbpBank | null, phone: string, opts: SbpOpenPageOptions = {}): string {
  const safeBank = bank && isSafeBankSchema(bank.schema) ? bank : null;
  const notFound = opts.notFound === true;
  const safeAmount = sanitizeSbpAmount(opts.amount);
  const amountStr = safeAmount != null ? String(safeAmount) : "";
  const title = safeBank ? `Открываем ${safeBank.name}` : "Банк не найден";
  const schemeUrl = safeBank ? `${safeBank.schema}://${SBP_DEEPLINK_HOST}/` : "";
  const cfg = JSON.stringify({
    schema: safeBank?.schema ?? "",
    host: SBP_DEEPLINK_HOST,
    phone,
    amount: amountStr,
    auto: Boolean(safeBank) && !notFound,
  }).replace(/</g, "\\u003c");

  const amountBlock = amountStr
    ? `<div class="amount-row"><span class="cap">Сумма к переводу</span><b class="amount-val">${esc(amountStr)} ₽</b>
<button type="button" id="copy-amount" class="btn ghost">Скопировать сумму</button></div>`
    : "";

  const phoneBlock =
    phone || amountBlock
      ? `<div class="phone">${
          phone
            ? `<span class="cap">Номер для перевода</span><b>${esc(formatPhone(phone))}</b>
<button type="button" id="copy" class="btn ghost">Скопировать номер</button>`
            : ""
        }${amountBlock}</div>`
      : "";

  const status = notFound
    ? `Не получилось открыть приложение автоматически. Откройте приложение ${esc(safeBank?.name ?? "банка")} вручную и переведите по номеру ниже.`
    : "Открываем приложение банка…";

  const logo = safeLogoUrl(safeBank?.logoUrl);
  const body = safeBank
    ? `${logo ? `<img class="logo" src="${esc(logo)}" alt="" referrerpolicy="no-referrer">` : ""}
<h1>${esc(safeBank.name)}</h1>
<p class="sub" id="status">${status}</p>
<a class="btn" id="open" href="${esc(schemeUrl)}">${notFound ? "Попробовать ещё раз" : "Открыть приложение"}</a>
${phoneBlock}
<p class="hint">В приложении выберите «Перевод по номеру телефона», вставьте номер и вернитесь в бот, чтобы прикрепить чек.</p>`
    : `<h1>Банк не найден</h1><p class="sub">Вернитесь в бот и выберите банк ещё раз.</p>${phoneBlock}`;

  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#0f1623;color:#e8edf5}
main{width:100%;max-width:380px;text-align:center}
.logo{width:72px;height:72px;border-radius:18px;background:#fff;object-fit:contain;margin-bottom:12px}
h1{font-size:22px;margin:0 0 6px}
.sub{margin:0 0 20px;color:#9aa7ba;line-height:1.4}
.btn{display:block;width:100%;padding:15px;border:0;border-radius:14px;background:#3b82f6;color:#fff;
font-size:16px;font-weight:700;text-decoration:none;cursor:pointer}
.btn.ghost{background:#1e293b;margin-top:10px;font-size:15px}
.phone{margin-top:18px;padding:16px;border-radius:16px;background:#162033}
.phone .cap{display:block;font-size:13px;color:#9aa7ba}
.phone b{display:block;font-size:24px;margin-top:4px;letter-spacing:.5px}
.amount-row{margin-top:14px;padding-top:14px;border-top:1px solid rgba(148,163,184,.2)}
.amount-row .amount-val{font-size:22px}
.hint{font-size:14px;color:#9aa7ba;margin:18px 0 0;line-height:1.4}
</style></head>
<body><main>${body}</main>
<script>
(function(){
var c=${cfg};
var ua=navigator.userAgent||"";
var android=/Android/i.test(ua), ios=/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/.test(ua)&&"ontouchend" in document);
var open=document.getElementById("open"), status=document.getElementById("status");
var target="";
if(c.schema){
  if(android){
    var back=new URL(location.href);back.searchParams.set("nf","1");
    target="intent://"+c.host+"/#Intent;scheme="+c.schema+";S.browser_fallback_url="+encodeURIComponent(back.toString())+";end";
  }else{
    target=c.schema+"://"+c.host+"/";
  }
}
if(open&&target)open.setAttribute("href",target);
if(c.auto&&target&&(android||ios)){
  location.href=target;
  setTimeout(function(){if(status&&!document.hidden)status.textContent="Если приложение не открылось — нажмите кнопку ниже.";},2000);
}else if(c.auto&&status&&target){
  status.textContent="Откройте эту страницу на телефоне с установленным приложением банка.";
}
var copy=document.getElementById("copy");
function bindCopy(btn,val,okText,errText){
  if(!btn||!val)return;
  btn.addEventListener("click",function(){
    var done=function(){btn.textContent=okText;};
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(val).then(done,function(){fb();});}else fb();
    function fb(){var t=document.createElement("textarea");t.value=val;document.body.appendChild(t);t.select();
      try{document.execCommand("copy");done();}catch(e){btn.textContent=errText;}t.remove();}
  });
}
bindCopy(copy,c.phone,"Номер скопирован ✓","Скопируйте номер вручную");
bindCopy(document.getElementById("copy-amount"),c.amount,"Сумма скопирована ✓","Скопируйте сумму вручную");
})();
</script>
</body></html>`;
}
