import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyLoginAccent, getLoginAccent, LOGIN_ACCENTS } from "../loginTheme";
import { transitionAdminTheme } from "../adminTheme";

const mockState = vi.hoisted(() => ({
  theme: "dark" as "dark" | "light",
}));

vi.mock("react-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-dom")>();
  return {
    ...actual,
    createPortal: (node: unknown) => node,
  };
});

vi.mock("../adminTheme", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../adminTheme")>();
  return {
    ...actual,
    getAdminTheme: () => mockState.theme,
  };
});

import AmbientThemeDock from "./AmbientThemeDock";

describe("AmbientThemeDock, always-aurora loginTheme & corner theme transition", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("forces aurora accent regardless of prior localStorage values", () => {
    const attrs = new Map<string, string>();
    const storage = new Map<string, string>([["vpn-admin-login-accent", "sunset"]]);
    vi.stubGlobal("document", {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
      },
    });
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });

    expect(LOGIN_ACCENTS).toEqual([{ id: "aurora", label: "Аврора" }]);
    expect(getLoginAccent()).toBe("aurora");
    applyLoginAccent();
    expect(attrs.get("data-login-accent")).toBe("aurora");
    expect(storage.has("vpn-admin-login-accent")).toBe(false);
  });

  it("renders single theme toggle button without popup panel or accent swatches", () => {
    vi.stubGlobal("document", { body: {} });

    mockState.theme = "dark";
    const darkHtml = renderToStaticMarkup(<AmbientThemeDock />);
    expect(darkHtml).toContain("ambient-theme-dock__fab");
    expect(darkHtml).toContain('aria-label="Включить светлую тему"');
    expect(darkHtml).not.toContain("ambient-theme-dock__panel");
    expect(darkHtml).not.toContain("ambient-theme-dock__swatch");
    expect(darkHtml).not.toContain("Оформление");

    mockState.theme = "light";
    const lightHtml = renderToStaticMarkup(<AmbientThemeDock />);
    expect(lightHtml).toContain('aria-label="Включить тёмную тему"');
    expect(lightHtml).not.toContain("ambient-theme-dock__panel");
  });

  it("uses View Transitions API radial clip-path from origin element corner when supported", async () => {
    const classes = new Set<string>();
    const attrs = new Map<string, string>();
    const animateCalls: Array<{ keyframes: unknown; options: unknown }> = [];
    const storage = new Map<string, string>([
      ["vpn-admin-theme", "dark"],
      ["vpn-admin-theme-setting", "dark"],
    ]);

    const docMock = {
      documentElement: {
        style: { colorScheme: "" },
        classList: {
          add: (...names: string[]) => names.forEach((n) => classes.add(n)),
          remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
        },
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        animate: (keyframes: unknown, options: unknown) => {
          animateCalls.push({ keyframes, options });
          return { finished: Promise.resolve() };
        },
      },
      querySelectorAll: () => [],
      startViewTransition: (cb: () => void) => {
        cb();
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
        };
      },
    };

    vi.stubGlobal("document", docMock);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });
    vi.stubGlobal("window", {
      innerWidth: 1200,
      innerHeight: 800,
      matchMedia: () => ({ matches: false }),
      dispatchEvent: () => true,
    });
    vi.stubGlobal("CustomEvent", class {
      constructor(public type: string, public init?: unknown) {}
    });

    const originEl = {
      getBoundingClientRect: () => ({ left: 16, top: 736, width: 48, height: 48 }),
    } as unknown as HTMLElement;

    await transitionAdminTheme("light", originEl);

    expect(attrs.get("data-theme")).toBe("light");
    expect(animateCalls).toHaveLength(1);
    const call = animateCalls[0];
    expect(call.options).toMatchObject({ pseudoElement: "::view-transition-new(root)" });
    expect((call.keyframes as { clipPath: string[] }).clipPath[0]).toBe("circle(0px at 40px 760px)");
    expect(classes.has("theme-corner-transitioning")).toBe(false);
  });

  it("applies theme immediately without animation when prefers-reduced-motion is enabled", async () => {
    const attrs = new Map<string, string>();
    const storage = new Map<string, string>([
      ["vpn-admin-theme", "light"],
      ["vpn-admin-theme-setting", "light"],
    ]);

    let startViewTransitionCalled = false;
    vi.stubGlobal("document", {
      documentElement: {
        style: { colorScheme: "" },
        classList: { add: () => {}, remove: () => {} },
        setAttribute: (k: string, v: string) => attrs.set(k, v),
      },
      querySelectorAll: () => [],
      startViewTransition: () => {
        startViewTransitionCalled = true;
        return { ready: Promise.resolve(), finished: Promise.resolve() };
      },
    });
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    });
    vi.stubGlobal("window", {
      innerWidth: 1200,
      innerHeight: 800,
      matchMedia: (q: string) => ({ matches: q.includes("prefers-reduced-motion") }),
      dispatchEvent: () => true,
    });
    vi.stubGlobal("CustomEvent", class {
      constructor(public type: string, public init?: unknown) {}
    });

    await transitionAdminTheme("dark");
    expect(startViewTransitionCalled).toBe(false);
    expect(attrs.get("data-theme")).toBe("dark");
  });

  it("runs corner radial fallback without covering UI or losing theme switch when startViewTransition is unavailable", async () => {
    vi.useFakeTimers();
    try {
      const classes = new Set<string>();
      const attrs = new Map<string, string>();
      const appended: Array<{
        className: string;
        styleProps: Record<string, string>;
        children: unknown[];
        removed: boolean;
      }> = [];
      const storage = new Map<string, string>([
        ["vpn-admin-theme", "dark"],
        ["vpn-admin-theme-setting", "dark"],
      ]);

      const makeEl = () => {
        const styleProps: Record<string, string> = {};
        const elClasses = new Set<string>();
        const el = {
          className: "",
          style: {
            width: "",
            height: "",
            left: "",
            top: "",
            setProperty: (k: string, v: string) => {
              styleProps[k] = v;
            },
          },
          styleProps,
          children: [] as unknown[],
          removed: false,
          offsetWidth: 0,
          classList: {
            add: (...names: string[]) => names.forEach((n) => elClasses.add(n)),
            has: (n: string) => elClasses.has(n),
          },
          setAttribute: () => {},
          appendChild: (child: unknown) => {
            el.children.push(child);
          },
          remove: () => {
            el.removed = true;
          },
        };
        return el;
      };

      vi.stubGlobal("document", {
        documentElement: {
          style: { colorScheme: "" },
          classList: {
            add: (...names: string[]) => names.forEach((n) => classes.add(n)),
            remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
          },
          setAttribute: (k: string, v: string) => attrs.set(k, v),
        },
        body: {
          appendChild: (el: ReturnType<typeof makeEl>) => appended.push(el),
        },
        createElement: () => makeEl(),
        querySelectorAll: () => [],
      });
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
      });
      vi.stubGlobal("window", {
        innerWidth: 1200,
        innerHeight: 800,
        matchMedia: () => ({ matches: false }),
        dispatchEvent: () => true,
        setTimeout,
      });
      vi.stubGlobal("CustomEvent", class {
        constructor(public type: string, public init?: unknown) {}
      });

      const p = transitionAdminTheme("light");
      expect(appended).toHaveLength(1);
      const overlay = appended[0];
      expect(overlay.className).toBe("admin-theme-corner-reveal");
      expect(overlay.styleProps["--corner-prev-bg"]).toBe("#151b26");
      const circle = overlay.children[0] as ReturnType<typeof makeEl>;
      expect(circle.styleProps["--corner-bg"]).toBe("#e7eef7");
      expect(attrs.get("data-theme")).toBe("light");
      expect(classes.has("theme-corner-fallback")).toBe(true);

      await vi.advanceTimersByTimeAsync(800);
      await p;
      expect(overlay.removed).toBe(true);
      expect(classes.has("theme-corner-fallback")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
