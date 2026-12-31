import type { ServerRow } from "./db.js";
import { countryFlagEmoji } from "./countryFlagUtils.js";

export { countryFlagEmoji };

/** Имя узла в подписке: флаг + название (как в v2rayNG). */
export function serverNameForSubscription(r: Pick<ServerRow, "name" | "country_code" | "host">): string {
  const flag = countryFlagEmoji(r.country_code);
  const nm = (r.name || "").trim() || (r.host || "").trim() || "node";
  return flag ? `${flag} ${nm}` : nm;
}
