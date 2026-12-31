import { SUBSCRIPTION_DASHBOARD_CSS } from "./subscriptionDashboardStyles.js";
import QRCode from "qrcode";
import type { UserRow } from "./db.js";
import { allowedDeviceSlots, userDeviceTotalLimit } from "./userDeviceSlots.js";
import { isDeviceLimitActiveForUser } from "./deviceLimitEffective.js";
import { publicBrandName } from "./publicBrand.js";
import { resolveTelegramBotUsername } from "./telegram/api.js";

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pluralizeDays(n: number): string {
  const abs = Math.abs(n) % 100;
  const rem = abs % 10;
  if (abs > 10 && abs < 20) return `${n} дней`;
  if (rem > 1 && rem < 5) return `${n} дня`;
  if (rem === 1) return `${n} день`;
  return `${n} дней`;
}

function pluralizeDevices(n: number): string {
  const abs = Math.abs(n) % 100;
  const rem = abs % 10;
  if (abs > 10 && abs < 20) return `${n} устройств`;
  if (rem > 1 && rem < 5) return `${n} устройства`;
  if (rem === 1) return `${n} устройство`;
  return `${n} устройств`;
}

function pluralizeDevicesRemaining(n: number): string {
  if (n <= 0) return "Мест нет";
  const abs = Math.abs(n) % 100;
  const rem = abs % 10;
  if (abs > 10 && abs < 20) return `Осталось ${n} мест`;
  if (rem === 1) return `Осталось ${n} место`;
  if (rem > 1 && rem < 5) return `Осталось ${n} места`;
  return `Осталось ${n} мест`;
}

function formatExpiryDate(ms: number): string {
  try {
    const d = new Date(ms);
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(d);
  } catch {
    return "";
  }
}

const QR_SVG_CACHE_MAX = 500;
const qrSvgCache = new Map<string, string>();

async function getCachedQrSvg(subUrl: string): Promise<string> {
  const hit = qrSvgCache.get(subUrl);
  if (hit !== undefined) return hit;
  try {
    const svg = await QRCode.toString(subUrl, {
      type: "svg",
      margin: 1,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0b0c10",
        light: "#ffffff",
      },
    });
    if (qrSvgCache.size >= QR_SVG_CACHE_MAX) {
      const firstKey = qrSvgCache.keys().next().value;
      if (firstKey !== undefined) qrSvgCache.delete(firstKey);
    }
    qrSvgCache.set(subUrl, svg);
    return svg;
  } catch (err) {
    console.error("[subscriptionDashboard] QRCode generation failed:", err);
    return `<div style="padding:40px 20px;text-align:center;font-size:12px;color:#94a3b8;">Не удалось сформировать QR-код</div>`;
  }
}

export interface SubscriptionDashboardParams {
  user: UserRow;
  subUrl: string;
}

