import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MinimalCircularLoader from "../components/MinimalCircularLoader";
import PageLoadingState from "../components/PageLoadingState";

describe("Page Loader & Preboot Minimal Circular Loader", () => {
  const indexHtmlPath = path.resolve(__dirname, "../../index.html");
  const appTsxPath = path.resolve(__dirname, "../App.tsx");
  const adminAppTsxPath = path.resolve(__dirname, "../AdminApp.tsx");
  const dashboardLayoutPath = path.resolve(__dirname, "../components/DashboardLayout.tsx");

  it("ensures index.html renders a minimalist circular loader with percent and no text/buttons/card", () => {
    const html = fs.readFileSync(indexHtmlPath, "utf-8");

    // Must have inline styling for dark and light theme background
    expect(html).toContain("--app-boot-bg");
    expect(html).toContain('html[data-theme="light"]');

    // Minimalist preboot circular ring + percent inside #root
    expect(html).toContain('<div id="root">');
    expect(html).toContain("boot-loader-container");
    expect(html).toContain("boot-spinner");
    expect(html).toContain("boot-percent");
    expect(html).toContain("1%");
    expect(html).toContain("@keyframes boot-spin");

    // Must NOT contain text copy, emoji, cards, or buttons
    expect(html).not.toContain("Загрузка панели");
    expect(html).not.toContain("Подготовка компонентов");
    expect(html).not.toContain("⚡");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("boot-loader-card");
  });

  it("ensures App.tsx and AdminApp.tsx use MinimalCircularLoader without text or buttons", () => {
    const appTsx = fs.readFileSync(appTsxPath, "utf-8");
    const adminAppTsx = fs.readFileSync(adminAppTsxPath, "utf-8");
    const dashboardLayout = fs.readFileSync(dashboardLayoutPath, "utf-8");

    expect(appTsx).toContain("RouteLoadingBar");
    expect(appTsx).toContain("AdminBootFallback");
    expect(appTsx).toContain("<MinimalCircularLoader");
    expect(appTsx).not.toContain("Загрузка задерживается");
    expect(appTsx).not.toContain("На вход");
    expect(appTsx).not.toContain("⚡");

    expect(adminAppTsx).toContain("function PageFallback");
    expect(adminAppTsx).toContain("<MinimalCircularLoader");
    expect(adminAppTsx).not.toContain("Загрузка задерживается");
    expect(adminAppTsx).not.toContain("На вход");
    expect(adminAppTsx).not.toContain("⚡");

    expect(dashboardLayout).toContain("function AdminContentFallback");
    expect(dashboardLayout).toContain("<MinimalCircularLoader");
    expect(dashboardLayout).not.toContain("Загрузка раздела");
  });

  it("renders MinimalCircularLoader and PageLoadingState with only circular SVG and numeric percent", () => {
    const fullHtml = renderToStaticMarkup(createElement(MinimalCircularLoader, { fullScreen: true }));
    expect(fullHtml).toContain('role="progressbar"');
    expect(fullHtml).toContain("<svg");
    expect(fullHtml).toContain("<circle");
    expect(fullHtml).toMatch(/>\d+%</);
    expect(fullHtml).not.toContain("<button");
    // Strip tags: visible text must contain ONLY digits and '%'
    const visibleText = fullHtml.replace(/<[^>]+>/g, "").trim();
    expect(visibleText).toMatch(/^\d+%$/);

    const inlineHtml = renderToStaticMarkup(createElement(PageLoadingState));
    expect(inlineHtml).toContain('role="progressbar"');
    expect(inlineHtml).toContain("<svg");
    const inlineVisibleText = inlineHtml.replace(/<[^>]+>/g, "").trim();
    expect(inlineVisibleText).toMatch(/^\d+%$/);
  });

  it("ensures vault-action-btn--primary has visible hover styles in styles/vault.css", () => {
    const stylesPath = path.resolve(__dirname, "../styles/vault.css");
    const styles = fs.readFileSync(stylesPath, "utf-8");

    // Primary button on hover must explicitly define background so it never inherits blank white background
    expect(styles).toMatch(/\.vault-action-btn--primary:not\(:disabled\):hover\s*\{[^}]*background:/);
    expect(styles).toMatch(/html\[data-theme="light"\]\s+\.vault-action-btn--primary:not\(:disabled\):hover\s*\{[^}]*background:/);
  });
});
