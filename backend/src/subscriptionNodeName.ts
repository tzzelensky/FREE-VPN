import {
  countryFlagEmoji,
  extractCountryFlag,
  extractLeadingCountryFlag,
  resolveCountryFlag,
} from "./countryFlagUtils.js";
import { isServiceLabel, publicBrandName } from "./publicBrand.js";

/** Название узла в подписке: «База · ИмяПользователя» (без скобок). Гарантирует флаг страны для DEMO-VPN и узлов с «??». */
export function formatSubscriptionNodeName(
  baseName: string,
  userName?: string | null,
  countryCode?: string | null,
): string {
  let baseRaw = String(baseName ?? "").trim().slice(0, 120);
  const hadQuestionPrefix = /^[\[(]?[\s?？]+[\])]?/.test(baseRaw);
  baseRaw = baseRaw.replace(/^[\[(]?[\s?？]+[\])]?\s*/, "").trim();
  const u = String(userName ?? "").trim();

  const parenSuffix = u ? ` (${u})` : "";
  const dotSuffix = u ? ` · ${u}` : "";

  let base = baseRaw;
  if (u && base.endsWith(parenSuffix)) {
    base = base.slice(0, -parenSuffix.length).trimEnd();
  }
  if (u && base.endsWith(dotSuffix)) {
    base = base.slice(0, -dotSuffix.length).trimEnd();
  }

  const existingFlag = extractLeadingCountryFlag(base) || extractCountryFlag(base);
  const isBrandedVpn = isServiceLabel(base);

  let flag = existingFlag;
  if (!flag) {
    if (countryCode) {
      flag = countryFlagEmoji(countryCode);
    }
    if (!flag) {
      flag = resolveCountryFlag(base);
    }
    if (!flag && (hadQuestionPrefix || isBrandedVpn || !base)) {
      flag = "🇪🇺";
    }
  }

  let cleanBody = base
    .replace(/^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, "")
    .replace(/^[\[(]?[\s?？]+[\])]?\s*/, "")
    .trim();
  if (!cleanBody && (hadQuestionPrefix || isBrandedVpn || !base)) {
    cleanBody = publicBrandName("VPN");
  }

  const resultBase = flag ? `${flag} ${cleanBody || base}` : (cleanBody || base);
  if (!u) return resultBase.slice(0, 120);
  return `${resultBase}${dotSuffix}`.slice(0, 120);
}
