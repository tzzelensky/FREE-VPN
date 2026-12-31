import { projectTimezone } from "../projectTime.js";
import type { UserRow } from "../db.js";
import { findUsersByTelegramChatId, getUser, userHasActiveSubscription } from "../db.js";
import { publicBrandName } from "../publicBrand.js";
import { answerWidgetQuery, editMessageWidgetData, sendTelegramWidget } from "./api.js";
import { formatDaysRu, subscriptionPublicName } from "./format.js";
import { backHomeRow, publicSubscriptionUrl, subscriptionClientButtonsRow } from "./keyboards.js";
import { ensureReplyKeyboardRemoved, sendBotMenuMessage } from "./mainMenuSend.js";
import type { MenuBannerUser } from "./menuBannerImage.js";
import { formatBotSubscriptionInfoHtml } from "./subscriptionInfo.js";
import type { WidgetQueryUpdate } from "./widgetMonitor.js";

/**
 * Вариант 3: Modern Bento Grid & SaaS — интерактивный HTML-виджет подписки (Telegram Bot API 10.4).
 * Все русские надписи в HTML-разметке представлены сущностями (HTML entities),
 * чтобы предотвратить искажение кодировок в песочницах клиентов Telegram (QuickJS/WebKit).
 */
function escAsciiHtml(s: string): string {
  return String(s ?? "").replace(/[&<>"'\u0080-\uffff]/g, (ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return `&#${code};`;
  });
}

