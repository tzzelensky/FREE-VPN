import { getCachedCountryCode } from "./configVaultGeminiChecker.js";
import { publicBrandName } from "./publicBrand.js";

const LETTER_A = 0x41;
const REGIONAL_INDICATOR_A = 0x1f1e6;

/** Два латинских символа A–Z → флаг (emoji regional indicators). */
export function countryFlagEmoji(alpha2: string | undefined | null): string {
  let c = String(alpha2 ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  if (c === "UK") c = "GB";
  if (c === "SU") c = "RU";
  if (c === "EU") return "🇪🇺";
  if (c.length !== 2) return "";
  const codePoints = [...c].map((ch) => REGIONAL_INDICATOR_A + (ch.charCodeAt(0) - LETTER_A));
  return String.fromCodePoint(...codePoints);
}

/** Флаг страны (региональные индикаторы Unicode) из любой части строки. */
export function extractCountryFlag(text: string): string {
  const t = String(text ?? "").trim();
  if (!t) return "";
  const m = t.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u);
  return m?.[0] ?? "";
}

/** Ведущий флаг страны (региональные индикаторы Unicode) из названия узла. */
export function extractLeadingCountryFlag(name: string): string {
  const t = String(name ?? "").trim();
  if (!t) return "";
  const m = t.match(/^(?:[\u{1F1E6}-\u{1F1FF}]{2})+/u);
  if (m?.[0]) return m[0];
  const bracketMatch = t.match(/^[\[(]?([\u{1F1E6}-\u{1F1FF}]{2})[\])]?/u);
  return bracketMatch?.[1] ?? "";
}

