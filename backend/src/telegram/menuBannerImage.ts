import sharp from "sharp";
import { publicBrandName } from "../publicBrand.js";

export type MenuBannerUser = {
  id?: number;
  username?: string;
  first_name?: string;
};

export type MenuBannerKind =
  | "profile"
  | "welcome"
  | "subscription_pay"
  | "shop"
  | "support"
  | "appeals"
  | "buy_gb"
  | "buy_device"
  | "referral"
  | "ask_ai"
  | "whitelist"
  | "daily_gift"
  | "roulette";

const BANNER_W = 1280;
const BANNER_H = 720;
const MAX_LABEL_CHARS = 52;

function escapeXml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateLabel(raw: string, max = MAX_LABEL_CHARS): string {
  const s = String(raw ?? "").trim();
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(1, max - 1))}…`;
}

export function profileBannerLabel(from?: MenuBannerUser | null): string {
  const username = String(from?.username ?? "").trim();
  const first = String(from?.first_name ?? "").trim();
  const name = username ? `@${username}` : first || "друг";
  return truncateLabel(`${name}, ваш профиль`);
}

export function welcomeBannerLabel(from?: MenuBannerUser | null): string {
  const username = String(from?.username ?? "").trim();
  const first = String(from?.first_name ?? "").trim();
  const name = username ? `@${username}` : first || "друг";
  return truncateLabel(`Добро пожаловать, ${name}`);
}

function resolveUserDisplayName(from?: MenuBannerUser | null): string {
  const username = String(from?.username ?? "").trim();
  const first = String(from?.first_name ?? "").trim();
  if (username) return `@${username}`;
  if (first) return first;
  return "друг";
}

type BannerStat = {
  label: string;
  value: string;
  accent?: boolean;
};

type SectionMeta = {
  eyebrow: string;
  badge: string;
  statusLabel: string;
  title: string;
  defaultSubtitle: string;
  stats: [BannerStat, BannerStat, BannerStat];
  renderGraphic: () => string;
};

function getSectionMeta(kind: MenuBannerKind, userDisplayName: string): SectionMeta {
  switch (kind) {
    case "welcome":
      return {
        eyebrow: "БЫСТРЫЙ СТАРТ",
        badge: "СТАРТ",
        statusLabel: "Онлайн 24/7",
        title: publicBrandName("VPN"),
        defaultSubtitle: `Добро пожаловать, ${userDisplayName}`,
        stats: [
          { label: "СТАРТ", value: "За 1 минуту" },
          { label: "ПРИВАТНОСТЬ", value: "Без логов", accent: true },
          { label: "ДОСТУП", value: "Без границ" },
        ],
        renderGraphic: renderWelcomeGraphic,
      };

    case "subscription_pay":
    case "shop":
      return {
        eyebrow: "ТАРИФЫ И ОПЛАТА",
        badge: "ОПЛАТА",
        statusLabel: "Мгновенно",
        title: "Оплата подписки",
        defaultSubtitle: "Выбор тарифа · быстрое подключение",
        stats: [
          { label: "СПОСОБ", value: "СБП и карты" },
          { label: "КОМИССИЯ", value: "0%", accent: true },
          { label: "ВЫДАЧА", value: "Автоматически" },
        ],
        renderGraphic: renderShopGraphic,
      };

    case "support":
    case "appeals":
      return {
        eyebrow: "ПОМОЩЬ И ОБРАЩЕНИЯ",
        badge: "ПОДДЕРЖКА",
        statusLabel: "На связи",
        title: "Служба заботы",
        defaultSubtitle: "Поможем с любым вопросом 24/7",
        stats: [
          { label: "ОПЕРАТОР", value: "Живой ответ" },
          { label: "ВРЕМЯ", value: "До 5 минут", accent: true },
          { label: "РЕЖИМ", value: "24/7 онлайн" },
        ],
        renderGraphic: renderSupportGraphic,
      };

    case "buy_gb":
      return {
        eyebrow: "ПАКЕТЫ ТРАФИКА",
        badge: "ТРАФИК",
        statusLabel: "Без сгорания",
        title: "Докупить трафик",
        defaultSubtitle: "Дополнительные ГБ на полной скорости",
        stats: [
          { label: "ПАКЕТЫ", value: "+10 / +30 / +50" },
          { label: "СРОК", value: "Не сгорают", accent: true },
          { label: "СКОРОСТЬ", value: "Без лимита" },
        ],
        renderGraphic: renderBuyGbGraphic,
      };

    case "buy_device":
      return {
        eyebrow: "УПРАВЛЕНИЕ ДОСТУПОМ",
        badge: "УСТРОЙСТВА",
        statusLabel: "В Mini App",
        title: "Устройства",
        defaultSubtitle: "Подключённые гаджеты · управление и слоты",
        stats: [
          { label: "ПЛАТФОРМЫ", value: "iOS · Android" },
          { label: "УПРАВЛЕНИЕ", value: "В Mini App", accent: true },
          { label: "ДОСТУП", value: "Для всей семьи" },
        ],
        renderGraphic: renderBuyDeviceGraphic,
      };

    case "referral":
      return {
        eyebrow: "ПАРТНЁРСКАЯ ПРОГРАММА",
        badge: "РЕФЕРАЛЫ",
        statusLabel: "Бонусы",
        title: "Рефералы",
        defaultSubtitle: "Приглашай друзей · получай награды",
        stats: [
          { label: "ДРУГУ", value: "Приятный бонус" },
          { label: "ВАМ", value: "До 25% награды", accent: true },
          { label: "ВЫПЛАТА", value: "Дни и ГБ" },
        ],
        renderGraphic: renderReferralGraphic,
      };

    case "ask_ai":
      return {
        eyebrow: "УМНЫЙ ПОМОЩНИК",
        badge: "AI-ЧАТ",
        statusLabel: "24/7 онлайн",
        title: "AI-ассистент",
        defaultSubtitle: "Мгновенные ответы на ваши вопросы",
        stats: [
          { label: "ПОМОЩНИК", value: "Умный AI" },
          { label: "БАЗА", value: "Всё о сервисе", accent: true },
          { label: "РЕЖИМ", value: "24/7 онлайн" },
        ],
        renderGraphic: renderAskAiGraphic,
      };

    case "whitelist":
      return {
        eyebrow: "УМНЫЙ ДОСТУП",
        badge: "СПИСКИ",
        statusLabel: "Авто-выбор",
        title: "Белые списки",
        defaultSubtitle: "Банки и сайты РФ без выключения VPN",
        stats: [
          { label: "САЙТЫ РФ", value: "Банки и сервисы" },
          { label: "РАБОТА", value: "Автоматически", accent: true },
          { label: "УДОБСТВО", value: "Без пауз" },
        ],
        renderGraphic: renderWhitelistGraphic,
      };

    case "daily_gift":
    case "roulette":
      return {
        eyebrow: "ЕЖЕДНЕВНЫЙ ПОДАРОК",
        badge: "ПОДАРОК",
        statusLabel: "Доступно",
        title: "Колесо удачи",
        defaultSubtitle: "Ежедневные подарки · крути и выигрывай",
        stats: [
          { label: "ДРОП", value: "Каждый день" },
          { label: "ПРИЗЫ", value: "Дни и ГБ", accent: true },
          { label: "СКИДКИ", value: "До 50%" },
        ],
        renderGraphic: renderDailyGiftGraphic,
      };

    case "profile":
    default:
      return {
        eyebrow: "ЛИЧНЫЙ КАБИНЕТ",
        badge: "ПРОФИЛЬ",
        statusLabel: "Подключён",
        title: "Ваш профиль",
        defaultSubtitle: `${userDisplayName} · всё работает стабильно`,
        stats: [
          { label: "СТАТУС", value: "Активна" },
          { label: "СКОРОСТЬ", value: "Высокая", accent: true },
          { label: "ДОСТУП", value: "24/7 онлайн" },
        ],
        renderGraphic: renderProfileGraphic,
      };
  }
}

// --- Vector Graphics for Right Showcase Card (centered at (960, 360)) ---

function renderProfileGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <path d="M 0,-130 C 70,-130 115,-105 125,-100 C 125,30 85,115 0,145 C -85,115 -125,30 -125,-100 C -115,-105 -70,-130 0,-130 Z"
        fill="#0a1426" stroke="#0ea5e9" stroke-width="4"/>
      <path d="M 0,-115 C 60,-115 95,-95 105,-90 C 105,20 70,95 0,122 C -70,95 -105,20 -105,-90 C -95,-95 -60,-115 0,-115 Z"
        fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="8 6" opacity="0.6"/>

      <circle cx="0" cy="-35" r="38" fill="#38bdf8" stroke="#0284c7" stroke-width="3"/>
      <path d="M -65,58 C -65,10 -35,-5 0,-5 C 35,-5 65,10 65,58 C 65,72 55,78 40,78 L -40,78 C -55,78 -65,72 -65,58 Z"
        fill="#38bdf8" stroke="#0284c7" stroke-width="3"/>

      <circle cx="48" cy="42" r="28" fill="#070d1a" stroke="#38bdf8" stroke-width="3.5"/>
      <path d="M 40,38 L 48,30 L 56,38" fill="none" stroke="#7dd3fc" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M 48,30 L 48,54" fill="none" stroke="#7dd3fc" stroke-width="3.5" stroke-linecap="round"/>

      <circle cx="-95" cy="-20" r="5" fill="#38bdf8"/>
      <line x1="-95" y1="-20" x2="-65" y2="10" stroke="#38bdf8" stroke-width="2" stroke-dasharray="3 3"/>
      <circle cx="95" cy="-20" r="5" fill="#38bdf8"/>
      <line x1="95" y1="-20" x2="65" y2="10" stroke="#38bdf8" stroke-width="2" stroke-dasharray="3 3"/>
    </g>
  `;
}

function renderWelcomeGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <ellipse cx="0" cy="15" rx="140" ry="45" fill="none" stroke="#0ea5e9" stroke-width="3" stroke-dasharray="14 10" transform="rotate(-25)" opacity="0.7"/>

      <path d="M -20,65 L 0,135 L 20,65 Q 0,85 -20,65 Z" fill="#38bdf8" stroke="#7dd3fc" stroke-width="2"/>
      <path d="M -10,65 L 0,110 L 10,65 Z" fill="#ffffff"/>

      <g transform="rotate(-30)">
        <path d="M -35,30 L -75,65 L -35,55 Z" fill="#0284c7" stroke="#38bdf8" stroke-width="3"/>
        <path d="M 35,30 L 75,65 L 35,55 Z" fill="#0284c7" stroke="#38bdf8" stroke-width="3"/>

        <path d="M 0,-120 C 35,-60 40,20 35,65 L -35,65 C -40,20 -35,-60 0,-120 Z"
          fill="#0c182e" stroke="#38bdf8" stroke-width="4"/>

        <circle cx="0" cy="-40" r="20" fill="#38bdf8" stroke="#ffffff" stroke-width="3"/>
        <circle cx="-5" cy="-45" r="6" fill="#ffffff"/>

        <rect x="-34" y="5" width="68" height="12" fill="#0284c7"/>
      </g>

      <path d="M -90,-80 L -70,-80 M -80,-90 L -80,-70" stroke="#7dd3fc" stroke-width="3"/>
      <path d="M 90,-90 L 110,-90 M 100,-100 L 100,-80" stroke="#7dd3fc" stroke-width="3"/>
      <circle cx="-110" cy="40" r="4" fill="#38bdf8"/>
      <circle cx="110" cy="80" r="5" fill="#38bdf8"/>
    </g>
  `;
}

function renderShopGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <g transform="translate(10, 10)">
        <rect x="-120" y="-75" width="240" height="150" rx="16" fill="#0284c7"/>
      </g>
      <rect x="-120" y="-75" width="240" height="150" rx="16" fill="#0b162c" stroke="#38bdf8" stroke-width="4"/>

      <rect x="-95" y="-45" width="46" height="36" rx="6" fill="#0284c7" stroke="#7dd3fc" stroke-width="2"/>
      <line x1="-95" y1="-27" x2="-49" y2="-27" stroke="#070d1a" stroke-width="2"/>
      <line x1="-72" y1="-45" x2="-72" y2="-9" stroke="#070d1a" stroke-width="2"/>

      <path d="M -30,-40 C -22,-32 -22,-20 -30,-12" fill="none" stroke="#38bdf8" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M -22,-46 C -10,-34 -10,-14 -22,-2" fill="none" stroke="#38bdf8" stroke-width="3.5" stroke-linecap="round"/>

      <rect x="-95" y="15" width="100" height="10" rx="3" fill="#1e293b"/>
      <rect x="-95" y="35" width="60" height="14" rx="3" fill="#38bdf8"/>

      <polygon points="35,-120 70,-120 15,-10 65,-10 -25,125 5,10 -35,10"
        fill="#7dd3fc" stroke="#0284c7" stroke-width="3.5"/>

      <g transform="translate(85, 55)">
        <circle cx="0" cy="0" r="30" fill="#070d1a" stroke="#38bdf8" stroke-width="3.5"/>
        <text x="0" y="8" text-anchor="middle" font-family="'DejaVu Sans', sans-serif" font-size="28" font-weight="900" fill="#38bdf8">₽</text>
      </g>
    </g>
  `;
}

function renderSupportGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <path d="M -95,20 C -95,-95 95,-95 95,20" fill="none" stroke="#38bdf8" stroke-width="10" stroke-linecap="round"/>
      <path d="M -85,15 C -85,-80 85,-80 85,15" fill="none" stroke="#0284c7" stroke-width="3"/>

      <rect x="-115" y="-10" width="36" height="70" rx="12" fill="#0b162c" stroke="#38bdf8" stroke-width="4"/>
      <rect x="79" y="-10" width="36" height="70" rx="12" fill="#0b162c" stroke="#38bdf8" stroke-width="4"/>

      <path d="M -100,50 Q -90,105 -30,105 L 10,105" fill="none" stroke="#38bdf8" stroke-width="5" stroke-linecap="round"/>
      <rect x="10" y="93" width="32" height="24" rx="8" fill="#38bdf8" stroke="#0284c7" stroke-width="3"/>

      <g transform="translate(0, -10)">
        <circle cx="0" cy="0" r="46" fill="#081020" stroke="#0ea5e9" stroke-width="3.5"/>
        <path d="M 0,-18 C -14,-34 -38,-18 -38,4 C -38,24 0,38 0,38 C 0,38 38,24 38,4 C 38,-18 14,-34 0,-18 Z"
          fill="#38bdf8" stroke="#0284c7" stroke-width="2"/>
        <path d="M -22,6 L -10,6 L -5,-6 L 0,14 L 6,-4 L 11,6 L 22,6"
          fill="none" stroke="#070d1a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      </g>

      <path d="M 125,-15 C 138,5 138,25 125,45" fill="none" stroke="#7dd3fc" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M 140,-25 C 160,2 160,35 140,60" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round" stroke-dasharray="4 4"/>
    </g>
  `;
}

function renderBuyGbGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <path d="M -105,75 A 130 130 0 1 1 105,75" fill="none" stroke="#0c1930" stroke-width="26" stroke-linecap="round"/>
      <path d="M -105,75 A 130 130 0 1 1 80,-102" fill="none" stroke="#38bdf8" stroke-width="26" stroke-linecap="round"/>
      <path d="M -105,75 A 130 130 0 1 1 105,75" fill="none" stroke="#0284c7" stroke-width="4" stroke-linecap="round" stroke-dasharray="8 8"/>

      <circle cx="0" cy="5" r="62" fill="#091325" stroke="#38bdf8" stroke-width="4"/>

      <polygon points="12,-48 30,-48 6,-5 28,-5 -18,52 -6,5 -28,5"
        fill="#7dd3fc" stroke="#0284c7" stroke-width="2"/>

      <line x1="0" y1="5" x2="68" y2="-75" stroke="#ffffff" stroke-width="5" stroke-linecap="round"/>
      <circle cx="0" cy="5" r="14" fill="#38bdf8" stroke="#070d1a" stroke-width="3"/>

      <g transform="translate(0, 105)">
        <rect x="-65" y="-12" width="130" height="24" rx="6" fill="#0b172e" stroke="#38bdf8" stroke-width="2.5"/>
        <text x="0" y="5" text-anchor="middle" font-family="'DejaVu Sans', sans-serif" font-size="14" font-weight="900" fill="#7dd3fc" letter-spacing="2">TRAFFIC +MAX</text>
      </g>
    </g>
  `;
}

function renderBuyDeviceGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <!-- Световые связи между устройствами -->
      <path d="M -125,20 C -95,95 -40,105 0,72" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-dasharray="6 5" opacity="0.85"/>
      <path d="M 125,18 C 95,95 40,105 0,72" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-dasharray="6 5" opacity="0.85"/>
      <path d="M -112,-70 C -60,-118 60,-118 112,-70" fill="none" stroke="#0ea5e9" stroke-width="2" stroke-dasharray="4 6" opacity="0.55"/>

      <!-- Центральная панель управления устройствами -->
      <g transform="translate(0, -14)">
        <rect x="-102" y="-80" width="212" height="148" rx="14" fill="#0284c7" opacity="0.45"/>
        <rect x="-108" y="-86" width="216" height="150" rx="14" fill="#070e1c" stroke="#38bdf8" stroke-width="3.5"/>
        <rect x="-96" y="-74" width="192" height="24" rx="6" fill="#0c1930"/>
        <circle cx="-82" cy="-62" r="4" fill="#38bdf8"/>
        <circle cx="-68" cy="-62" r="4" fill="#0ea5e9"/>
        <circle cx="-54" cy="-62" r="4" fill="#7dd3fc" opacity="0.7"/>
        <rect x="-20" y="-66" width="102" height="8" rx="4" fill="#1e293b"/>

        <!-- Строка устройства 1 -->
        <rect x="-94" y="-38" width="188" height="26" rx="6" fill="#0b162b" stroke="#0ea5e9" stroke-width="1.5"/>
        <circle cx="-78" cy="-25" r="5" fill="#38bdf8"/>
        <rect x="-64" y="-29" width="76" height="8" rx="3" fill="#7dd3fc" opacity="0.9"/>
        <rect x="64" y="-31" width="20" height="12" rx="6" fill="#38bdf8"/>
        <circle cx="78" cy="-25" r="4" fill="#070e1c"/>

        <!-- Строка устройства 2 -->
        <rect x="-94" y="-4" width="188" height="26" rx="6" fill="#0b162b" stroke="#1e293b" stroke-width="1.5"/>
        <circle cx="-78" cy="9" r="5" fill="#38bdf8"/>
        <rect x="-64" y="5" width="96" height="8" rx="3" fill="#38bdf8" opacity="0.65"/>
        <rect x="64" y="3" width="20" height="12" rx="6" fill="#0ea5e9"/>
        <circle cx="78" cy="9" r="4" fill="#070e1c"/>

        <!-- Строка устройства 3 -->
        <rect x="-94" y="30" width="188" height="26" rx="6" fill="#0b162b" stroke="#1e293b" stroke-width="1.5"/>
        <circle cx="-78" cy="43" r="5" fill="#7dd3fc" opacity="0.6"/>
        <rect x="-64" y="39" width="60" height="8" rx="3" fill="#1e293b"/>
        <rect x="64" y="37" width="20" height="12" rx="6" fill="#1e293b"/>
        <circle cx="70" cy="43" r="4" fill="#7dd3fc"/>

        <!-- Подставка -->
        <path d="M -28,64 L 28,64 L 40,86 L -40,86 Z" fill="#0ea5e9"/>
        <rect x="-54" y="84" width="108" height="8" rx="4" fill="#38bdf8"/>
      </g>

      <!-- Смартфон слева -->
      <g transform="translate(-138, 22) rotate(-8)">
        <rect x="-34" y="-58" width="72" height="122" rx="14" fill="#0284c7" opacity="0.5"/>
        <rect x="-38" y="-62" width="72" height="122" rx="14" fill="#070e1c" stroke="#38bdf8" stroke-width="3"/>
        <rect x="-30" y="-48" width="56" height="92" rx="7" fill="#0b162b"/>
        <rect x="-10" y="-56" width="18" height="3.5" rx="2" fill="#38bdf8"/>
        <circle cx="-2" cy="-6" r="15" fill="#38bdf8" opacity="0.18"/>
        <circle cx="-2" cy="-6" r="10" fill="#38bdf8"/>
        <path d="M -7,-6 L -3,-2 L 4,-10" fill="none" stroke="#070e1c" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
        <rect x="-14" y="50" width="24" height="3.5" rx="2" fill="#7dd3fc"/>
      </g>

      <!-- Планшет справа -->
      <g transform="translate(136, 18) rotate(8)">
        <rect x="-42" y="-52" width="88" height="110" rx="12" fill="#0284c7" opacity="0.5"/>
        <rect x="-46" y="-56" width="88" height="110" rx="12" fill="#070e1c" stroke="#38bdf8" stroke-width="3"/>
        <rect x="-36" y="-44" width="68" height="82" rx="6" fill="#0b162b"/>
        <circle cx="-2" cy="-50" r="2.5" fill="#7dd3fc"/>
        <rect x="-26" y="-30" width="48" height="8" rx="3" fill="#38bdf8"/>
        <rect x="-26" y="-14" width="38" height="6" rx="3" fill="#1e293b"/>
        <rect x="-26" y="-2" width="44" height="6" rx="3" fill="#1e293b"/>
        <rect x="-26" y="14" width="48" height="14" rx="4" fill="#0ea5e9" opacity="0.35" stroke="#38bdf8" stroke-width="1.5"/>
        <circle cx="-2" cy="46" r="3" fill="#38bdf8"/>
      </g>

      <!-- Значок управления (слайдеры/настройки) -->
      <g transform="translate(0, 108)">
        <rect x="-34" y="-20" width="68" height="40" rx="20" fill="#38bdf8" stroke="#000000" stroke-width="3"/>
        <line x1="-18" y1="-6" x2="18" y2="-6" stroke="#070e1c" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="-6" cy="-6" r="5" fill="#7dd3fc" stroke="#070e1c" stroke-width="2.5"/>
        <line x1="-18" y1="6" x2="18" y2="6" stroke="#070e1c" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="8" cy="6" r="5" fill="#7dd3fc" stroke="#070e1c" stroke-width="2.5"/>
      </g>
    </g>
  `;
}

function renderReferralGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <g transform="translate(0, -95)">
        <circle cx="0" cy="0" r="28" fill="#38bdf8" stroke="#000" stroke-width="3"/>
        <circle cx="0" cy="-5" r="9" fill="#070e1c"/>
        <path d="M -12,14 C -12,5 -5,1 0,1 C 5,1 12,5 12,14 Z" fill="#070e1c"/>
      </g>

      <line x1="0" y1="-67" x2="-80" y2="-10" stroke="#38bdf8" stroke-width="3" stroke-dasharray="6 4"/>
      <line x1="0" y1="-67" x2="80" y2="-10" stroke="#38bdf8" stroke-width="3" stroke-dasharray="6 4"/>

      <g transform="translate(-80, -10)">
        <circle cx="0" cy="0" r="24" fill="#0b172d" stroke="#38bdf8" stroke-width="3"/>
        <circle cx="0" cy="-4" r="7" fill="#7dd3fc"/>
        <path d="M -10,12 C -10,4 -4,1 0,1 C 4,1 10,4 10,12 Z" fill="#7dd3fc"/>
      </g>

      <g transform="translate(80, -10)">
        <circle cx="0" cy="0" r="24" fill="#0b172d" stroke="#38bdf8" stroke-width="3"/>
        <circle cx="0" cy="-4" r="7" fill="#7dd3fc"/>
        <path d="M -10,12 C -10,4 -4,1 0,1 C 4,1 10,4 10,12 Z" fill="#7dd3fc"/>
      </g>

      <g transform="translate(0, 65)">
        <rect x="-65" y="-35" width="130" height="75" rx="8" fill="#0284c7"/>
        <rect x="-68" y="-38" width="130" height="75" rx="8" fill="#070e1c" stroke="#38bdf8" stroke-width="3.5"/>
        <rect x="-14" y="-38" width="28" height="75" fill="#38bdf8"/>
        <rect x="-76" y="-52" width="146" height="20" rx="4" fill="#0c1830" stroke="#38bdf8" stroke-width="3"/>
        <rect x="-14" y="-52" width="28" height="20" fill="#38bdf8"/>

        <path d="M -16,-52 C -35,-80 -5,-80 -5,-52 Z" fill="#7dd3fc" stroke="#0284c7" stroke-width="2"/>
        <path d="M 16,-52 C 35,-80 5,-80 5,-52 Z" fill="#7dd3fc" stroke="#0284c7" stroke-width="2"/>
        <circle cx="0" cy="-52" r="7" fill="#ffffff"/>
      </g>

      <path d="M -115,55 L -100,55 M -108,47 L -108,63" stroke="#7dd3fc" stroke-width="3"/>
      <path d="M 115,55 L 130,55 M 122,47 L 122,63" stroke="#7dd3fc" stroke-width="3"/>
    </g>
  `;
}

function renderAskAiGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <polygon points="0,-125 108,-62 108,62 0,125 -108,62 -108,-62"
        fill="#070f1e" stroke="#0ea5e9" stroke-width="3.5"/>
      <polygon points="0,-110 95,-55 95,55 0,110 -95,55 -95,-55"
        fill="#0a1529" stroke="#38bdf8" stroke-width="2" stroke-dasharray="8 6"/>

      <line x1="0" y1="-125" x2="0" y2="-145" stroke="#38bdf8" stroke-width="3"/>
      <circle cx="0" cy="-148" r="5" fill="#7dd3fc"/>
      <line x1="108" y1="62" x2="128" y2="72" stroke="#38bdf8" stroke-width="3"/>
      <circle cx="131" cy="74" r="5" fill="#7dd3fc"/>
      <line x1="-108" y1="62" x2="-128" y2="72" stroke="#38bdf8" stroke-width="3"/>
      <circle cx="-131" cy="74" r="5" fill="#7dd3fc"/>

      <circle cx="0" cy="0" r="45" fill="#081020" stroke="#38bdf8" stroke-width="3.5"/>

      <path d="M 0,-34 Q 0,0 -34,0 Q 0,0 0,34 Q 0,0 34,0 Q 0,0 0,-34 Z"
        fill="#7dd3fc" stroke="#ffffff" stroke-width="1.5"/>

      <circle cx="-50" cy="-35" r="8" fill="#38bdf8"/>
      <line x1="-50" y1="-35" x2="-25" y2="-15" stroke="#38bdf8" stroke-width="2.5"/>

      <circle cx="50" cy="-35" r="8" fill="#38bdf8"/>
      <line x1="50" y1="-35" x2="25" y2="-15" stroke="#38bdf8" stroke-width="2.5"/>

      <circle cx="-55" cy="25" r="8" fill="#38bdf8"/>
      <line x1="-55" y1="25" x2="-25" y2="15" stroke="#38bdf8" stroke-width="2.5"/>

      <circle cx="55" cy="25" r="8" fill="#38bdf8"/>
      <line x1="55" y1="25" x2="25" y2="15" stroke="#38bdf8" stroke-width="2.5"/>

      <g transform="translate(75, -85)">
        <path d="M 0,-16 Q 0,0 -16,0 Q 0,0 0,16 Q 0,0 16,0 Q 0,0 0,-16 Z" fill="#ffffff"/>
      </g>
    </g>
  `;
}

function renderWhitelistGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <path d="M 0,-125 C 65,-125 110,-100 120,-95 C 120,30 80,110 0,138 C -80,110 -120,30 -120,-95 C -110,-100 -65,-125 0,-125 Z"
        fill="#081020" stroke="#0ea5e9" stroke-width="3.5"/>

      <g transform="translate(-48, 5)">
        <rect x="-24" y="-70" width="48" height="130" rx="8" fill="#111827" stroke="#1e293b" stroke-width="2"/>
        <line x1="-15" y1="-20" x2="15" y2="10" stroke="#64748b" stroke-width="3"/>
        <line x1="15" y1="-20" x2="-15" y2="10" stroke="#64748b" stroke-width="3"/>
        <circle cx="0" cy="-5" r="18" fill="none" stroke="#64748b" stroke-width="2.5"/>
        <text x="0" y="45" text-anchor="middle" font-family="'DejaVu Sans Mono', monospace" font-size="10" fill="#64748b">BLOCKED</text>
      </g>

      <g transform="translate(48, 5)">
        <rect x="-24" y="-70" width="48" height="130" rx="8" fill="#0c1b33" stroke="#38bdf8" stroke-width="3"/>
        <path d="M 0,-50 L 0,40" stroke="#7dd3fc" stroke-width="4" stroke-dasharray="8 4"/>
        <polygon points="0,-60 -8,-45 8,-45" fill="#7dd3fc"/>
        <circle cx="0" cy="-5" r="18" fill="#38bdf8" stroke="#0284c7" stroke-width="2"/>
        <path d="M -7,-5 L -2,0 L 7,-9" fill="none" stroke="#070d1a" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
        <text x="0" y="45" text-anchor="middle" font-family="'DejaVu Sans Mono', monospace" font-size="10" font-weight="700" fill="#7dd3fc">DIRECT</text>
      </g>

      <line x1="0" y1="-105" x2="0" y2="115" stroke="#38bdf8" stroke-width="2" stroke-dasharray="6 6"/>
      <circle cx="0" cy="-105" r="6" fill="#38bdf8"/>
      <circle cx="0" cy="115" r="6" fill="#38bdf8"/>
    </g>
  `;
}

