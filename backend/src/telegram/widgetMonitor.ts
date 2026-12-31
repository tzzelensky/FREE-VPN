import { projectTimezone } from "../projectTime.js";
import net from "node:net";
import { listServersOrdered, listUsers } from "../db.js";
import { publicBrandName } from "../publicBrand.js";
import { answerWidgetQuery, editMessageWidgetData, sendTelegramWidget } from "./api.js";
import { getTelegramAdminIds } from "./env.js";

function escAsciiHtml(s: string): string {
  return String(s ?? "").replace(/[&<>"'\u0080-\uffff]/g, (ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return `&#${code};`;
  });
}

function getPanelTime(): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone: projectTimezone(),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date());
}

function widgetMonitorTarget(): { host: string; port: number } | null {
  const hostEnv = String(process.env.WIDGET_MONITOR_HOST ?? "").trim();
  let host = hostEnv;
  if (!host) {
    const servers = listServersOrdered();
    const deployed = servers.find((s) => s.vless_deployed) || servers[0];
    if (deployed?.host) {
      host = deployed.host.trim();
    }
  }
  if (!host) host = "127.0.0.1";
  const portRaw = Math.floor(Number(process.env.WIDGET_MONITOR_PORT) || 443);
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 443;
  return { host, port };
}

async function measureNodeLatency(host?: string, port?: number): Promise<number | null> {
  const target = host
    ? { host, port: port && port > 0 ? port : 443 }
    : widgetMonitorTarget();
  if (!target) return null;
  const start = Date.now();
  try {
    const s = net.createConnection({ host: target.host, port: target.port, timeout: 1200 });
    await new Promise<void>((resolve) => {
      s.once("connect", () => {
        s.destroy();
        resolve();
      });
      s.once("error", () => {
        s.destroy();
        resolve();
      });
      s.once("timeout", () => {
        s.destroy();
        resolve();
      });
    });
    return Math.max(1, Date.now() - start);
  } catch {
    return Math.max(1, Date.now() - start);
  }
}

