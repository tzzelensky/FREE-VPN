/** Ключи порядка отображения VPN: vless:1 | hy2:1 | cascade:auto | cascade:main | cascade:ai | auto_speed:auto | vault:5 | whitelist:3 | extra:<uuid> */

export type VpnDisplayKind = "vless" | "hy2" | "cascade" | "auto_speed" | "vault" | "whitelist" | "extra";

export type VpnDisplayEntryRef = {
  kind: VpnDisplayKind;
  /** Числовой id сервера/vault/wl, "auto"/"main"/"ai" для cascade/auto_speed или uuid доп. ключа. */
  id: number | string;
  key: string;
};

export const AUTO_SPEED_ENTRY_KEY = "auto_speed:auto";

const KIND_RE = /^(vless|hy2|vault|whitelist):(\d+)$/;
const CASCADE_RE = /^cascade:(auto|main|ai|srv-\d+|key-\d+)$/;
const AUTO_SPEED_RE = /^auto_speed:(auto)$/;
const EXTRA_RE = /^extra:([^\s:]+)$/;

export function makeVpnEntryKey(kind: VpnDisplayKind, id: number | string): string {
  if (kind === "extra") return `extra:${String(id).trim()}`;
  if (kind === "cascade") return `cascade:${String(id).trim()}`;
  if (kind === "auto_speed") return `auto_speed:${String(id).trim()}`;
  return `${kind}:${Math.floor(Number(id))}`;
}

export function parseVpnEntryKey(raw: unknown): VpnDisplayEntryRef | null {
  const s = String(raw ?? "").trim();
  const hm = AUTO_SPEED_RE.exec(s);
  if (hm) {
    const id = hm[1]!;
    return { kind: "auto_speed", id, key: makeVpnEntryKey("auto_speed", id) };
  }
  const cm = CASCADE_RE.exec(s);
  if (cm) {
    const id = cm[1]!;
    return { kind: "cascade", id, key: makeVpnEntryKey("cascade", id) };
  }
  const em = EXTRA_RE.exec(s);
  if (em) {
    const id = em[1]!;
    if (!id) return null;
    return { kind: "extra", id, key: makeVpnEntryKey("extra", id) };
  }
  const m = KIND_RE.exec(s);
  if (!m) return null;
  const id = Math.floor(Number(m[2]));
  if (!Number.isFinite(id) || id <= 0) return null;
  const kind = m[1] as Exclude<VpnDisplayKind, "extra" | "cascade" | "auto_speed">;
  return { kind, id, key: makeVpnEntryKey(kind, id) };
}

export function normalizeVpnEntryOrder(order: unknown, availableKeys: string[]): string[] {
  const valid = new Set(availableKeys);
  const seen = new Set<string>();
  const out: string[] = [];
  if (Array.isArray(order)) {
    for (const item of order) {
      const parsed = parseVpnEntryKey(item);
      if (!parsed || !valid.has(parsed.key) || seen.has(parsed.key)) continue;
      seen.add(parsed.key);
      out.push(parsed.key);
    }
  }
  for (const key of availableKeys) {
    if (seen.has(key)) continue;
    out.push(key);
  }
  return out;
}

/** Из legacy serverOrder → entry keys (только vless; hy2/vault/wl/extra допишет normalize по available). */
export function entryOrderFromServerOrder(serverOrder: unknown): string[] {
  if (!Array.isArray(serverOrder)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of serverOrder) {
    const id = Math.floor(Number(x));
    if (!Number.isFinite(id) || id <= 0) continue;
    const key = makeVpnEntryKey("vless", id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export function vlessIdsFromEntryOrder(entryOrder: string[]): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const raw of entryOrder) {
    const p = parseVpnEntryKey(raw);
    if (!p || p.kind !== "vless") continue;
    const id = Math.floor(Number(p.id));
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
