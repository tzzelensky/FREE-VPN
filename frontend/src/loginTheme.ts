export type LoginAccent = "aurora";

const ACCENT_KEY = "vpn-admin-login-accent";

export const LOGIN_ACCENTS: Array<{ id: LoginAccent; label: string }> = [
  { id: "aurora", label: "Аврора" },
];

export function getLoginAccent(): LoginAccent {
  return "aurora";
}

export function applyLoginAccent(_accent: LoginAccent = "aurora"): void {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-login-accent", "aurora");
  }
  try {
    localStorage.removeItem(ACCENT_KEY);
  } catch {
    /* ignore */
  }
}

export function setLoginAccent(_accent: LoginAccent): void {
  applyLoginAccent("aurora");
}
