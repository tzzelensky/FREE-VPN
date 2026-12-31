/**
 * Каскадные серверы (РУ-мосты): список сохранённых мостов и выбор активного.
 *
 * Все потребители каскада (синхронизация Xray на мосту, подписки, Telegram-прокси, статистика)
 * читают один активный конфиг settings.cascade. Профили хранят только параметры моста
 * (CASCADE_BRIDGE_FIELDS); при активации профиля они копируются в settings.cascade,
 * а параметры прежнего активного моста сохраняются обратно в его профиль. Общие настройки
 * каскада (пул ключей, подписи, входы +AI/Auto) от смены моста не зависят.
 */
import { encryptSecret } from "../crypto.js";
import { getServer } from "../db.js";
import { sshExecOn } from "../ssh.js";
import {
  DEFAULT_CASCADE_CONFIG,
  type CascadeServerProfile,
  type ConfigVaultCascadeConfig,
  type ConfigVaultSettings,
} from "../configVaultTypes.js";
import { readVault, mutateVault } from "./configVaultStore.js";
import {
  normalizeCascadeConfig,
  normalizeCascadeServerProfile,
  normalizeSettings,
  pickCascadeBridgeFields,
} from "./configVaultNormalizers.js";
import { CASCADE_SYSTEMD_SERVICE, resolveCascadeBridgeTarget } from "./cascadeCommon.js";

export type CascadeServerInput = {
  name?: string;
  note?: string;
  server_id?: number | null;
  host?: string;
  ssh_port?: number;
  ssh_user?: string;
  /** Открытый пароль — шифруется; пустая строка/undefined — оставить прежний. */
  ssh_password?: string;
  clear_ssh_password?: boolean;
  ssh_host_key_sha256?: string;
  auto_port?: number;
  main_port?: number;
  ai_port?: number;
  api_port?: number;
  sni?: string;
  fingerprint?: string;
  memory_limit_mb?: number;
};

export class CascadeServerError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function settingsNow(): ConfigVaultSettings {
  return readVault().settings;
}

function hasBridge(c: Pick<ConfigVaultCascadeConfig, "server_id" | "host">): boolean {
  return (c.server_id != null && c.server_id > 0) || Boolean(String(c.host ?? "").trim());
}

/** Полный cascade-конфиг для профиля: общие настройки — из текущего, параметры моста — из профиля. */
export function cascadeConfigForProfile(
  profile: CascadeServerProfile,
  base: ConfigVaultCascadeConfig = settingsNow().cascade,
): ConfigVaultCascadeConfig {
  return normalizeCascadeConfig({ ...base, ...pickCascadeBridgeFields(profile as unknown as ConfigVaultCascadeConfig) });
}

/** Профиль активного моста с живыми параметрами из settings.cascade (там свежие статусы синхронизации). */
function withLiveBridge(profile: CascadeServerProfile, settings: ConfigVaultSettings): CascadeServerProfile {
  if (settings.cascade_active_server_id !== profile.id) return profile;
  return { ...profile, ...pickCascadeBridgeFields(settings.cascade) };
}

/**
 * Если профилей ещё нет, а мост в каскаде уже настроен (старый «захардкоженный» режим),
 * создаём из него первый профиль и делаем его активным.
 */
export function ensureCascadeServersMigrated(): void {
  const s = settingsNow();
  if (s.cascade_servers.length > 0 || !hasBridge(s.cascade)) return;
  mutateVault((v) => {
    const cur = v.settings;
    if (cur.cascade_servers.length > 0 || !hasBridge(cur.cascade)) return;
    const now = new Date().toISOString();
    const srvName = cur.cascade.server_id ? getServer(cur.cascade.server_id)?.name : null;
    const profile = normalizeCascadeServerProfile({
      ...pickCascadeBridgeFields(cur.cascade),
      id: 1,
      name: srvName || cur.cascade.host || "РУ-мост",
      note: "Перенесён из настроек каскада",
      created_at: now,
      updated_at: now,
    });
    if (!profile) return;
    v.settings = normalizeSettings({ ...cur, cascade_servers: [profile], cascade_active_server_id: 1 });
  });
}

export function listCascadeServers(): { servers: CascadeServerProfile[]; active_id: number | null } {
  ensureCascadeServersMigrated();
  const s = settingsNow();
  return {
    servers: s.cascade_servers.map((p) => withLiveBridge(p, s)),
    active_id: s.cascade_active_server_id,
  };
}

