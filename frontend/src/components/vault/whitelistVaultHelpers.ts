import type { UserDto } from "../../api";

export function userHasActiveMainSub(u: UserDto): boolean {
  if (!u.enable) return false;
  if (u.expiry_time > 0 && u.expiry_time <= Date.now()) return false;
  return true;
}
