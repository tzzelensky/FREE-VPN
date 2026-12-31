import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let mockLocationState: { sessionExpired?: boolean } | null = null;

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: "/login", search: "", hash: "", state: mockLocationState, key: "test" }),
}));

vi.mock("../components/AmbientThemeDock", () => ({
  default: ({ hidden }: { hidden?: boolean }) => (
    <div data-testid="ambient-theme-dock" data-hidden={hidden ? "true" : "false"} />
  ),
}));

import LoginPage, {
  canSubmitLoginForm,
  LOGIN_2FA_CODE_LENGTH,
  LOGIN_ENTER_MS,
  LOGIN_ERROR_TOAST_MS,
  LOGIN_HOME_CHUNK_TIMEOUT_MS,
  LOGIN_LOADER_MIN_MS,
  LOGIN_ORBIT_MIN_MS,
  LOGIN_RETURN_MS,
  LOGIN_VORTEX_MS,
} from "./LoginPage";

describe("LoginPage Variant 4 (Neumorphism) & Vortex -> Loader transition", () => {
  it("renders cardless neumorphic login form without labels, hides arrow until both fields filled, and omits status bar", () => {
    mockLocationState = null;
    const html = renderToStaticMarkup(<LoginPage onSuccess={() => {}} />);

    expect(html).toContain("login-neu-stage");
    expect(html).toContain("login-neu-form");
    expect(html).toContain("login-neu-fields");
    expect(html).not.toContain("login-orbit");
    // Надписи «Логин» и «Пароль» над инпутами убраны, placeholder внутри инпутов сохранён
    expect(html).not.toContain("login-neu-label");
    expect(html).toContain('placeholder="Введите ваш логин"');
    expect(html).toContain('placeholder="••••••••"');
    expect(html).toContain('aria-label="Логин"');
    expect(html).toContain('aria-label="Пароль"');

    // Кнопка входа сокращена до стрелочки, скрытой пока не заполнены оба поля
    expect(html).toContain('aria-label="Войти"');
    expect(html).toContain("login-neu-submit__arrow");
    expect(html).toContain("login-neu-submit is-hidden");
    expect(html).not.toContain("login-neu-submit__dot");
    expect(html).not.toContain("login-neu-submit__text");

    expect(canSubmitLoginForm("", "")).toBe(false);
    expect(canSubmitLoginForm("vpnpanel", "")).toBe(false);
    expect(canSubmitLoginForm("", "secret")).toBe(false);
    expect(canSubmitLoginForm("   ", "secret")).toBe(false);
    expect(canSubmitLoginForm("vpnpanel", "secret")).toBe(true);

    // Убраны внешняя карточка-окно, заголовок «Вход / Авторизация», горизонтальный лоадер и надпись «Входим в панель…»
    expect(html).not.toContain("login-card");
    expect(html).not.toContain("Авторизация");
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("login-vortex-status");
    expect(html).not.toContain("Входим в панель");
  });

  it("renders session expired notice when redirected with sessionExpired state", () => {
    mockLocationState = { sessionExpired: true };
    const html = renderToStaticMarkup(<LoginPage onSuccess={() => {}} />);
    expect(html).toContain("Сессия завершена из‑за бездействия. Войдите снова.");
    mockLocationState = null;
  });

  it("exports positive non-zero transition timing constants", () => {
    expect(LOGIN_ORBIT_MIN_MS).toBeGreaterThanOrEqual(300);
    expect(LOGIN_RETURN_MS).toBeGreaterThanOrEqual(200);
    expect(LOGIN_VORTEX_MS).toBeGreaterThanOrEqual(500);
    expect(LOGIN_LOADER_MIN_MS).toBeGreaterThanOrEqual(500);
    expect(LOGIN_ENTER_MS).toBeGreaterThanOrEqual(200);
    expect(LOGIN_HOME_CHUNK_TIMEOUT_MS).toBeGreaterThanOrEqual(2000);
    expect(LOGIN_ERROR_TOAST_MS).toBe(5000);
    expect(LOGIN_2FA_CODE_LENGTH).toBe(6);
  });

  it("defines dark & light neumorphic tokens and vortex/loader keyframes in CSS", () => {
    const tokensCss = fs.readFileSync(path.resolve(__dirname, "../styles/tokens.css"), "utf8");
    const layoutCss = fs.readFileSync(path.resolve(__dirname, "../styles/layout.css"), "utf8");

    expect(tokensCss).toContain('html[data-app="login"]');
    expect(tokensCss).toContain('html[data-app="login"][data-theme="light"]');
    expect(tokensCss).toContain("--neu-surface:");
    expect(tokensCss).toContain("--neu-shadow-dark:");
    expect(tokensCss).toContain("--neu-shadow-light:");
    expect(tokensCss).toContain("html.theme-corner-transitioning::view-transition-new(root)");
    expect(tokensCss).toContain(".admin-theme-corner-reveal");
    expect(tokensCss).toContain(".admin-theme-corner-circle");
    expect(tokensCss).not.toContain('html[data-login-accent="ocean"]');
    expect(tokensCss).not.toContain('html[data-login-accent="sunset"]');
    expect(tokensCss).not.toContain('html[data-login-accent="violet"]');

    expect(layoutCss).toContain("@keyframes login-swirl-user");
    expect(layoutCss).toContain("@keyframes login-swirl-pass");
    expect(layoutCss).toContain("@keyframes login-swirl-code");
    expect(layoutCss).toContain("@keyframes login-swirl-btn");
    expect(layoutCss).toContain("@keyframes login-swirl-back");
    expect(layoutCss).toContain("@keyframes login-label-fade");
    expect(layoutCss).toContain("@keyframes login-hint-fade");
    expect(layoutCss).toContain("@keyframes login-capsule-morph");
    expect(layoutCss).toContain("@keyframes login-capsule-morph-inner");
    expect(layoutCss).toContain("@keyframes login-submit-morph");
    expect(layoutCss).toContain("@keyframes login-back-morph");
    expect(layoutCss).toContain("@keyframes login-vortex-spin");
    expect(layoutCss).toContain("@keyframes login-field-spin");
    expect(layoutCss).toContain("@keyframes login-vortex-stream-inward");
    expect(layoutCss).toContain("@keyframes login-vortex-stream-glow-inward");
    expect(layoutCss).toContain("@keyframes login-vortex-stream-glow");
    expect(layoutCss).toContain("@keyframes login-vortex-collapse");
    expect(layoutCss).toContain("@keyframes login-vortex-well-emerge");
    expect(layoutCss).toContain("@keyframes login-rings-emerge");
    expect(layoutCss).toContain("@keyframes login-aura-emerge");
    expect(layoutCss).toContain(".login-neu-submit.is-hidden");
    expect(layoutCss).toContain(".login-neu-submit.is-visible");
    expect(layoutCss).toContain(".login-neu-submit.is-visible:hover:not(:disabled) .login-neu-submit__arrow");
    expect(layoutCss).toContain("transform: translateX(4px) scale(1.06)");
    expect(layoutCss).toContain("background: transparent;\n  box-shadow: none;\n  border: 0;");
    expect(layoutCss).toContain("@keyframes login-btn-arrow-stretch");
    expect(layoutCss).toContain(".login-orbit");
    expect(layoutCss).toContain(".login-orbit__track");
    expect(layoutCss).toContain(".login-orbit__glow");
    expect(layoutCss).toContain(".login-orbit__arrow-glyph");
    expect(layoutCss).toContain(".login-neu-stage--authenticating .login-neu-submit__arrow");
    expect(layoutCss).toContain(".login-neu-stage--returning .login-neu-submit__arrow");
    expect(layoutCss).toContain(".login-neu-stage--vortex .login-neu-submit__arrow");
    expect(layoutCss).toContain("@keyframes ambient-theme-icon-enter");
    expect(layoutCss).toContain("button.login-neu-submit.login-neu-submit:disabled");
    expect(layoutCss).toContain(".login-neu-push");
    expect(layoutCss).toContain("@keyframes login-push-in");
    expect(layoutCss).not.toContain("login-vortex-status");
    expect(layoutCss).not.toContain("login-status-slide");
    expect(layoutCss).toContain("@keyframes login-ring-cw");
    expect(layoutCss).toContain("@keyframes login-ring-ccw");
    expect(layoutCss).toContain("@keyframes login-panel-reveal");
    expect(layoutCss).toContain("prefers-reduced-motion: reduce");
    expect(layoutCss).toContain("html[data-app=\"login\"] .ambient-bg__shimmer");
    expect(layoutCss).toContain("html[data-app=\"login\"] .ambient-bg__orb--3");
    expect(layoutCss).toContain('html[data-app="login"] .ambient-theme-dock__fab');
    expect(layoutCss).not.toContain("ambient-theme-dock__panel");
    expect(layoutCss).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.login-vortex-arms,\s*\.login-vortex-field\s*\{[\s\S]*?display:\s*none\s*!important/);

    // Input morph keyframes must stay GPU-composited without layout-thrashing width transitions
    const capsuleBlock = layoutCss.match(/@keyframes login-capsule-morph\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
    const capsuleInnerBlock = layoutCss.match(/@keyframes login-capsule-morph-inner\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(capsuleBlock).not.toMatch(/\bwidth\s*:/);
    expect(capsuleInnerBlock).not.toMatch(/\bwidth\s*:/);

    // Every referenced login-* or ambient-theme-* animation name must have a matching @keyframes block
    const referencedAnims = new Set(
      [...layoutCss.matchAll(/animation:\s*((?:login|ambient-theme)-[a-z0-9-]+)/g)].map((m) => m[1]),
    );
    const definedKeyframes = new Set(
      [...layoutCss.matchAll(/@keyframes\s+((?:login|ambient-theme)-[a-z0-9-]+)/g)].map((m) => m[1]),
    );
    const missingKeyframes = [...referencedAnims].filter((name) => !definedKeyframes.has(name));
    expect(missingKeyframes).toEqual([]);
  });
});