function renderDailyGiftGraphic(): string {
  return `
    <g transform="translate(960, 360)">
      <circle cx="0" cy="0" r="130" fill="#081020" stroke="#0ea5e9" stroke-width="6"/>
      <circle cx="0" cy="0" r="120" fill="#0a1529" stroke="#38bdf8" stroke-width="2" stroke-dasharray="10 6"/>

      <g stroke="#38bdf8" stroke-width="2.5">
        <line x1="0" y1="-120" x2="0" y2="120"/>
        <line x1="-120" y1="0" x2="120" y2="0"/>
        <line x1="-85" y1="-85" x2="85" y2="85"/>
        <line x1="-85" y1="85" x2="85" y2="-85"/>
      </g>

      <path d="M 0,0 L 0,-120 A 120 120 0 0 1 85,-85 Z" fill="#38bdf8" opacity="0.25"/>
      <path d="M 0,0 L 85,85 A 120 120 0 0 1 0,120 Z" fill="#38bdf8" opacity="0.25"/>
      <path d="M 0,0 L -120,0 A 120 120 0 0 1 -85,-85 Z" fill="#7dd3fc" opacity="0.35"/>

      <circle cx="45" cy="-85" r="6" fill="#7dd3fc"/>
      <circle cx="95" cy="0" r="6" fill="#7dd3fc"/>
      <circle cx="-45" cy="85" r="6" fill="#7dd3fc"/>
      <circle cx="-95" cy="0" r="6" fill="#7dd3fc"/>

      <circle cx="0" cy="0" r="42" fill="#070e1c" stroke="#38bdf8" stroke-width="4"/>
      <path d="M 0,-24 L 6,-8 L 24,0 L 6,8 L 0,24 L -6,8 L -24,0 L -6,-8 Z"
        fill="#7dd3fc" stroke="#ffffff" stroke-width="1.5"/>

      <g transform="translate(0, -130)">
        <polygon points="0,15 -14,-15 14,-15" fill="#38bdf8" stroke="#000000" stroke-width="2.5"/>
        <circle cx="0" cy="-8" r="4" fill="#ffffff"/>
      </g>
    </g>
  `;
}