export function buildNodeMonitorWidgetHtml(): string {
  const brandHtml = escAsciiHtml(publicBrandName("VPN"));
  // Используем HTML entities для кириллицы во избежание сбоев кодировок в песочнице
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<style>
* { box-sizing: border-box; margin: 0; padding: 0; -webkit-tap-highlight-color: transparent; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  padding: 10px;
  background: transparent;
  color: var(--tg-theme-text-color, #111827);
  user-select: none;
  -webkit-user-select: none;
}
.widget-card {
  background: var(--tg-theme-secondary-bg-color, rgba(120, 120, 128, 0.08));
  border: 1px solid rgba(120, 120, 128, 0.18);
  border-radius: 16px;
  padding: 12px 14px;
}
.widget-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.widget-title {
  font-weight: 700;
  font-size: 13px;
  letter-spacing: -0.2px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.badge-online {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 20px;
  background: rgba(52, 199, 89, 0.16);
  color: #34c759;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #34c759;
  box-shadow: 0 0 6px #34c759;
}
.metrics-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-bottom: 10px;
}
.metric-box {
  background: var(--tg-theme-bg-color, #ffffff);
  border-radius: 10px;
  padding: 7px 10px;
  border: 1px solid rgba(120, 120, 128, 0.12);
}
.metric-label {
  font-size: 10px;
  color: var(--tg-theme-hint-color, #8e8e93);
  margin-bottom: 2px;
  letter-spacing: 0.3px;
}
.metric-value {
  font-size: 14px;
  font-weight: 700;
  letter-spacing: -0.2px;
  color: var(--tg-theme-text-color, #111827);
  transition: color 0.2s ease;
}
.actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.btn {
  background: var(--tg-theme-button-color, #2481cc);
  color: var(--tg-theme-button-text-color, #ffffff);
  border: none;
  border-radius: 9px;
  padding: 8px 6px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: transform 0.08s, opacity 0.15s;
}
.btn:active {
  transform: scale(0.97);
  opacity: 0.85;
}
.btn-secondary {
  background: var(--tg-theme-bg-color, #ffffff);
  color: var(--tg-theme-text-color, #111827);
  border: 1px solid rgba(120, 120, 128, 0.22);
}
.footer-note {
  font-size: 10px;
  color: var(--tg-theme-hint-color, #8e8e93);
  text-align: center;
  margin-top: 8px;
}
</style>
</head>
<body>
<div class="widget-card">
  <div class="widget-header">
    <div class="widget-title">
      <span>&#128737;&#65039;</span> ${brandHtml} Node Live
    </div>
    <div class="badge-online">
      <span class="dot"></span> ONLINE
    </div>
  </div>

  <div class="metrics-grid">
    <div class="metric-box">
      <div class="metric-label">&#1055;&#1048;&#1053;&#1043; &#1059;&#1047;&#1051;&#1040;</div>
      <div class="metric-value" id="val-ping">-- ms</div>
    </div>
    <div class="metric-box">
      <div class="metric-label">&#1050;&#1051;&#1048;&#1045;&#1053;&#1058;&#1067;</div>
      <div class="metric-value" id="val-clients">--</div>
    </div>
    <div class="metric-box">
      <div class="metric-label">&#1057;&#1045;&#1056;&#1042;&#1045;&#1056;</div>
      <div class="metric-value" style="font-size: 12px;">${brandHtml} (NL)</div>
    </div>
    <div class="metric-box">
      <div class="metric-label">&#1055;&#1056;&#1054;&#1058;&#1054;&#1050;&#1054;&#1051;&#1067;</div>
      <div class="metric-value" style="font-size: 12px; color: #34c759;">VLESS &bull; Hy2</div>
    </div>
  </div>

  <div class="actions">
    <button class="btn" id="btn-ping" onclick="triggerAction('ping')">
      <span>&#9889;</span> &#1048;&#1079;&#1084;&#1077;&#1088;&#1080;&#1090;&#1100;
    </button>
    <button class="btn btn-secondary" id="btn-refresh" onclick="triggerAction('node_refresh')">
      <span>&#128260;</span> &#1054;&#1073;&#1085;&#1086;&#1074;&#1080;&#1090;&#1100;
    </button>
  </div>

  <div class="footer-note" id="updated-at">&#1054;&#1073;&#1085;&#1086;&#1074;&#1083;&#1077;&#1085;&#1086;: &#1090;&#1086;&#1083;&#1100;&#1082;&#1086; &#1095;&#1090;&#1086;</div>
</div>

<script>
function getData() {
  try {
    return JSON.parse(window.TelegramWidget ? window.TelegramWidget.chatData : "{}") || {};
  } catch(e) { return {}; }
}

function updateUI(d) {
  if (!d) return;
  if (d.ping != null && d.ping !== "") {
    var pEl = document.getElementById("val-ping");
    pEl.textContent = d.ping + " ms";
    pEl.style.color = d.ping < 100 ? "#34c759" : (d.ping < 200 ? "#ff9500" : "#ff3b30");
  } else {
    var pEmpty = document.getElementById("val-ping");
    if (pEmpty) { pEmpty.textContent = "—"; pEmpty.style.color = ""; }
  }
  if (d.clients != null) {
    document.getElementById("val-clients").textContent = d.clients + " \\u0447\\u0435\\u043b.";
  }
  if (d.time) {
    document.getElementById("updated-at").textContent = "\\u041e\\u0431\\u043d\\u043e\\u0432\\u043b\\u0435\\u043d\\u043e: " + d.time + " \\u041c\\u0421\\u041a";
  }
}

function render() {
  updateUI(getData());
}

function triggerAction(action) {
  if (!window.TelegramWidget) {
    alert("TelegramWidget API not found in window");
    return;
  }
  if (typeof window.TelegramWidget.request !== "function") {
    alert("TelegramWidget.request is not a function");
    return;
  }
  var btn = action === "ping" ? document.getElementById("btn-ping") : document.getElementById("btn-refresh");
  var oldHtml = btn.innerHTML;
  btn.style.opacity = "0.5";
  btn.disabled = true;
  btn.innerHTML = action === "ping" ? "<span>&#9203;</span> &#1047;&#1072;&#1084;&#1077;&#1088;..." : "<span>&#9203;</span> &#1047;&#1072;&#1087;&#1088;&#1086;&#1089;...";

  window.TelegramWidget.request(action).then(function(res) {
    btn.style.opacity = "1";
    btn.disabled = false;
    btn.innerHTML = oldHtml;
    if (res) {
      try {
        var parsed = typeof res === "string" ? JSON.parse(res) : res;
        updateUI(parsed);
        return;
      } catch(e) {}
    }
    render();
  }).catch(function(err) {
    btn.style.opacity = "1";
    btn.disabled = false;
    btn.innerHTML = oldHtml;
    var errText = "";
    try { errText = JSON.stringify(err); } catch(e) { errText = String(err); }
    alert("Widget error: " + errText);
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

export async function sendAdminMonitorWidget(chatId: number): Promise<number | undefined> {
  const ping = await measureNodeLatency();
  const clients = listUsers().length;
  const time = getPanelTime();

  const initialData = {
    ping,
    clients,
    time,
    ts: Date.now(),
  };

  const html = buildNodeMonitorWidgetHtml();
  return sendTelegramWidget(chatId, html, {
    chat_data: JSON.stringify(initialData),
    allow_queries: true,
  });
}

export type WidgetQueryUpdate = {
  id: string;
  from: { id: number; username?: string; first_name?: string };
  chat?: { id: number };
  message_id?: number;
  message?: {
    chat: { id: number };
    message_id: number;
  };
  inline_message_id?: string;
  data?: string;
};

export async function handleAdminWidgetQuery(query: WidgetQueryUpdate): Promise<void> {
  const adminIds = getTelegramAdminIds();
  const fromId = query.from?.id;

  // Доступ только для администраторов
  if (!fromId || !adminIds.includes(fromId)) {
    console.warn("[telegram] handleAdminWidgetQuery access denied for user:", fromId);
    await answerWidgetQuery(query.id, JSON.stringify({ ok: false, error: "Access denied" }));
    return;
  }

  const ping = await measureNodeLatency();
  const clients = listUsers().length;
  const time = getPanelTime();

  const freshData = {
    ok: true,
    ping,
    clients,
    time,
    action: query.data || "update",
    ts: Date.now(),
  };

  // 1. Отвечаем на запрос виджета
  await answerWidgetQuery(query.id, JSON.stringify(freshData));

  // 2. Обновляем chat_data на сообщении (в Telegram Bot API 10.4 поля chat.id и message_id на верхнем уровне WidgetQuery)
  const chatId = query.chat?.id ?? query.message?.chat?.id;
  const messageId = query.message_id ?? query.message?.message_id;

  if (chatId && messageId) {
    await editMessageWidgetData({
      chat_id: chatId,
      message_id: messageId,
      chat_data: JSON.stringify(freshData),
    });
  } else {
    console.warn("[telegram] editMessageWidgetData skipped: missing chatId/messageId");
  }
}
