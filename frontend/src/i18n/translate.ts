import type { AppLanguage } from "./types";

export type TranslationParams = Record<string, string | number>;
export type TranslationDict = Record<string, string>;

export function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      return String(params[key]);
    }
    return match;
  });
}

export function translateWithDicts(
  lang: AppLanguage,
  ruText: string,
  enDict: TranslationDict,
  deDict: TranslationDict,
  params?: TranslationParams,
): string {
  let template = ruText;
  if (lang === "en") {
    template = enDict[ruText] ?? ruText;
  } else if (lang === "de") {
    template = deDict[ruText] ?? ruText;
  }
  return interpolate(template, params);
}

export function pluralForm(
  lang: AppLanguage,
  n: number,
  forms: {
    ru: [one: string, few: string, many: string];
    en: [one: string, other: string];
    de: [one: string, other: string];
  },
): string {
  const abs = Math.abs(Math.trunc(n));
  if (lang === "ru") {
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (mod10 === 1 && mod100 !== 11) return forms.ru[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms.ru[1];
    return forms.ru[2];
  }
  if (lang === "en") {
    return abs === 1 ? forms.en[0] : forms.en[1];
  }
  return abs === 1 ? forms.de[0] : forms.de[1];
}