export function buildMenuBannerSvg(
  kind: MenuBannerKind = "profile",
  customSubtitle?: string,
  user?: MenuBannerUser | null,
): string {
  const userDisplayName = resolveUserDisplayName(user);
  const meta = getSectionMeta(kind, userDisplayName);
  const rawSubtitle = customSubtitle || meta.defaultSubtitle;
  const subtitle = truncateLabel(rawSubtitle, MAX_LABEL_CHARS);

  const brand = publicBrandName("VPN");
  const brandUpper = brand.toUpperCase();
  const brandPillW = Math.max(118, Math.min(240, brandUpper.length * 14 + 48));
  const titleFontSize = meta.title.length > 14 ? 54 : meta.title.length > 11 ? 60 : 66;
  const subtitleFontSize = subtitle.length > 40 ? 24 : 27;

  const dotMatrix = Array.from({ length: 14 }, (_, r) =>
    Array.from({ length: 24 }, (_, c) => `<circle cx="${40 + c * 52}" cy="${40 + r * 52}" r="1.2"/>`).join(""),
  ).join("");

  const statsSvg = meta.stats
    .map((st, idx) => {
      const x = idx * 212;
      const valColor = st.accent ? "#38bdf8" : "#f8fafc";
      const valSize = st.value.length > 14 ? 16 : st.value.length > 11 ? 17.5 : 20.5;
      return `
      <g transform="translate(${x}, 0)">
        <rect x="0" y="0" width="198" height="86" rx="22" fill="#0f172a" fill-opacity="0.48" stroke="#ffffff" stroke-opacity="0.12" stroke-width="1"/>
        <text x="22" y="34" font-family="'DejaVu Sans', Arial, sans-serif" font-size="12.5" font-weight="600" fill="#94a3b8" letter-spacing="0.8">${escapeXml(st.label)}</text>
        <text x="22" y="64" font-family="'DejaVu Sans', Arial, sans-serif" font-size="${valSize}" font-weight="700" fill="${valColor}">${escapeXml(st.value)}</text>
      </g>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${BANNER_W}" height="${BANNER_H}" viewBox="0 0 ${BANNER_W} ${BANNER_H}">
  <defs>
    <linearGradient id="bgAurora" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#070a14"/>
      <stop offset="50%" stop-color="#0c1224"/>
      <stop offset="100%" stop-color="#090d1a"/>
    </linearGradient>
    <radialGradient id="orbA" cx="22%" cy="18%" r="48%">
      <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.46"/>
      <stop offset="100%" stop-color="#3b82f6" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="orbB" cx="82%" cy="76%" r="52%">
      <stop offset="0%" stop-color="#06b6d4" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="#06b6d4" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="orbC" cx="68%" cy="18%" r="36%">
      <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="glassBorder" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.34"/>
      <stop offset="45%" stop-color="#60a5fa" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.3"/>
    </linearGradient>
    <linearGradient id="glassFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.09"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.03"/>
    </linearGradient>
    <linearGradient id="accentPill" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#3b82f6"/>
      <stop offset="100%" stop-color="#06b6d4"/>
    </linearGradient>
    <filter id="softGlow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="24" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>

  <!-- 1. Глубокий фон Aurora -->
  <rect width="100%" height="100%" fill="url(#bgAurora)"/>
  <rect width="100%" height="100%" fill="url(#orbA)"/>
  <rect width="100%" height="100%" fill="url(#orbB)"/>
  <rect width="100%" height="100%" fill="url(#orbC)"/>

  <!-- 2. Деликатная сетка точек -->
  <g opacity="0.14" fill="#cbd5e1">${dotMatrix}</g>

  <!-- 3. Парящая стеклянная карточка -->
  <rect x="64" y="64" width="1152" height="592" rx="40" fill="url(#glassFill)" stroke="url(#glassBorder)" stroke-width="1.5"/>
  <line x1="140" y1="65" x2="720" y2="65" stroke="#ffffff" stroke-opacity="0.45" stroke-width="1.5" stroke-linecap="round"/>

  <!-- 4. Верхняя строка: бренд, раздел и статус -->
  <g transform="translate(124, 120)">
    <rect x="0" y="0" width="${brandPillW}" height="40" rx="20" fill="url(#accentPill)"/>
    <text x="${brandPillW / 2}" y="25" text-anchor="middle"
      font-family="'DejaVu Sans', Arial, sans-serif" font-size="16" font-weight="700"
      fill="#ffffff" letter-spacing="1.2">${escapeXml(brandUpper)}</text>
    <text x="${brandPillW + 24}" y="25"
      font-family="'DejaVu Sans', Arial, sans-serif" font-size="15" font-weight="600"
      fill="#94a3b8" letter-spacing="2">${escapeXml(meta.badge)}</text>
  </g>

  <g transform="translate(968, 122)">
    <rect x="0" y="0" width="188" height="36" rx="18" fill="#0f172a" fill-opacity="0.55" stroke="#38bdf8" stroke-opacity="0.4" stroke-width="1"/>
    <circle cx="22" cy="18" r="5" fill="#38bdf8"/>
    <text x="38" y="23" font-family="'DejaVu Sans', Arial, sans-serif" font-size="14" font-weight="600" fill="#e2e8f0">${escapeXml(meta.statusLabel)}</text>
  </g>

  <!-- 5. Левый текстовый блок -->
  <g transform="translate(124, 248)">
    <text x="0" y="0"
      font-family="'DejaVu Sans', Arial, sans-serif" font-size="17" font-weight="600"
      fill="#60a5fa" letter-spacing="3">${escapeXml(meta.eyebrow)}</text>
    <text x="0" y="76"
      font-family="'DejaVu Sans', Arial, sans-serif" font-size="${titleFontSize}" font-weight="800"
      fill="#f8fafc">${escapeXml(meta.title)}</text>
    <text x="0" y="130"
      font-family="'DejaVu Sans', Arial, sans-serif" font-size="${subtitleFontSize}" font-weight="400"
      fill="#cbd5e1">${escapeXml(subtitle)}</text>
  </g>

  <!-- 6. Нижний ряд: 3 чистые стеклянные карточки -->
  <g transform="translate(124, 476)">${statsSvg}</g>

  <!-- 7. Правый стеклянный медальон с графикой раздела -->
  <g transform="translate(960, 388)">
    <circle cx="0" cy="0" r="168" fill="#0ea5e9" opacity="0.14" filter="url(#softGlow)"/>
    <circle cx="0" cy="0" r="154" fill="none" stroke="#60a5fa" stroke-opacity="0.22" stroke-width="1.5"/>
    <circle cx="0" cy="0" r="134" fill="#0f172a" fill-opacity="0.54" stroke="url(#glassBorder)" stroke-width="1.5"/>
  </g>

  <g transform="translate(960, 388) scale(0.76) translate(-960, -360)">
    ${meta.renderGraphic()}
  </g>
</svg>`;
}

const KNOWN_KINDS = new Set<string>([
  "profile",
  "welcome",
  "subscription_pay",
  "shop",
  "support",
  "appeals",
  "buy_gb",
  "buy_device",
  "referral",
  "ask_ai",
  "whitelist",
  "daily_gift",
  "roulette",
]);

export async function renderMenuBannerPng(
  labelOrOptions:
    | string
    | { kind?: MenuBannerKind; label?: string; user?: MenuBannerUser | null },
  explicitKind?: MenuBannerKind,
  explicitUser?: MenuBannerUser | null,
): Promise<Buffer> {
  let kind: MenuBannerKind = explicitKind ?? "profile";
  let customSubtitle: string | undefined;
  let user: MenuBannerUser | null | undefined = explicitUser;

  if (typeof labelOrOptions === "object" && labelOrOptions !== null) {
    if (labelOrOptions.kind) kind = labelOrOptions.kind;
    if (labelOrOptions.label) customSubtitle = labelOrOptions.label;
    if (labelOrOptions.user) user = labelOrOptions.user;
  } else if (typeof labelOrOptions === "string") {
    const trimmed = labelOrOptions.trim();
    if (KNOWN_KINDS.has(trimmed)) {
      kind = trimmed as MenuBannerKind;
    } else {
      customSubtitle = trimmed;
    }
  }

  const svg = buildMenuBannerSvg(kind, customSubtitle, user);
  return sharp(Buffer.from(svg, "utf8")).png({ compressionLevel: 8 }).toBuffer();
}

export async function renderMenuBannerForUser(
  from?: MenuBannerUser | null,
  kind: MenuBannerKind = "profile",
  customSubtitle?: string,
): Promise<Buffer> {
  return renderMenuBannerPng({ kind, label: customSubtitle, user: from });
}