export function getCascadeServer(id: number): CascadeServerProfile | undefined {
  return listCascadeServers().servers.find((p) => p.id === id);
}

/** Публичное представление профиля: без секретов, с именем сервера панели и итоговым хостом. */
export function cascadeServerForApi(profile: CascadeServerProfile, activeId: number | null) {
  const { ssh_password_enc, reality_private_key, last_synced_trial_keys, ...rest } = profile;
  const panelServer = profile.server_id ? getServer(profile.server_id) : undefined;
  return {
    ...rest,
    is_active: activeId === profile.id,
    source: profile.server_id ? ("server" as const) : ("manual" as const),
    panel_server_name: panelServer ? panelServer.name || panelServer.host : null,
    panel_server_missing: Boolean(profile.server_id && !panelServer),
    resolved_host: panelServer?.host?.trim() || profile.host || null,
    ssh_password_configured: Boolean(ssh_password_enc),
    reality_private_key_configured: Boolean(reality_private_key),
    trial_ports_count: last_synced_trial_keys?.length ?? 0,
  };
}

function clampPortInput(v: unknown, field: string): number {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1 || n > 65535) throw new CascadeServerError(`${field}: порт должен быть от 1 до 65535`);
  return n;
}

/** Применяет ввод формы к параметрам моста (с проверками). */
function applyInput(target: Record<string, unknown>, input: CascadeServerInput): void {
  if (input.server_id !== undefined) {
    const sid = input.server_id == null ? null : Math.floor(Number(input.server_id));
    if (sid != null) {
      if (!Number.isFinite(sid) || sid <= 0 || !getServer(sid)) throw new CascadeServerError("Сервер панели не найден");
    }
    target.server_id = sid;
  }
  if (input.host !== undefined) target.host = String(input.host).trim();
  if (input.ssh_port !== undefined) target.ssh_port = clampPortInput(input.ssh_port, "SSH");
  if (input.ssh_user !== undefined) target.ssh_user = String(input.ssh_user).trim() || "root";
  if (input.ssh_host_key_sha256 !== undefined) target.ssh_host_key_sha256 = String(input.ssh_host_key_sha256).trim();
  if (input.auto_port !== undefined) target.auto_port = clampPortInput(input.auto_port, "KK-Auto");
  if (input.main_port !== undefined) target.main_port = clampPortInput(input.main_port, "Основной вход");
  if (input.ai_port !== undefined) target.ai_port = clampPortInput(input.ai_port, "+AI");
  if (input.api_port !== undefined) target.api_port = clampPortInput(input.api_port, "API");
  if (input.sni !== undefined) target.sni = String(input.sni).trim();
  if (input.fingerprint !== undefined) target.fingerprint = String(input.fingerprint).trim();
  if (input.memory_limit_mb !== undefined) target.memory_limit_mb = Math.floor(Number(input.memory_limit_mb));
  if (input.clear_ssh_password) target.ssh_password_enc = "";
  else if (typeof input.ssh_password === "string" && input.ssh_password.trim() !== "") {
    target.ssh_password_enc = encryptSecret(input.ssh_password);
  }
  if (input.name !== undefined) target.name = String(input.name).trim();
  if (input.note !== undefined) target.note = String(input.note).trim();
}

function validateProfile(p: CascadeServerProfile): void {
  if (!p.name.trim()) throw new CascadeServerError("Укажите название");
  if (!hasBridge(p)) throw new CascadeServerError("Выберите сервер панели или укажите IP/хост моста");
  const ports = [p.main_port, p.ai_port, p.api_port, p.auto_port ?? 8442];
  if (new Set(ports).size !== ports.length) {
    throw new CascadeServerError("Порты KK-Auto, основного входа, +AI и API должны различаться");
  }
}