export const COUNTRY_PATTERNS: Array<[RegExp, string]> = [
  [/(?:^|[^a-zа-яё0-9])(?:finland|helsinki|хельсинк[а-яё]*|финлянд[а-яё]*|fin|fi)(?:[^a-zа-яё0-9]|$)/iu, "FI"],
  [/(?:^|[^a-zа-яё0-9])(?:germany|deutschland|frankfurt|berlin|герман[а-яё]*|франкфурт[а-яё]*|берлин[а-яё]*|deu|de)(?:[^a-zа-яё0-9]|$)/iu, "DE"],
  [/(?:^|[^a-zа-яё0-9])(?:netherlands|holland|amsterdam|нидерланд[а-яё]*|голланд[а-яё]*|амстердам[а-яё]*|nld|nl)(?:[^a-zа-яё0-9]|$)/iu, "NL"],
  [/(?:^|[^a-zа-яё0-9])(?:sweden|stockholm|швеци[а-яё]*|стокгольм[а-яё]*|swe|se)(?:[^a-zа-яё0-9]|$)/iu, "SE"],
  [/(?:^|[^a-zа-яё0-9])(?:united\s+states|america|сша|америк[а-яё]*|new\s+york|miami|usa|us)(?:[^a-zа-яё0-9]|$)/iu, "US"],
  [/(?:^|[^a-zа-яё0-9])(?:united\s+kingdom|england|britain|london|великобритан[а-яё]*|англия|лондон[а-яё]*|gbr|gb|uk)(?:[^a-zа-яё0-9]|$)/iu, "GB"],
  [/(?:^|[^a-zа-яё0-9])(?:france|paris|франци[а-яё]*|париж[а-яё]*|fra|fr)(?:[^a-zа-яё0-9]|$)/iu, "FR"],
  [/(?:^|[^a-zа-яё0-9])(?:poland|warsaw|польш[а-яё]*|варшав[а-яё]*|pol|pl)(?:[^a-zа-яё0-9]|$)/iu, "PL"],
  [/(?:^|[^a-zа-яё0-9])(?:austria|vienna|австри[а-яё]*|вен[аеы]|aut|at)(?:[^a-zа-яё0-9]|$)/iu, "AT"],
  [/(?:^|[^a-zа-яё0-9])(?:switzerland|swiss|zurich|швейцари[а-яё]*|цюрих[а-яё]*|che|ch)(?:[^a-zа-яё0-9]|$)/iu, "CH"],
  [/(?:^|[^a-zа-яё0-9])(?:kazakhstan|almaty|astana|казахстан[а-яё]*|алмат[а-яё]*|астан[а-яё]*|kaz|kz)(?:[^a-zа-яё0-9]|$)/iu, "KZ"],
  [/(?:^|[^a-zа-яё0-9])(?:turkey|istanbul|турци[а-яё]*|стамбул[а-яё]*|tur|tr)(?:[^a-zа-яё0-9]|$)/iu, "TR"],
  [/(?:^|[^a-zа-яё0-9])(?:russia|moscow|spb|росси[а-яё]*|москв[а-яё]*|спб|санкт-петербург|петербург|питер|казань|екатеринбург|rus|ru)(?:[^a-zа-яё0-9]|$)/iu, "RU"],
  [/(?:^|[^a-zа-яё0-9])(?:spain|madrid|barcelona|испани[а-яё]*|мадрид[а-яё]*|барселон[а-яё]*|esp|es)(?:[^a-zа-яё0-9]|$)/iu, "ES"],
  [/(?:^|[^a-zа-яё0-9])(?:italy|rome|milan|итали[а-яё]*|рим|милан[а-яё]*|ita|it)(?:[^a-zа-яё0-9]|$)/iu, "IT"],
  [/(?:^|[^a-zа-яё0-9])(?:canada|toronto|montreal|канад[а-яё]*|торонто|монреал[а-яё]*|can|ca)(?:[^a-zа-яё0-9]|$)/iu, "CA"],
  [/(?:^|[^a-zа-яё0-9])(?:japan|tokyo|япони[а-яё]*|токио|jpn|jp)(?:[^a-zа-яё0-9]|$)/iu, "JP"],
  [/(?:^|[^a-zа-яё0-9])(?:singapore|сингапур[а-яё]*|sgp|sg)(?:[^a-zа-яё0-9]|$)/iu, "SG"],
  [/(?:^|[^a-zа-яё0-9])(?:hong\s*kong|гонконг[а-яё]*|hkg|hk)(?:[^a-zа-яё0-9]|$)/iu, "HK"],
  [/(?:^|[^a-zа-яё0-9])(?:taiwan|тайвань|twn|tw)(?:[^a-zа-яё0-9]|$)/iu, "TW"],
  [/(?:^|[^a-zа-яё0-9])(?:india|инди[а-яё]*|ind|in)(?:[^a-zа-яё0-9]|$)/iu, "IN"],
  [/(?:^|[^a-zа-яё0-9])(?:korea|seoul|коре[а-яё]*|сеул|kor|kr)(?:[^a-zа-яё0-9]|$)/iu, "KR"],
  [/(?:^|[^a-zа-яё0-9])(?:uae|emirates|dubai|оаэ|эмират[а-яё]*|дуба[йи]|are|ae)(?:[^a-zа-яё0-9]|$)/iu, "AE"],
  [/(?:^|[^a-zа-яё0-9])(?:israel|tel\s*aviv|израиль|тель-авив|isr|il)(?:[^a-zа-яё0-9]|$)/iu, "IL"],
  [/(?:^|[^a-zа-яё0-9])(?:brazil|brasil|бразили[а-яё]*|bra|br)(?:[^a-zа-яё0-9]|$)/iu, "BR"],
  [/(?:^|[^a-zа-яё0-9])(?:uzbekistan|tashkent|узбекистан[а-яё]*|ташкент[а-яё]*|uzb|uz)(?:[^a-zа-яё0-9]|$)/iu, "UZ"],
  [/(?:^|[^a-zа-яё0-9])(?:china|beijing|кита[йи]|пекин[а-яё]*|chn|cn)(?:[^a-zа-яё0-9]|$)/iu, "CN"],
  [/(?:^|[^a-zа-яё0-9])(?:norway|oslo|норвеги[а-яё]*|осло|nor|no)(?:[^a-zа-яё0-9]|$)/iu, "NO"],
  [/(?:^|[^a-zа-яё0-9])(?:denmark|copenhagen|дани[а-яё]*|копенгаген[а-яё]*|dnk|dk)(?:[^a-zа-яё0-9]|$)/iu, "DK"],
  [/(?:^|[^a-zа-яё0-9])(?:czech|prague|чехи[а-яё]*|праг[а-яё]*|cze|cz)(?:[^a-zа-яё0-9]|$)/iu, "CZ"],
  [/(?:^|[^a-zа-яё0-9])(?:romania|bucharest|румыни[а-яё]*|бухарест[а-яё]*|rou|ro)(?:[^a-zа-яё0-9]|$)/iu, "RO"],
  [/(?:^|[^a-zа-яё0-9])(?:bulgaria|sofia|болгари[а-яё]*|софи[а-яё]*|bgr|bg)(?:[^a-zа-яё0-9]|$)/iu, "BG"],
  [/(?:^|[^a-zа-яё0-9])(?:hungary|budapest|венгри[а-яё]*|будапешт[а-яё]*|hun|hu)(?:[^a-zа-яё0-9]|$)/iu, "HU"],
  [/(?:^|[^a-zа-яё0-9])(?:estonia|tallinn|эстони[а-яё]*|таллин[а-яё]*|est|ee)(?:[^a-zа-яё0-9]|$)/iu, "EE"],
  [/(?:^|[^a-zа-яё0-9])(?:latvia|riga|латви[а-яё]*|риг[а-яё]*|lva|lv)(?:[^a-zа-яё0-9]|$)/iu, "LV"],
  [/(?:^|[^a-zа-яё0-9])(?:lithuania|vilnius|литв[а-яё]*|вильнюс[а-яё]*|ltu|lt)(?:[^a-zа-яё0-9]|$)/iu, "LT"],
  [/(?:^|[^a-zа-яё0-9])(?:ukraine|kyiv|kiev|украин[а-яё]*|киев[а-яё]*|ukr|ua)(?:[^a-zа-яё0-9]|$)/iu, "UA"],
  [/(?:^|[^a-zа-яё0-9])(?:belarus|minsk|беларусь|белорусси[а-яё]*|минск[а-яё]*|blr|by)(?:[^a-zа-яё0-9]|$)/iu, "BY"],
  [/(?:^|[^a-zа-яё0-9])(?:albania|tirana|албани[а-яё]*|тиран[а-яё]*|alb|al)(?:[^a-zа-яё0-9]|$)/iu, "AL"],
  [/(?:^|[^a-zа-яё0-9])(?:ireland|dublin|ирланди[а-яё]*|дублин[а-яё]*|irl|ie)(?:[^a-zа-яё0-9]|$)/iu, "IE"],
  [/(?:^|[^a-zа-яё0-9])(?:portugal|lisbon|португали[а-яё]*|лиссабон[а-яё]*|prt|pt)(?:[^a-zа-яё0-9]|$)/iu, "PT"],
  [/(?:^|[^a-zа-яё0-9])(?:greece|athens|греци[а-яё]*|афин[а-яё]*|grc|gr)(?:[^a-zа-яё0-9]|$)/iu, "GR"],
  [/(?:^|[^a-zа-яё0-9])(?:cyprus|кипр[а-яё]*|cyp|cy)(?:[^a-zа-яё0-9]|$)/iu, "CY"],
  [/(?:^|[^a-zа-яё0-9])(?:armenia|yerevan|армени[а-яё]*|ереван[а-яё]*|arm|am)(?:[^a-zа-яё0-9]|$)/iu, "AM"],
  [/(?:^|[^a-zа-яё0-9])(?:georgia|tbilisi|грузи[а-яё]*|тбилиси|geo|ge)(?:[^a-zа-яё0-9]|$)/iu, "GE"],
  [/(?:^|[^a-zа-яё0-9])(?:moldova|chisinau|молдов[а-яё]*|кишинев[а-яё]*|mda|md)(?:[^a-zа-яё0-9]|$)/iu, "MD"],
  [/(?:^|[^a-zа-яё0-9])(?:serbia|belgrade|серби[а-яё]*|белград[а-яё]*|srb|rs)(?:[^a-zа-яё0-9]|$)/iu, "RS"],
  [/(?:^|[^a-zа-яё0-9])(?:croatia|zagreb|хорвати[а-яё]*|загреб[а-яё]*|hrv|hr)(?:[^a-zа-яё0-9]|$)/iu, "HR"],
  [/(?:^|[^a-zа-яё0-9])(?:slovakia|bratislava|словаки[а-яё]*|братислав[а-яё]*|svk|sk)(?:[^a-zа-яё0-9]|$)/iu, "SK"],
  [/(?:^|[^a-zа-яё0-9])(?:slovenia|ljubljana|словени[а-яё]*|люблян[а-яё]*|svn|si)(?:[^a-zа-яё0-9]|$)/iu, "SI"],
  [/(?:^|[^a-zа-яё0-9])(?:iceland|reykjavik|исландия|рейкьявик[а-яё]*|isl|is)(?:[^a-zа-яё0-9]|$)/iu, "IS"],
  [/(?:^|[^a-zа-яё0-9])(?:luxembourg|люксембург[а-яё]*|lux|lu)(?:[^a-zа-яё0-9]|$)/iu, "LU"],
  [/(?:^|[^a-zа-яё0-9])(?:belgium|brussels|бельги[а-яё]*|брюссель[а-яё]*|bel|be)(?:[^a-zа-яё0-9]|$)/iu, "BE"],
  [/(?:^|[^a-zа-яё0-9])(?:australia|sydney|melbourne|австрали[а-яё]*|сидне[а-яё]*|aus|au)(?:[^a-zа-яё0-9]|$)/iu, "AU"],
  [/(?:^|[^a-zа-яё0-9])(?:new\s+zealand|auckland|новая\s+зеланди[а-яё]*|nzl|nz)(?:[^a-zа-яё0-9]|$)/iu, "NZ"],
  [/(?:^|[^a-zа-яё0-9])(?:europe|европ[а-яё]*|eur|eu)(?:[^a-zа-яё0-9]|$)/iu, "EU"],
];

