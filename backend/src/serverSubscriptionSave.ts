import { getServer, updateServer, type ServerRow } from "./db.js";
import {
  normalizeSubscriptionSettings,
  subscriptionTransportLegacyHints,
  syncSubscriptionVlessFields,
  validateSubscriptionSettings,
  type ServerSubscriptionSettings,
} from "./serverSubscriptionSettings.js";
import { VPNPANEL_XRAY_CONFIG_PATH, type ApplySubscriptionResult } from "./ssh.js";
import { managedClientsForServer } from "./userSync.js";

export type ServerApplyOutcome = {
  ok: boolean;
  detail: string;
  applied_port?: number;
  pushed?: string[];
  firewall?: { opened: boolean; detail: string; manual_command?: string | null; cloud_security_group_hint?: string | null };
};

export type ApplyToNode = (
  server: ServerRow,
  opts: { configPath: string; settings: ServerSubscriptionSettings; clientEntries: ReturnType<typeof managedClientsForServer> },
) => Promise<ApplySubscriptionResult>;

export type SaveSubscriptionResult =
  | { ok: false; errors: ReturnType<typeof validateSubscriptionSettings> }
  | { ok: true; server_apply: ServerApplyOutcome };

/** Сохранить настройки подписки сервера и, если VLESS развёрнут, записать их в Xray на узле. */
export async function saveServerSubscriptionSettings(
  id: number,
  rawSettings: unknown,
  applyToNode: ApplyToNode,
): Promise<SaveSubscriptionResult> {
  const row = getServer(id);
  if (!row) throw new Error("not_found");
  const synced = syncSubscriptionVlessFields(normalizeSubscriptionSettings(rawSettings, row));
  const errors = validateSubscriptionSettings(synced);
  if (errors.length > 0) return { ok: false, errors };
  updateServer(id, {
    subscription_settings: synced,
    subscription_settings_custom: 1,
    sub_port: synced.vless_port,
    sub_network: synced.network,
    sub_security: synced.security,
    sub_sni: synced.reality.server_name,
    sub_fp: synced.reality.fingerprint,
    sub_reality_pbk: synced.reality.public_key,
    sub_reality_sid: synced.reality.short_id,
    sub_reality_spx: synced.reality.spider_x,
    sub_allow_insecure: synced.reality.allow_insecure ? 1 : 0,
    ...subscriptionTransportLegacyHints(synced),
  });

  let serverApply: ServerApplyOutcome = {
    ok: false,
    detail: "Сервер не развёрнут — настройки сохранены только в панели. Нажмите «Развернуть VLESS».",
  };
  const current = getServer(id)!;
  if (current.vless_deployed) {
    const configPath = current.xray_config_path?.trim() || VPNPANEL_XRAY_CONFIG_PATH;
    const clients = managedClientsForServer(current.vless_uuid);
    const apply = await applyToNode(current, { configPath, settings: synced, clientEntries: clients });
    serverApply = {
      ok: apply.ok,
      detail: apply.detail,
      applied_port: apply.appliedPort,
      pushed: apply.pushed,
      firewall: apply.firewall
        ? {
            opened: apply.firewall.opened,
            detail: apply.firewall.detail,
            manual_command: apply.firewall.manual_command,
            cloud_security_group_hint: apply.firewall.cloud_security_group_hint,
          }
        : undefined,
    };
    if (apply.ok) {
      const appliedPort = apply.appliedPort ?? synced.vless_port;
      const appliedSettings = syncSubscriptionVlessFields({
        ...synced,
        vless_port: appliedPort,
        reality: {
          ...synced.reality,
          public_key: apply.publicKey || synced.reality.public_key,
          private_key: apply.privateKey || synced.reality.private_key,
        },
      });
      updateServer(id, {
        vless_port: appliedPort,
        sub_port: appliedPort,
        sub_reality_pbk: appliedSettings.reality.public_key,
        subscription_settings: appliedSettings,
        xray_config_path: configPath,
      });
    }
  }
  return { ok: true, server_apply: serverApply };
}