export function createCascadeServer(input: CascadeServerInput): CascadeServerProfile {
  ensureCascadeServersMigrated();
  let created!: CascadeServerProfile;
  mutateVault((v) => {
    const cur = v.settings;
    const id = cur.cascade_servers.reduce((m, p) => Math.max(m, p.id), 0) + 1;
    const now = new Date().toISOString();
    const raw: Record<string, unknown> = {
      ...pickCascadeBridgeFields({ ...DEFAULT_CASCADE_CONFIG, key_ids: [] }),
      // Reality-ключи и статусы у нового моста свои: появятся при первой синхронизации
      reality_private_key: "",
      reality_public_key: "",
      reality_short_id: "",
      id,
      created_at: now,
      updated_at: now,
    };
    applyInput(raw, input);
    const profile = normalizeCascadeServerProfile(raw);
    if (!profile) throw new CascadeServerError("Не удалось сохранить каскадный сервер");
    validateProfile(profile);
    created = profile;
    const servers = [...cur.cascade_servers, profile];
    // Первый мост при пустом каскаде сразу становится активным
    const becomeActive = cur.cascade_active_server_id == null && !hasBridge(cur.cascade);
    v.settings = normalizeSettings({
      ...cur,
      cascade_servers: servers,
      ...(becomeActive
        ? {
            cascade_active_server_id: id,
            cascade: normalizeCascadeConfig({ ...cur.cascade, ...pickCascadeBridgeFields(profile as unknown as ConfigVaultCascadeConfig) }),
          }
        : {}),
    });
  });
  return created;
}

/** Изменение профиля. Для активного моста те же параметры сразу применяются к settings.cascade. */
export function updateCascadeServer(
  id: number,
  input: CascadeServerInput,
): { profile: CascadeServerProfile; needs_sync: boolean } {
  ensureCascadeServersMigrated();
  let out!: { profile: CascadeServerProfile; needs_sync: boolean };
  mutateVault((v) => {
    const cur = v.settings;
    const idx = cur.cascade_servers.findIndex((p) => p.id === id);
    if (idx < 0) throw new CascadeServerError("Каскадный сервер не найден", 404);
    const isActive = cur.cascade_active_server_id === id;
    const before = isActive ? withLiveBridge(cur.cascade_servers[idx]!, cur) : cur.cascade_servers[idx]!;
    const raw: Record<string, unknown> = { ...before, updated_at: new Date().toISOString() };
    applyInput(raw, input);
    const profile = normalizeCascadeServerProfile(raw);
    if (!profile) throw new CascadeServerError("Не удалось сохранить каскадный сервер");
    validateProfile(profile);
    // Синхронизация нужна, если у активного моста поменялось то, что разворачивается на нём
    const deployFields: Array<keyof CascadeServerProfile> = [
      "server_id", "host", "ssh_port", "ssh_user", "ssh_password_enc", "auto_port", "main_port", "ai_port", "api_port",
      "sni", "fingerprint", "memory_limit_mb",
    ];
    const changed = deployFields.some((f) => JSON.stringify(before[f]) !== JSON.stringify(profile[f]));
    const servers = [...cur.cascade_servers];
    servers[idx] = profile;
    v.settings = normalizeSettings({
      ...cur,
      cascade_servers: servers,
      ...(isActive
        ? { cascade: normalizeCascadeConfig({ ...cur.cascade, ...pickCascadeBridgeFields(profile as unknown as ConfigVaultCascadeConfig) }) }
        : {}),
    });
    out = { profile, needs_sync: isActive && changed };
  });
  return out;
}

export function deleteCascadeServer(id: number): void {
  ensureCascadeServersMigrated();
  mutateVault((v) => {
    const cur = v.settings;
    if (!cur.cascade_servers.some((p) => p.id === id)) throw new CascadeServerError("Каскадный сервер не найден", 404);
    if (cur.cascade_active_server_id === id) {
      throw new CascadeServerError("Нельзя удалить активный мост — сначала сделайте активным другой");
    }
    v.settings = normalizeSettings({ ...cur, cascade_servers: cur.cascade_servers.filter((p) => p.id !== id) });
  });
}

/**
 * Делает мост активным: параметры прежнего активного моста сохраняются в его профиль,
 * параметры выбранного копируются в settings.cascade. Синхронизацию запускает вызывающий код.
 */