export function buildSubscriptionWidgetHtml(): string {
  const brandHtml = escAsciiHtml(publicBrandName("VPN"));
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
:root {
  --font-sans: system-ui, -apple-system, sans-serif;
  --bg-card: var(--tg-theme-secondary-bg-color, #f4f5f8);
  --bg-box: var(--tg-theme-bg-color, #ffffff);
  --color-text: var(--tg-theme-text-color, #0f172a);
  --color-muted: var(--tg-theme-hint-color, #64748b);
  --color-btn: var(--tg-theme-button-color, #0284c7);
  --color-btn-text: var(--tg-theme-button-text-color, #ffffff);
  --color-green: #16a34a;
  --bg-green: rgba(22, 163, 74, 0.14);
  --color-red: #dc2626;
  --bg-red: rgba(220, 38, 38, 0.14);
  --color-border: rgba(100, 116, 139, 0.16);
  --radius-card: 16px;
  --radius-box: 12px;
  --radius-btn: 10px;
}
body {
  font-family: var(--font-sans);
  padding: 10px;
  background: transparent;
  color: var(--color-text);
  line-height: 1.35;
}
.bento-card {
  background: var(--bg-card);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
  padding: 13px 14px;
}
.bento-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 11px;
}
.header-left {
  display: flex;
  align-items: center;
  gap: 8px;
}
.header-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: rgba(2, 132, 199, 0.15);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
}
.header-title {
  font-size: 15px;
  font-weight: 700;
  color: var(--color-text);
  max-width: 170px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.badge-status {
  font-size: 10px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 20px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  text-transform: uppercase;
}
.status-active { background: var(--bg-green); color: var(--color-green); }
.status-expired { background: var(--bg-red); color: var(--color-red); }
.dot-glow {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 6px currentColor;
}
.bento-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-bottom: 11px;
}
.bento-box {
  background: var(--bg-box);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-box);
  padding: 9px 11px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.box-traffic { grid-column: 1 / -1; }
.box-label {
  font-size: 10px;
  font-weight: 600;
  color: var(--color-muted);
  text-transform: uppercase;
  margin-bottom: 5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.traffic-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 6px;
}
.metric-lg {
  font-size: 15px;
  font-weight: 700;
  color: var(--color-text);
}
.metric-sub {
  font-size: 11px;
  color: var(--color-muted);
  font-weight: 500;
}
.traffic-pct-badge {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(100, 116, 139, 0.12);
  color: var(--color-text);
}
.bar-track {
  width: 100%;
  height: 6px;
  border-radius: 3px;
  background: var(--color-border);
  overflow: hidden;
}
.bar-fill {
  height: 100%;
  border-radius: 3px;
  background: linear-gradient(90deg, #16a34a, #0284c7);
  transition: width 0.35s ease;
}
.proto-badge { color: var(--color-green); font-weight: 600; }
.box-url {
  grid-column: 1 / -1;
  cursor: pointer;
  background: var(--bg-box);
  border: 1px dashed var(--color-border);
}
.box-url:active {
  background: rgba(120, 120, 128, 0.12);
  border-color: var(--color-btn);
}
.url-copy-badge {
  font-size: 9px;
  color: var(--color-muted);
  font-weight: 500;
}
.url-code-preview {
  font-family: ui-monospace, monospace;
  font-size: 10px;
  color: var(--color-btn);
  word-break: break-all;
  user-select: all;
  -webkit-user-select: all;
  padding: 4px 6px;
  background: rgba(120, 120, 128, 0.08);
  border-radius: 6px;
  margin-top: 3px;
}
.bento-actions {
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  gap: 8px;
}
.btn {
  border: none;
  border-radius: var(--radius-btn);
  padding: 9px 6px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
}
.btn:active { transform: scale(0.97); }
.btn:disabled { opacity: 0.6; cursor: not-allowed; }
.btn-primary { background: var(--color-btn); color: var(--color-btn-text); }
.btn-secondary {
  background: var(--bg-box);
  color: var(--color-text);
  border: 1px solid var(--color-border);
}
.btn-copied { background: #16a34a !important; color: #ffffff !important; }
.bento-footer {
  margin-top: 8px;
  text-align: center;
  font-size: 10px;
  color: var(--color-muted);
}
</style>
</head>
<body>
<div class="bento-card">
  <div class="bento-header">
    <div class="header-left">
      <div class="header-icon">&#128737;&#65039;</div>
      <div class="header-title" id="sub-name">${brandHtml}</div>
    </div>
    <div class="badge-status status-active" id="badge-status">
      <span class="dot-glow"></span>
      <span id="status-text">ACTIVE</span>
    </div>
  </div>

  <div class="bento-grid">
    <div class="bento-box box-traffic">
      <div class="box-label">
        <span>&#1058;&#1056;&#1040;&#1060;&#1048;&#1050;</span>
        <span class="traffic-pct-badge" id="val-traffic-pct">--%</span>
      </div>
      <div class="traffic-row">
        <div class="metric-lg">
          <span id="val-traffic-used">--</span>
          <span class="metric-sub" id="val-traffic-sep"> / </span>
          <span class="metric-sub" id="val-traffic-total">--</span>
        </div>
      </div>
      <div class="bar-track">
        <div class="bar-fill" id="traffic-bar-fill" style="width: 0%;"></div>
      </div>
    </div>

    <div class="bento-box">
      <div class="box-label">&#1057;&#1056;&#1054;&#1050; &#1044;&#1045;&#1049;&#1057;&#1058;&#1042;&#1048;&#1071;</div>
      <div class="metric-lg" id="val-days-left">--</div>
      <div class="metric-sub" id="val-expiry-date">--</div>
    </div>

    <div class="bento-box">
      <div class="box-label">&#1059;&#1047;&#1045;&#1051; &amp; &#1055;&#1056;&#1054;&#1058;&#1054;&#1050;&#1054;&#1051;</div>
      <div class="metric-lg" id="val-node">${brandHtml}</div>
      <div class="metric-sub proto-badge" id="val-protocol">VLESS &amp; Reality</div>
    </div>

    <div class="bento-box box-url" id="box-copy-url" onclick="copySubscriptionUrl()">
      <div class="box-label">
        <span>&#1057;&#1057;&#1067;&#1051;&#1050;&#1040; &#1053;&#1040; &#1055;&#1054;&#1044;&#1055;&#1048;&#1057;&#1050;&#1059;</span>
        <span class="url-copy-badge" id="val-copy-badge">&#1050;&#1086;&#1087;&#1080;&#1088;&#1086;&#1074;&#1072;&#1090;&#1100;</span>
      </div>
      <div class="url-code-preview" id="val-sub-url">https://...</div>
    </div>
  </div>

  <div class="bento-actions">
    <button type="button" class="btn btn-primary" id="btn-copy" onclick="copySubscriptionUrl()">
      <span>&#128203;</span> <span id="btn-copy-label">&#1057;&#1082;&#1086;&#1087;&#1080;&#1088;&#1086;&#1074;&#1072;&#1090;&#1100; &#1089;&#1089;&#1099;&#1083;&#1082;&#1091;</span>
    </button>
    <button type="button" class="btn btn-secondary" id="btn-refresh" onclick="triggerRefresh()">
      <span>&#128260;</span> <span id="btn-refresh-label">&#1054;&#1073;&#1085;&#1086;&#1074;&#1080;&#1090;&#1100;</span>
    </button>
  </div>

  <div class="bento-footer" id="val-updated-at">&#1054;&#1073;&#1085;&#1086;&#1074;&#1083;&#1077;&#1085;&#1086;: &#1090;&#1086;&#1083;&#1100;&#1082;&#1086; &#1095;&#1090;&#1086;</div>
</div>

<script>
function getData() {
  try { return JSON.parse(window.TelegramWidget ? window.TelegramWidget.chatData : "{}") || {}; } catch(e) { return {}; }
}

function setEl(id, val) {
  var el = document.getElementById(id);
  if (el && val != null) el.textContent = val;
}

function updateUI(d) {
  if (!d) return;
  setEl("sub-name", d.name);

  var badge = document.getElementById("badge-status");
  var statusText = document.getElementById("status-text");
  if (badge && statusText) {
    var status = d.status || (d.active ? "active" : "expired");
    badge.className = "badge-status " + (status === "active" ? "status-active" : "status-expired");
    statusText.textContent = d.statusText || (status === "active" ? "ACTIVE" : "EXPIRED");
  }

  var valUsed = document.getElementById("val-traffic-used");
  var valSep = document.getElementById("val-traffic-sep");
  var valTotal = document.getElementById("val-traffic-total");
  var barFill = document.getElementById("traffic-bar-fill");

  if (d.isUnlimitedTraffic) {
    setEl("val-traffic-used", d.trafficUsedText || (d.usedGb != null ? (d.usedGb + " \\u0413\\u0411") : "--"));
    if (valSep) valSep.style.display = "none";
    if (valTotal) { valTotal.style.display = "inline"; valTotal.textContent = "(\\u0411\\u0435\\u0437\\u043b\\u0438\\u043c\\u0438\\u0442)"; }
    setEl("val-traffic-pct", "\\u221e");
    if (barFill) barFill.style.width = "100%";
  } else if (d.totalGb != null || d.trafficTotalText) {
    setEl("val-traffic-used", d.trafficUsedText || String(d.usedGb || "0"));
    if (valSep) valSep.style.display = "inline";
    if (valTotal) { valTotal.style.display = "inline"; valTotal.textContent = d.trafficTotalText || (d.totalGb + " \\u0413\\u0411"); }
    var pct = typeof d.trafficPct === "number" ? d.trafficPct : (d.totalGb ? Math.min(100, Math.round(((d.usedGb || 0) / d.totalGb) * 100)) : 0);
    setEl("val-traffic-pct", pct + "%");
    if (barFill) {
      barFill.style.width = pct + "%";
      barFill.style.background = pct >= 90 ? "linear-gradient(90deg, #f59e0b, #dc2626)" : "linear-gradient(90deg, #16a34a, #0284c7)";
    }
  }

  setEl("val-days-left", d.daysText || (d.daysLeft != null ? (d.daysLeft + " \\u0434\\u043d.") : "\\u0411\\u0435\\u0437\\u043b\\u0438\\u043c\\u0438\\u0442"));
  setEl("val-expiry-date", d.expiryDate ? ("\\u2022 \\u0434\\u043e " + d.expiryDate) : (d.validityText || ""));
  setEl("val-node", d.node);
  setEl("val-protocol", d.protocol);
  setEl("val-sub-url", d.url);

  if (d.updatedAt || d.time) {
    setEl("val-updated-at", "\\u041e\\u0431\\u043d\\u043e\\u0432\\u043b\\u0435\\u043d\\u043e: " + (d.updatedAt || d.time) + " \\u041c\\u0421\\u041a");
  }
}

function render() { updateUI(getData()); }

var copyTimer = null;
var origCopyHtml = null;
function setCopiedState() {
  var btn = document.getElementById("btn-copy");
  var badge = document.getElementById("val-copy-badge");
  if (btn) {
    if (!origCopyHtml) origCopyHtml = btn.innerHTML;
    btn.innerHTML = "<span>&#128203;</span> <span>&#1057;&#1082;&#1086;&#1087;&#1080;&#1088;&#1086;&#1074;&#1072;&#1085;&#1086;! &#9989;</span>";
    btn.classList.add("btn-copied");
  }
  if (badge) {
    badge.textContent = "\\u0421\\u043a\\u043e\\u043f\\u0438\\u0440\\u043e\\u0432\\u0430\\u043d\\u043e! \\u2705";
    badge.style.color = "var(--color-green)";
  }
  if (copyTimer) clearTimeout(copyTimer);
  copyTimer = setTimeout(function() {
    if (btn && origCopyHtml) {
      btn.innerHTML = origCopyHtml;
      btn.classList.remove("btn-copied");
    }
    if (badge) {
      badge.textContent = "\\u041a\\u043e\\u043f\\u0438\\u0440\\u043e\\u0432\\u0430\\u0442\\u044c";
      badge.style.color = "";
    }
    copyTimer = null;
  }, 2500);
}

function fallbackExecCopy(text) {
  if (!text) return;
  try {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.width = "2em";
    ta.style.height = "2em";
    ta.style.opacity = "0.01";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    document.execCommand("copy");
    document.body.removeChild(ta);
  } catch(e) {}
}

function copySubscriptionUrl() {
  var d = getData();
  var url = d.url || "";
  if (!url) {
    var urlEl = document.getElementById("val-sub-url");
    if (urlEl && urlEl.textContent && urlEl.textContent.indexOf("http") === 0) {
      url = urlEl.textContent.trim();
    }
  }

  if (window.TelegramWidget && typeof window.TelegramWidget.copyText === "function" && url) {
    try { window.TelegramWidget.copyText(url); } catch(e) {}
  }
  try {
    if (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.clipboard && typeof window.Telegram.WebApp.clipboard.writeText === "function" && url) {
      window.Telegram.WebApp.clipboard.writeText(url);
    }
  } catch(e) {}

  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function" && url) {
    try {
      navigator.clipboard.writeText(url).then(function() {
        setCopiedState();
      }).catch(function() {
        fallbackExecCopy(url);
      });
    } catch(e) {
      fallbackExecCopy(url);
    }
  } else {
    fallbackExecCopy(url);
  }

  if (window.TelegramWidget && typeof window.TelegramWidget.request === "function") {
    var payload = JSON.stringify({ action: "copy", userId: d.userId, type: "subscription" });
    window.TelegramWidget.request(payload).catch(function() {
      window.TelegramWidget.request("copy").catch(function() {});
    });
  }

  setCopiedState();
}

var origRefreshHtml = null;
function triggerRefresh() {
  var btn = document.getElementById("btn-refresh");
  if (!origRefreshHtml && btn) origRefreshHtml = btn.innerHTML;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = "<span>&#9203;</span> &#1054;&#1073;&#1085;&#1086;&#1074;&#1083;&#1077;&#1085;&#1080;&#1077;...";
  }

  function resetBtn() {
    if (btn) { btn.disabled = false; btn.innerHTML = origRefreshHtml; }
  }

  if (!window.TelegramWidget || typeof window.TelegramWidget.request !== "function") {
    setTimeout(function() { resetBtn(); render(); }, 300);
    return;
  }

  var d = getData();
  var payload = JSON.stringify({ action: "refresh", userId: d.userId, type: "subscription" });

  function onDone(res) {
    resetBtn();
    if (res) {
      try {
        var p = typeof res === "string" ? JSON.parse(res) : res;
        updateUI(p);
        return;
      } catch(e) {}
    }
    render();
  }

  window.TelegramWidget.request(payload).then(onDone).catch(function() {
    window.TelegramWidget.request("refresh").then(onDone).catch(resetBtn);
  });
}

if (window.TelegramWidget && typeof window.TelegramWidget.onEvent === "function") {
  window.TelegramWidget.onEvent("chatDataChanged", render);
  window.TelegramWidget.onEvent("publicDataChanged", render);
}
render();
</script>
</body>
</html>`;
}

/**
 * Формирует chat_data JSON-объект для виджета подписки.
 */
export function buildSubscriptionChatData(user: UserRow): Record<string, unknown> {
  const name = subscriptionPublicName(user);
  const url = publicSubscriptionUrl(user.sub_token);
  const active = userHasActiveSubscription(user);

  let status: "active" | "expired" | "disabled" = "active";
  let statusText = "ACTIVE";
  if (user.enable === 0) {
    status = "disabled";
    statusText = "OFF";
  } else if (user.expiry_time > 0 && user.expiry_time <= Date.now()) {
    status = "expired";
    statusText = "EXPIRED";
  }

  const totalGb = Math.max(0, Number(user.total_gb) || 0);
  const usedBytes = Math.max(0, (Number(user.traffic_up) || 0) + (Number(user.traffic_down) || 0));
  const usedGb = Math.round((usedBytes / (1024 * 1024 * 1024)) * 100) / 100;
  const isUnlimitedTraffic = totalGb <= 0;
  const trafficPct = isUnlimitedTraffic ? 0 : Math.min(100, Math.max(0, Math.round((usedGb / totalGb) * 100)));
  const trafficUsedText = `${usedGb.toFixed(1)}`;
  const trafficTotalText = isUnlimitedTraffic ? "Безлимитный" : `${totalGb} ГБ`;

  const isUnlimitedDays = !user.expiry_time || Number(user.expiry_time) <= 0;
  let daysLeft: number | null = null;
  let daysText = "Безлимит";
  let expiryDate = "без срока";
  let validityText = "Безлимитная подписка";

  if (!isUnlimitedDays) {
    const leftMs = Number(user.expiry_time) - Date.now();
    daysLeft = leftMs <= 0 ? 0 : Math.max(1, Math.ceil(leftMs / 86400000));
    daysText = formatDaysRu(daysLeft);
    expiryDate = new Date(user.expiry_time).toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
    validityText = `${daysText} • до ${expiryDate}`;
  }

  const panelTime = new Intl.DateTimeFormat("ru-RU", {
    timeZone: projectTimezone(),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date());

  return {
    ok: true,
    userId: user.id,
    name,
    url,
    active,
    status,
    statusText,
    usedGb,
    totalGb: isUnlimitedTraffic ? null : totalGb,
    isUnlimitedTraffic,
    trafficPct,
    trafficUsedText,
    trafficTotalText,
    daysLeft,
    daysText,
    expiryDate: isUnlimitedDays ? "" : expiryDate,
    validityText,
    node: publicBrandName("VPN"),
    protocol: "VLESS & Reality",
    updatedAt: panelTime,
    time: panelTime,
    ts: Date.now(),
  };
}


export function subscriptionWidgetMarkup(url: string, baseMarkup?: unknown) {
  const copyBtn = { text: "📋 Скопировать ссылку", copy_text: { text: url } };
  const appButtons = subscriptionClientButtonsRow(url);
  const homeBtn = { text: "« Главное меню", callback_data: "home" };

  if (baseMarkup && typeof baseMarkup === "object" && "inline_keyboard" in (baseMarkup as any)) {
    const existing = (baseMarkup as { inline_keyboard: unknown[][] }).inline_keyboard;
    if (existing.length === 0) {
      return baseMarkup;
    }
    return {
      inline_keyboard: [
        ...(appButtons.length > 0 ? [appButtons] : []),
        [copyBtn],
        ...existing,
      ],
    };
  }

  return {
    inline_keyboard: [
      ...(appButtons.length > 0 ? [appButtons] : []),
      [copyBtn],
      [homeBtn],
    ],
  };
}

/**
 * Отправляет интерактивный Bento Grid виджет подписки.
 * При ошибке отправки виджета (клиент не поддерживает или API сбой)
 * автоматически деградирует к отправке стандартного меню-сообщения.
 */
export async function sendSubscriptionWidget(
  chatId: number,
  user: UserRow,
  opts?: {
    replyMarkup?: unknown;
    from?: MenuBannerUser | null;
  },
): Promise<number | undefined> {
  await ensureReplyKeyboardRemoved(chatId);
  const chatData = buildSubscriptionChatData(user);
  const html = buildSubscriptionWidgetHtml();
  const url = publicSubscriptionUrl(user.sub_token);
  const replyMarkup = subscriptionWidgetMarkup(url, opts?.replyMarkup);

  try {
    const mid = await sendTelegramWidget(chatId, html, {
      chat_data: JSON.stringify(chatData),
      allow_queries: true,
      reply_markup: replyMarkup,
    });
    return mid;
  } catch (err) {
    console.warn(
      "[telegram] sendTelegramWidget failed, falling back to bot menu message:",
      err instanceof Error ? err.message : err,
    );
    await sendBotMenuMessage(
      chatId,
      formatBotSubscriptionInfoHtml(user, url),
      subscriptionWidgetMarkup(url, opts?.replyMarkup ?? backHomeRow()),
      opts?.from,
      "profile",
    );
    return undefined;
  }
}

/**
 * Проверяет, адресован ли входящий widget_query виджету подписки.
 */
export function isSubscriptionWidgetQuery(query: WidgetQueryUpdate): boolean {
  if (!query.data) return false;
  const raw = query.data.trim();

  // Запросы монитора нод и системные пинги не относятся к подписке
  if (
    raw === "ping" ||
    raw === "node_ping" ||
    raw === "admin_ping" ||
    raw === "node_refresh" ||
    raw === "admin_refresh"
  ) {
    return false;
  }

  // Явные команды и префиксы виджета подписки
  if (
    raw === "copy" ||
    raw === "refresh" ||
    raw === "sub_refresh" ||
    raw === "sub_copy" ||
    raw.startsWith("sub:") ||
    raw.startsWith("subscription:")
  ) {
    return true;
  }

  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      if (parsed.type === "subscription" || parsed.type === "sub") return true;
      if (parsed.action === "copy") return true;
      if (parsed.action === "refresh") return true;
      if (parsed.userId != null) return true;
    }
  } catch {}

  return false;
}

/**
 * Обрабатывает события виджета подписки: копирование ссылки и живое обновление метрик.
 */
export async function handleSubscriptionWidgetQuery(query: WidgetQueryUpdate): Promise<boolean> {
  const fromId = query.from?.id;

  let action = "refresh";
  let userId: number | undefined;

  if (query.data) {
    const raw = query.data.trim();
    if (raw.startsWith("sub:refresh:") || raw.startsWith("sub:copy:")) {
      const parts = raw.split(":");
      action = parts[1]!;
      if (parts[2]) userId = Number(parts[2]);
    } else {
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed === "object" && parsed !== null) {
          if (parsed.action) action = String(parsed.action);
          if (parsed.userId != null) userId = Number(parsed.userId);
        } else {
          action = raw;
        }
      } catch {
        action = raw;
      }
    }
  }

  if (!userId && fromId) {
    const linked = findUsersByTelegramChatId(fromId);
    if (linked.length > 0) {
      userId = linked[0]?.id;
    }
  }

  if (action === "copy") {
    let url = "";
    if (userId) {
      const user = getUser(userId);
      if (user) url = publicSubscriptionUrl(user.sub_token);
    }
    if (!url && fromId) {
      const linked = findUsersByTelegramChatId(fromId);
      if (linked.length > 0) {
        userId = linked[0]?.id;
        url = publicSubscriptionUrl(linked[0]!.sub_token);
      }
    }

    await answerWidgetQuery(
      query.id,
      JSON.stringify({ ok: true, copied: true, url, text: "Ссылка скопирована" }),
    );
    return true;
  }

  if (!userId) {
    console.warn("[telegram] handleSubscriptionWidgetQuery: user not found for query", query);
    await answerWidgetQuery(query.id, JSON.stringify({ ok: false, error: "User not found" }));
    return false;
  }

  const user = getUser(userId);
  if (!user) {
    console.warn(`[telegram] handleSubscriptionWidgetQuery: user ${userId} not found in DB`);
    await answerWidgetQuery(query.id, JSON.stringify({ ok: false, error: "User not found" }));
    return false;
  }

  const freshData = buildSubscriptionChatData(user);

  // 1. Отвечаем на запрос виджета
  const answerOk = await answerWidgetQuery(query.id, JSON.stringify(freshData));
  console.log(`[telegram] answerWidgetQuery(${query.id}) result:`, answerOk);

  // 2. Обновляем chat_data на сообщении (в Telegram Bot API 10.4 поля chat.id и message_id на верхнем уровне WidgetQuery)
  const chatId = query.chat?.id ?? query.message?.chat?.id;
  const messageId = query.message_id ?? query.message?.message_id;

  if (chatId && messageId) {
    await editMessageWidgetData({
      chat_id: chatId,
      message_id: messageId,
      chat_data: JSON.stringify(freshData),
    });
  } else if (query.inline_message_id) {
    await editMessageWidgetData({
      inline_message_id: query.inline_message_id,
      chat_data: JSON.stringify(freshData),
    });
  } else {
    console.warn("[telegram] editMessageWidgetData skipped: missing chatId/messageId");
  }

  return true;
}
