import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_MOBILE_SCROLL_AREA_SELECTOR,
  ADMIN_MOBILE_SHELL_MEDIA,
  isAdminMobileScrollArea,
  isAdminMobileShell,
} from "./adminMobile";

function walkFiles(dir: string, exts: string[], out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, exts, out);
    else if (exts.some((ext) => full.endsWith(ext))) out.push(full);
  }
  return out;
}

describe("adminMobile", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns false in SSR when window is undefined", () => {
    vi.stubGlobal("window", undefined);
    expect(isAdminMobileShell()).toBe(false);
  });

  it("tracks viewport width via matchMedia and exits mobile mode on iPad landscape rotation", () => {
    let matches = true;
    const matchMedia = vi.fn((query: string) => ({
      matches: query === ADMIN_MOBILE_SHELL_MEDIA ? matches : false,
    }));
    const classSet = new Set(["admin-mobile-app"]);

    vi.stubGlobal("window", { matchMedia });
    vi.stubGlobal("document", {
      documentElement: {
        classList: {
          contains: (cls: string) => classSet.has(cls),
        },
      },
    });

    // iPad portrait (<= 960px)
    expect(isAdminMobileShell()).toBe(true);

    // Rotate iPad to landscape (> 960px) while admin-mobile-app is still on <html>
    matches = false;
    expect(isAdminMobileShell()).toBe(false);
    expect(matchMedia).toHaveBeenCalledWith(ADMIN_MOBILE_SHELL_MEDIA);
  });

  it("recognizes scrollable/draggable areas by selector and dynamically by horizontal overflow", () => {
    class FakeElement {
      private match: boolean;
      parentElement: FakeElement | null;
      scrollWidth: number;
      clientWidth: number;
      classList: { contains: (cls: string) => boolean };
      overflowX: string;

      constructor(opts: {
        match?: boolean;
        parent?: FakeElement | null;
        scrollWidth?: number;
        clientWidth?: number;
        isShell?: boolean;
        overflowX?: string;
      } = {}) {
        this.match = Boolean(opts.match);
        this.parentElement = opts.parent ?? null;
        this.scrollWidth = opts.scrollWidth ?? 300;
        this.clientWidth = opts.clientWidth ?? 300;
        this.overflowX = opts.overflowX ?? "visible";
        this.classList = {
          contains: (cls: string) => Boolean(opts.isShell && cls === "admin-shell"),
        };
      }

      closest(selector: string) {
        return selector === ADMIN_MOBILE_SCROLL_AREA_SELECTOR && this.match ? this : null;
      }
    }

    vi.stubGlobal("Element", FakeElement);
    vi.stubGlobal("window", {
      getComputedStyle: (el: FakeElement) => ({ overflowX: el.overflowX }),
    });

    expect(isAdminMobileScrollArea(null)).toBe(false);
    expect(isAdminMobileScrollArea({} as EventTarget)).toBe(false);
    expect(isAdminMobileScrollArea(new FakeElement({ match: true }) as unknown as EventTarget)).toBe(true);
    expect(isAdminMobileScrollArea(new FakeElement({ match: false }) as unknown as EventTarget)).toBe(false);

    // Dynamic ancestor horizontal scroll detection
    const shell = new FakeElement({ isShell: true });
    const hScroll = new FakeElement({
      parent: shell,
      overflowX: "auto",
      scrollWidth: 640,
      clientWidth: 360,
    });
    const childInScroll = new FakeElement({ parent: hScroll });
    expect(isAdminMobileScrollArea(childInScroll as unknown as EventTarget)).toBe(true);

    // Selector coverage for key admin scroll/drag zones
    for (const sel of [
      ".panel-tabs",
      ".panel-settings-nav-mobile",
      ".admin-header-search__dropdown",
      ".stats-page__chart-scroll",
      ".routers-table-wrap",
      ".proxy-table-wrap",
      ".servers-filter-chips",
      ".server-sub-tabs",
      ".wab-banner-row__handle",
      'input[type="range"]',
    ]) {
      expect(ADMIN_MOBILE_SCROLL_AREA_SELECTOR).toContain(sel);
    }
  });

  it("ensures every class selector in responsive.css maps to a real class in frontend/src", () => {
    const srcDir = path.resolve(__dirname);
    const responsiveCss = fs.readFileSync(path.join(srcDir, "styles/responsive.css"), "utf8");
    const classNames = [...new Set([...responsiveCss.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)].map((m) => m[1]))];
    const sourceCorpus = walkFiles(srcDir, [".tsx", ".css"])
      .filter((f) => !f.endsWith("styles/responsive.css"))
      .map((f) => fs.readFileSync(f, "utf8"))
      .join("\n");

    const deadClasses = classNames.filter((cls) => !sourceCorpus.includes(cls));
    expect(deadClasses).toEqual([]);
  });
});
