import { getPanelSettings } from "./panelSettings.js";

/** Публичное имя бренда для заголовков/пушей/WebApp (без хардкода «Сервис»). */
export function publicBrandName(fallback = "Сервис"): string {
  const brand = getPanelSettings().panel.brandName.trim();
  return brand || fallback;
}

/** Recognize a configured brand or a generic VPN label, with an optional cascade prefix. */
export function isServiceLabel(value: string): boolean {
  const name = value.trim().replace(/^KK-/i, "").toLowerCase();
  const brand = publicBrandName("VPN").toLowerCase();
  return name === brand || name.startsWith(brand + " ") || /^(?:[\w]+-)?vpn\b/i.test(name);
}
