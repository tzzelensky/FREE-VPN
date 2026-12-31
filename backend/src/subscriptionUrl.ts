/** Публичная ссылка подписки; при лимите устройств — с параметром did (UUID устройства). */
import { isDeviceLimitActiveForUser } from "./deviceLimitEffective.js";
import { resolvePublicBaseUrl } from "./publicUrl.js";

export function publicSubUrl(subToken: string, deviceId?: string): string {
  const base = resolvePublicBaseUrl();
  const token = encodeURIComponent(String(subToken ?? "").trim());
  const path = `${base}/goods/${token}`;
  const did = String(deviceId ?? "").trim();
  if (!did) return path;
  return `${path}?did=${encodeURIComponent(did)}`;
}

export function primaryDeviceId(
  user: {
    device_limit_enabled?: number;
    device_slots?: Array<{ id?: string }>;
  },
  deviceLimitActiveOverride?: boolean,
): string | undefined {
  const active =
    deviceLimitActiveOverride !== undefined
      ? deviceLimitActiveOverride
      : isDeviceLimitActiveForUser(user);
  if (!active) return undefined;
  const id = String(user.device_slots?.[0]?.id ?? "").trim();
  return id || undefined;
}

export function primarySubscriptionUrl(
  user: {
    sub_token: string;
    device_limit_enabled?: number;
    device_slots?: Array<{ id?: string }>;
  },
  deviceLimitActiveOverride?: boolean,
): string {
  return publicSubUrl(user.sub_token, primaryDeviceId(user, deviceLimitActiveOverride));
}