export function detectCountryCodeFromText(text: string): string | null {
  const t = String(text ?? "").trim();
  if (!t) return null;
  for (const [re, code] of COUNTRY_PATTERNS) {
    if (re.test(t)) return code;
  }
  return null;
}

export function detectCountryCodeFromHost(host: string): string | null {
  const h = String(host ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return null;
  const tldMatch = h.match(/\.([a-z]{2})$/);
  if (tldMatch) {
    const tld = tldMatch[1]!.toUpperCase();
    if (tld === "SU") return "RU";
    if (tld === "UK") return "GB";
    if (COUNTRY_PATTERNS.some(([, c]) => c === tld)) {
      return tld;
    }
  }
  if (/\.xn--p1ai$/i.test(h)) return "RU";
  return detectCountryCodeFromText(h);
}

/**
 * Синхронное сопоставление имени / адреса узла с эмодзи флагом страны.
 * Ищет: 0) явно переданный countryCode, 1) готовый эмодзи в тексте, 2) ключевые слова стран, 3) домен хоста, 4) кэш GeoIP.
 */
export function resolveCountryFlag(name: string, hostOrIp?: string, countryCode?: string | null): string {
  if (countryCode) {
    const flag = countryFlagEmoji(countryCode);
    if (flag) return flag;
  }

  const leading = extractLeadingCountryFlag(name);
  if (leading) return leading;

  const flagInName = extractCountryFlag(name);
  if (flagInName) return flagInName;

  const codeFromName = detectCountryCodeFromText(name);
  if (codeFromName) {
    const flag = countryFlagEmoji(codeFromName);
    if (flag) return flag;
  }

  if (hostOrIp) {
    const cleanHost = String(hostOrIp).replace(/^\[|\]$/g, "").trim();
    const cachedCc = getCachedCountryCode(cleanHost);
    if (cachedCc) {
      const flag = countryFlagEmoji(cachedCc);
      if (flag) return flag;
    }

    const hostCode = detectCountryCodeFromHost(cleanHost);
    if (hostCode) {
      const flag = countryFlagEmoji(hostCode);
      if (flag) return flag;
    }
  }

  return "";
}

/** Имя для импорта из ссылки: «🇺🇸 <Бренд>» с флагом из исходного remark или хоста/IP; без флага — 🇪🇺 <Бренд>. Сохраняет пометку +AI. */
export function brandedVpnNameFromOriginal(
  originalName: string,
  hostOrIp?: string,
  countryCode?: string | null,
  brandName?: string,
): string {
  const raw = String(originalName ?? "").trim();
  const clean = raw.replace(/^[\[(]?[\s?？]+[\])]?\s*/, "").trim();
  const flag =
    resolveCountryFlag(raw, hostOrIp, countryCode) ||
    resolveCountryFlag(clean, hostOrIp, countryCode) ||
    "🇪🇺";
  const hasAi = /\+AI\b/i.test(raw);
  const brand = String(brandName ?? "").trim() || publicBrandName("VPN");
  return `${flag} ${brand}${hasAi ? " +AI" : ""}`;
}