export async function renderSubscriptionDashboardHtml(
  params: SubscriptionDashboardParams,
): Promise<string> {
  const { user, subUrl } = params;
  const now = Date.now();
  const userName = user.name?.trim() || "Пользователь";

  // Days calculation
  const expiryTime = Number(user.expiry_time) || 0;
  const isUnlimitedDays = !expiryTime || expiryTime <= 0 || expiryTime > now + 300 * 365 * 86400 * 1000;
  const isExpired = !isUnlimitedDays && expiryTime < now;
  const daysDiff = isUnlimitedDays ? Infinity : Math.max(0, Math.ceil((expiryTime - now) / 86400000));
  const daysText = isUnlimitedDays ? "Бессрочно" : pluralizeDays(daysDiff);
  const expirySubText = isUnlimitedDays
    ? "Без ограничения по времени"
    : isExpired
    ? `Истекла ${formatExpiryDate(expiryTime)}`
    : `Активна до ${formatExpiryDate(expiryTime)}`;

  // Traffic calculation
  const trafficUp = Math.max(0, Number(user.traffic_up) || 0);
  const trafficDown = Math.max(0, Number(user.traffic_down) || 0);
  const usedBytes = trafficUp + trafficDown;
  const usedGb = (usedBytes / (1024 * 1024 * 1024)).toFixed(1);
  const totalGb = Number(user.total_gb) || 0;
  const isTrafficUnlimited = totalGb <= 0;
  const trafficDisplay = isTrafficUnlimited ? `${usedGb} ГБ` : `${usedGb} / ${totalGb} ГБ`;
  const trafficPercent = isTrafficUnlimited
    ? Math.min(100, Math.max(8, Math.round((Number(usedGb) % 10) * 10)))
    : Math.min(100, Math.max(3, Math.round((usedBytes / (totalGb * 1024 * 1024 * 1024)) * 100)));

  // Devices calculation
  const isLimitActive = isDeviceLimitActiveForUser(user);
  const allowedSlots = allowedDeviceSlots(user.device_slots ?? []);
  const addedCount = allowedSlots.length;
  const totalCount = isLimitActive
    ? userDeviceTotalLimit(user)
    : Math.max(0, Math.floor(Number(user.device_limit_count) || 0));

  let deviceValue = "";
  let deviceBadge = "";
  let deviceBadgeStyle = "";
  let devicePercent = 0;
  let deviceSubText = "";

  if (isLimitActive && totalCount > 0) {
    const remainingCount = Math.max(0, totalCount - addedCount);
    deviceValue = `${addedCount} <small style="font-size:15px;font-weight:600;color:var(--text-muted);">/ ${totalCount}</small>`;
    devicePercent = Math.min(100, Math.max(addedCount > 0 ? 6 : 0, Math.round((addedCount / totalCount) * 100)));
    deviceBadge = remainingCount === 0 ? "Мест нет" : pluralizeDevicesRemaining(remainingCount);
    deviceBadgeStyle = remainingCount === 0
      ? "color: #f87171; background: rgba(239, 68, 68, 0.12); padding: 4px 10px; border-radius: 100px; border: 1px solid rgba(239, 68, 68, 0.3);"
      : "color: #34d399; background: rgba(16, 185, 129, 0.12); padding: 4px 10px; border-radius: 100px; border: 1px solid rgba(16, 185, 129, 0.3);";
    deviceSubText = `Добавлено ${pluralizeDevices(addedCount)} из ${totalCount} доступных`;
  } else if (totalCount > 0) {
    const remainingCount = Math.max(0, totalCount - addedCount);
    deviceValue = `${addedCount} <small style="font-size:15px;font-weight:600;color:var(--text-muted);">/ ${totalCount}</small>`;
    devicePercent = Math.min(100, Math.max(addedCount > 0 ? 6 : 0, Math.round((addedCount / totalCount) * 100)));
    deviceBadge = remainingCount === 0 ? "Лимит исчерпан" : pluralizeDevicesRemaining(remainingCount);
    deviceBadgeStyle = remainingCount === 0
      ? "color: #f87171; background: rgba(239, 68, 68, 0.12); padding: 4px 10px; border-radius: 100px; border: 1px solid rgba(239, 68, 68, 0.3);"
      : "color: #34d399; background: rgba(16, 185, 129, 0.12); padding: 4px 10px; border-radius: 100px; border: 1px solid rgba(16, 185, 129, 0.3);";
    deviceSubText = `Добавлено ${pluralizeDevices(addedCount)} • Осталось ${remainingCount}`;
  } else {
    deviceValue = `${addedCount}`;
    devicePercent = 100;
    deviceBadge = "Безлимит";
    deviceBadgeStyle = "color: #a78bfa; background: rgba(168, 85, 247, 0.12); padding: 4px 10px; border-radius: 100px; border: 1px solid rgba(168, 85, 247, 0.3);";
    deviceSubText = `Добавлено ${pluralizeDevices(addedCount)} • Без ограничений по количеству`;
  }

  // SVG QR Code (cached per subUrl)
  const qrSvg = await getCachedQrSvg(subUrl);

  // Deep links for clients
  const cleanUrl = String(subUrl ?? "").trim();
  const happScheme = cleanUrl ? `happ://add/${cleanUrl}` : "happ://";
  const incyScheme = cleanUrl ? `incy://add/${cleanUrl}` : "incy://";

  const botUsername = (await resolveTelegramBotUsername()).trim().replace(/^@/, "");
  const appealUrl = botUsername ? `https://t.me/${botUsername}?start=appeal` : "";
  const brandTitle = publicBrandName("VPN");

  const jsonSubUrl = JSON.stringify(cleanUrl).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="ru" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0" />
  <title>Подписка — ${esc(userName)}</title>
  <meta name="theme-color" content="#0b0819" id="metaThemeColor" />
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0%25' y1='0%25' x2='100%25' y2='100%25'%3E%3Cstop offset='0%25' stop-color='%238b5cf6'/%3E%3Cstop offset='50%25' stop-color='%23a855f7'/%3E%3Cstop offset='100%25' stop-color='%236366f1'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='64' height='64' rx='16' fill='url(%23g)'/%3E%3Cpath d='M32 10 L36.8 27.2 L54 32 L36.8 36.8 L32 54 L27.2 36.8 L10 32 L27.2 27.2 Z' fill='%23ffffff'/%3E%3C/svg%3E" />
  <script>
    (function () {
      try {
        var t = localStorage.getItem("sub_dashboard_theme") || localStorage.getItem("panel_sub_theme");
        if (t === "light" || t === "dark") {
          document.documentElement.setAttribute("data-theme", t);
        } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
          document.documentElement.setAttribute("data-theme", "light");
        }
      } catch (e) {}
    })();
  </script>
  <style>