export function activateCascadeServer(id: number): { previous_id: number | null; profile: CascadeServerProfile } {
  ensureCascadeServersMigrated();
  let out!: { previous_id: number | null; profile: CascadeServerProfile };
  mutateVault((v) => {
    const cur = v.settings;
    const target = cur.cascade_servers.find((p) => p.id === id);
    if (!target) throw new CascadeServerError("Каскадный сервер не найден", 404);
    const prevId = cur.cascade_active_server_id;
    if (prevId === id) {
      out = { previous_id: prevId, profile: withLiveBridge(target, cur) };
      return;
    }
    const now = new Date().toISOString();
    const servers = cur.cascade_servers.map((p) =>
      p.id === prevId ? { ...p, ...pickCascadeBridgeFields(cur.cascade), updated_at: now } : p,
    );
    const bridge = pickCascadeBridgeFields(target as unknown as ConfigVaultCascadeConfig);
    // У моста без своих Reality-ключей оставляем текущие: синхронизация развернёт их на новом мосту
    const hasOwnKeys = Boolean(target.reality_private_key && target.reality_public_key);
    const nextCascade = normalizeCascadeConfig({
      ...cur.cascade,
      ...bridge,
      ...(hasOwnKeys
        ? {}
        : {
            reality_private_key: cur.cascade.reality_private_key,
            reality_public_key: cur.cascade.reality_public_key,
            reality_short_id: cur.cascade.reality_short_id,
          }),
    });
    v.settings = normalizeSettings({
      ...cur,
      cascade_servers: servers,
      cascade_active_server_id: id,
      cascade: nextCascade,
    });
    out = { previous_id: prevId, profile: { ...target, ...pickCascadeBridgeFields(nextCascade) } };
  });
  return out;
}

function saveCheckResult(id: number, patch: Partial<CascadeServerProfile>): void {
  mutateVault((v) => {
    const cur = v.settings;
    const servers = cur.cascade_servers.map((p) => (p.id === id ? { ...p, ...patch } : p));
    v.settings = normalizeSettings({ ...cur, cascade_servers: servers });
  });
}

/** Разбор вывода команды проверки моста (одна строка на поле). */
export function parseCascadeCheckOutput(stdout: string): NonNullable<CascadeServerProfile["last_check_info"]> {
  const get = (k: string) => {
    const line = stdout.split("\n").find((l) => l.startsWith(`${k}=`));
    return line ? line.slice(k.length + 1).trim() : "";
  };
  const num = (v: string) => (v && Number.isFinite(Number(v)) ? Math.floor(Number(v)) : null);
  return {
    hostname: get("host"),
    uptime: get("uptime").replace(/^up\s+/, ""),
    xray_active: get("xray") === "active",
    mem_total_mb: num(get("mem_total")),
    mem_available_mb: num(get("mem_avail")),
  };
}

/** Проверка SSH-доступа к мосту: hostname, uptime, состояние Xray каскада, память. */
export async function checkCascadeServer(id: number): Promise<CascadeServerProfile> {
  const profile = getCascadeServer(id);
  if (!profile) throw new CascadeServerError("Каскадный сервер не найден", 404);
  const target = resolveCascadeBridgeTarget(cascadeConfigForProfile(profile));
  const now = new Date().toISOString();
  if (!target) {
    saveCheckResult(id, {
      last_check_at: now,
      last_check_ok: false,
      last_check_error: profile.server_id ? "Сервер панели не найден" : "Не указан хост моста",
      last_check_latency_ms: null,
    });
    return getCascadeServer(id)!;
  }
  const started = Date.now();
  try {
    // Импорт здесь: configVaultCascade тянет за собой подписки и пользователей
    const { withCascadeSshRetry } = await import("../configVaultCascade.js");
    const cmd = [
      'echo "host=$(hostname)"',
      'echo "uptime=$(uptime -p 2>/dev/null)"',
      `echo "xray=$(systemctl is-active ${CASCADE_SYSTEMD_SERVICE} 2>/dev/null)"`,
      "free -m | awk '/^Mem:/{print \"mem_total=\"$2; print \"mem_avail=\"$7}'",
    ].join("; ");
    const res = await withCascadeSshRetry(target.sshConfig, (conn) => sshExecOn(conn, cmd), () => {});
    saveCheckResult(id, {
      last_check_at: now,
      last_check_ok: true,
      last_check_error: null,
      last_check_latency_ms: Date.now() - started,
      last_check_info: parseCascadeCheckOutput(res.stdout),
    });
  } catch (e) {
    saveCheckResult(id, {
      last_check_at: now,
      last_check_ok: false,
      last_check_error: (e instanceof Error ? e.message : String(e)).slice(0, 500),
      last_check_latency_ms: null,
    });
  }
  return getCascadeServer(id)!;
}