${SUBSCRIPTION_DASHBOARD_CSS}
  </style>
</head>
<body>
  <!-- DYNAMIC AURORA & FLOWING PLAYING LINES -->
  <div class="bg-scene" aria-hidden="true">
    <div class="aurora-orb orb-1"></div>
    <div class="aurora-orb orb-2"></div>
    <div class="aurora-orb orb-3"></div>
    <svg class="bg-lines" viewBox="0 0 1440 900" fill="none" preserveAspectRatio="none">
      <defs>
        <linearGradient id="waveGrad1" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.6"/>
          <stop offset="40%" stop-color="#ec4899" stop-opacity="0.45"/>
          <stop offset="75%" stop-color="#3b82f6" stop-opacity="0.35"/>
          <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="waveGrad2" x1="100%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#06b6d4" stop-opacity="0.55"/>
          <stop offset="45%" stop-color="#a855f7" stop-opacity="0.45"/>
          <stop offset="85%" stop-color="#ec4899" stop-opacity="0.25"/>
          <stop offset="100%" stop-color="#3b82f6" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="waveGrad3" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#ec4899" stop-opacity="0.4"/>
          <stop offset="60%" stop-color="#8b5cf6" stop-opacity="0.3"/>
          <stop offset="100%" stop-color="#06b6d4" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path class="wave-line wave-1" d="M-100 220 C 320 80, 680 380, 1080 180 C 1280 80, 1440 220, 1600 170" stroke="url(#waveGrad1)" stroke-width="2.5" />
      <path class="wave-line wave-2" d="M-100 420 C 260 560, 660 220, 1060 460 C 1260 580, 1440 340, 1600 420" stroke="url(#waveGrad2)" stroke-width="2" />
      <path class="wave-line wave-3" d="M-100 680 C 380 480, 780 760, 1180 580 C 1360 490, 1480 640, 1600 600" stroke="url(#waveGrad3)" stroke-width="2" stroke-dasharray="14 14" />
    </svg>
  </div>

  <div class="dashboard-container">
    <!-- TOP BAR -->
    <header class="top-bar">
      <div class="brand-group">
        <div class="brand-icon" aria-label="${esc(brandTitle)} Logo">
          <svg viewBox="0 0 100 100" width="38" height="38" fill="none">
            <defs>
              <linearGradient id="brand_g1" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#f43f5e"/>
                <stop offset="100%" stop-color="#8b5cf6"/>
              </linearGradient>
              <linearGradient id="brand_g2" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stop-color="#fbbf24"/>
                <stop offset="100%" stop-color="#ec4899"/>
              </linearGradient>
            </defs>
            <circle cx="50" cy="50" r="44" fill="#110d26" stroke="rgba(139, 92, 246, 0.45)" stroke-width="2.5"/>
            <ellipse cx="50" cy="50" rx="34" ry="24" transform="rotate(-25 50 50)" stroke="url(#brand_g1)" stroke-width="4.5" fill="none"/>
            <ellipse cx="50" cy="50" rx="22" ry="14" transform="rotate(-25 50 50)" stroke="url(#brand_g2)" stroke-width="3.5" fill="none"/>
            <circle cx="50" cy="50" r="5.5" fill="#fbbf24"/>
            <circle cx="50" cy="50" r="2.5" fill="#ffffff"/>
          </svg>
        </div>
        <div class="brand-text-col">
          <div class="brand-name">${esc(brandTitle)}</div>
          <div class="brand-sub">Личный кабинет подписки</div>
        </div>
      </div>
      <button type="button" class="theme-toggle-btn" id="themeToggleBtn" aria-label="Сменить тему оформления">
        <span id="themeToggleIcon">🌙</span>
        <span id="themeToggleText">Тёмная</span>
      </button>
    </header>

    <!-- MAIN GRID (2 COLUMNS ON DESKTOP) -->
    <div class="dashboard-grid">
      <!-- LEFT COLUMN: STATUS & CONTROLS -->
      <section class="glass-card">
        <div class="user-header">
          <div>
            <h1 class="user-title">${esc(userName)}</h1>
            <div class="user-subtitle">Персональный VPN доступ</div>
          </div>
          <div class="status-badge ${isExpired ? "expired" : "active"}">
            <span class="status-dot"></span>
            <span>${isExpired ? "Истекла" : "Активна"}</span>
          </div>
        </div>

        <!-- METRICS -->
        <div class="metrics-row">
          <div class="metric-box">
            <div class="metric-header">
              <span class="metric-label">Срок действия</span>
              <span style="font-size: 16px;">⏳</span>
            </div>
            <div class="metric-value">${esc(daysText)}</div>
            <div class="metric-sub">${esc(expirySubText)}</div>
          </div>

          <div class="metric-box">
            <div class="metric-header">
              <span class="metric-label">Трафик</span>
              <span style="font-size: 16px;">⚡</span>
            </div>
            <div class="metric-value">${esc(trafficDisplay)}</div>
            <div class="aurora-progress-track">
              <div class="aurora-progress-bar" style="width: ${trafficPercent}%;"></div>
            </div>
            <div class="metric-sub" style="margin-top: 6px;">
              ${isTrafficUnlimited ? "Без ограничений" : `Использовано ${trafficPercent}%`}
            </div>
          </div>
        </div>

        <!-- DEVICES METRIC -->
        <div class="metric-box" style="margin-bottom: 20px;">
          <div class="metric-header">
            <span class="metric-label">Устройства</span>
            <span style="font-size: 16px;">📱</span>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom: 4px;">
            <div class="metric-value">${deviceValue}</div>
            <div style="font-size: 12px; font-weight: 700; ${deviceBadgeStyle}">
              ${esc(deviceBadge)}
            </div>
          </div>
          <div class="aurora-progress-track">
            <div class="aurora-progress-bar" style="width: ${devicePercent}%;"></div>
          </div>
          <div class="metric-sub" style="margin-top: 6px;">
            ${esc(deviceSubText)}
          </div>
        </div>

        <!-- SUBSCRIPTION URL WITH ADJACENT ICON BUTTON -->
        <div class="sub-section-title">Ссылка на подписку</div>
        <div class="sub-link-row">
          <div class="sub-url-box" id="subUrlField">${esc(subUrl)}</div>
          <button type="button" class="btn-copy-icon" id="copyIconBtn" title="Скопировать ссылку" aria-label="Скопировать ссылку">
            <svg id="iconCopy" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
            </svg>
            <svg id="iconCheck" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display: none;">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
          </button>
        </div>

        <!-- ONE-TAP APP IMPORT BUTTONS -->
        <div class="sub-section-title">Быстрое подключение</div>
        <div class="clients-grid">
          <a href="${esc(happScheme)}" class="btn-client" id="happLaunchBtn">
            <div class="btn-client-logo happ">
              <svg viewBox="0 0 32 39" fill="none">
                <path d="M12.2983 4.41131L1.79344 14.9383L4.19455 0H13.1987L12.2983 4.41131Z" fill="currentColor"/>
                <path d="M13.5989 4.81234L3.09405 15.3393L0 34.5887L10.5048 24.0617L10.7305 22.6581H12.0982L18.7012 16.0411H11.794L13.5989 4.81234Z" fill="currentColor"/>
                <path d="M18.4011 34.1877L28.906 23.6607L32 4.41131L21.4952 14.9383L21.2695 16.3419H19.9018L13.2988 22.9589H20.206L18.4011 34.1877Z" fill="currentColor"/>
                <path d="M30.3066 4.41131L19.8018 14.9383L22.2029 0H31.207L30.3066 4.41131Z" fill="currentColor"/>
                <path d="M1.59335 34.5887L12.0982 24.0617L9.69709 39H0.692936L1.59335 34.5887Z" fill="currentColor"/>
                <path d="M19.6017 34.5887L30.1065 24.0617L27.7054 39H18.7012L19.6017 34.5887Z" fill="currentColor"/>
              </svg>
            </div>
            <div class="btn-client-info">
              <div class="btn-client-title">Happ</div>
              <div class="btn-client-desc">Открыть в приложении</div>
            </div>
          </a>

          <a href="${esc(incyScheme)}" class="btn-client" id="incyLaunchBtn">
            <div class="btn-client-logo incy">INCY</div>
            <div class="btn-client-info">
              <div class="btn-client-title">INCY</div>
              <div class="btn-client-desc">Открыть в приложении</div>
            </div>
          </a>
        </div>
      </section>

      <!-- RIGHT COLUMN: QR CODE & INSTRUCTIONS -->
      <section class="glass-card">
        <div class="qr-card-content">
          <div class="qr-header">
            <div class="qr-title">QR-код подписки</div>
            <div class="qr-desc">Отсканируйте камерой или нажмите для увеличения</div>
          </div>

          <div class="qr-code-wrapper" id="qrCardTrigger" title="Нажмите, чтобы открыть QR-код на весь экран" role="button" tabindex="0" aria-label="Увеличить QR-код">
            ${qrSvg}
          </div>

          <div class="guide-steps">
            <div class="guide-step">
              <span class="step-num">1</span>
              <span>Установите <b>Happ</b> или <b>INCY</b> на ваше устройство.</span>
            </div>
            <div class="guide-step">
              <span class="step-num">2</span>
              <span>Нажмите кнопку импорта или отсканируйте QR-код в приложении.</span>
            </div>
            <div class="guide-step">
              <span class="step-num">3</span>
              <span>Включите соединение и пользуйтесь быстрым свободным интернетом.</span>
            </div>
          </div>

          <!-- DISCREET SUPPORT LINK -->
          ${
            appealUrl
              ? `<div class="support-hint-block">
            <a href="${esc(appealUrl)}" target="_blank" rel="noopener noreferrer" class="support-discreet-link">Сообщить о проблеме</a>
          </div>`
              : ""
          }
        </div>
      </section>
    </div>
  </div>

  <!-- QR ZOOM MODAL -->
  <div class="qr-modal-backdrop" id="qrModal" aria-hidden="true">
    <div class="qr-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="qrModalTitle">
      <button type="button" class="qr-modal-close" id="qrModalClose" aria-label="Закрыть">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>

      <div class="qr-modal-header">
        <div class="qr-modal-title" id="qrModalTitle">QR-код подписки</div>
        <div class="qr-modal-sub">Наведите камеру смартфона для быстрого сканирования</div>
      </div>

      <div class="qr-modal-code-wrapper">
        ${qrSvg}
      </div>

      <div class="qr-modal-hint">
        Нажмите в любое место или клавишу Esc, чтобы закрыть
      </div>
    </div>
  </div>

  <!-- TOAST NOTIFICATION -->
  <div class="toast-pill" id="copyToast" role="status" aria-live="polite">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>
    <span>Ссылка скопирована в буфер обмена!</span>
  </div>

  <script>
    (function () {
      var rawSubUrl = ${jsonSubUrl};

      // Theme toggle logic
      var htmlEl = document.documentElement;
      var themeBtn = document.getElementById("themeToggleBtn");
      var themeIcon = document.getElementById("themeToggleIcon");
      var themeText = document.getElementById("themeToggleText");
      var metaThemeColor = document.getElementById("metaThemeColor");

      function syncThemeUi() {
        var isLight = htmlEl.getAttribute("data-theme") === "light";
        if (themeIcon) themeIcon.textContent = isLight ? "☀️" : "🌙";
        if (themeText) themeText.textContent = isLight ? "Светлая" : "Тёмная";
        if (metaThemeColor) {
          metaThemeColor.setAttribute("content", isLight ? "#f4f3fb" : "#0b0819");
        }
      }
      syncThemeUi();

      if (themeBtn) {
        themeBtn.addEventListener("click", function () {
          var isLight = htmlEl.getAttribute("data-theme") === "light";
          var nextTheme = isLight ? "dark" : "light";
          htmlEl.setAttribute("data-theme", nextTheme);
          try {
            localStorage.setItem("sub_dashboard_theme", nextTheme);
          } catch (e) {}
          syncThemeUi();
        });
      }

      // Copy to clipboard logic
      var copyBtn = document.getElementById("copyIconBtn");
      var iconCopy = document.getElementById("iconCopy");
      var iconCheck = document.getElementById("iconCheck");
      var toast = document.getElementById("copyToast");
      var toastTimer = null;

      function showToast() {
        if (!toast) return;
        toast.classList.add("show");
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
          toast.classList.remove("show");
        }, 2500);
      }

      function doCopy() {
        var textToCopy = rawSubUrl;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(textToCopy).then(onCopied).catch(fallbackCopy);
        } else {
          fallbackCopy();
        }

        function fallbackCopy() {
          var ta = document.createElement("textarea");
          ta.value = textToCopy;
          ta.style.position = "fixed";
          ta.style.left = "-9999px";
          document.body.appendChild(ta);
          ta.select();
          try {
            document.execCommand("copy");
            onCopied();
          } catch (e) {}
          document.body.removeChild(ta);
        }

        function onCopied() {
          if (copyBtn) copyBtn.classList.add("copied");
          if (iconCopy) iconCopy.style.display = "none";
          if (iconCheck) iconCheck.style.display = "block";
          showToast();
          setTimeout(function () {
            if (copyBtn) copyBtn.classList.remove("copied");
            if (iconCopy) iconCopy.style.display = "block";
            if (iconCheck) iconCheck.style.display = "none";
          }, 2000);
        }
      }

      if (copyBtn) {
        copyBtn.addEventListener("click", doCopy);
      }

      var urlField = document.getElementById("subUrlField");
      if (urlField) {
        urlField.addEventListener("click", doCopy);
      }

      // QR Zoom Modal logic
      var qrTrigger = document.getElementById("qrCardTrigger");
      var qrModal = document.getElementById("qrModal");
      var qrModalClose = document.getElementById("qrModalClose");

      function openQrModal() {
        if (!qrModal) return;
        qrModal.classList.add("open");
        qrModal.setAttribute("aria-hidden", "false");
        document.body.style.overflow = "hidden";
      }

      function closeQrModal() {
        if (!qrModal) return;
        qrModal.classList.remove("open");
        qrModal.setAttribute("aria-hidden", "true");
        document.body.style.overflow = "";
      }

      if (qrTrigger) {
        qrTrigger.addEventListener("click", openQrModal);
        qrTrigger.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openQrModal();
          }
        });
      }

      if (qrModalClose) {
        qrModalClose.addEventListener("click", function (e) {
          e.stopPropagation();
          closeQrModal();
        });
      }

      if (qrModal) {
        qrModal.addEventListener("click", function (e) {
          if (e.target === qrModal) {
            closeQrModal();
          }
        });
      }

      window.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && qrModal && qrModal.classList.contains("open")) {
          closeQrModal();
        }
      });
    })();
  </script>
</body>
</html>`;
}
