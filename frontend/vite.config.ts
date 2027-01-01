import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Collect notices from the modules actually shipped to browsers, including lazy chunks.
function licenseNotices(): Plugin {
  return {
    name: "free-vpn-license-notices",
    apply: "build",
    generateBundle(_, bundle) {
      const root = dirname(fileURLToPath(import.meta.url));
      const packages = new Set<string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const id of Object.keys(chunk.modules)) {
          const match = id.replace(/^\0/, "").match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)/);
          if (match) packages.add(match[1]);
        }
      }
      const notices = ["FREE-VPN — AGPL-3.0-only", readFileSync(join(root, "../LICENSE"), "utf8")];
      for (const dir of [...packages].sort()) {
        const { name, version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
        const files = readdirSync(dir).filter(f => /^(license|licence|notice|copying)(\.(md|txt))?$/i.test(f));
        if (!files.length) this.error("Missing license notice for " + name);
        notices.push(name + "@" + version, ...files.map(f => readFileSync(join(dir, f), "utf8")));
      }
      this.emitFile({ type: "asset", fileName: "LICENSES.txt", source: notices.join("\n\n") });
    },
  };
}

const apiTarget = process.env.VITE_API_TARGET?.trim() || "http://127.0.0.1:4000";

export default defineConfig({
  plugins: [react(), licenseNotices()],
  test: {
    exclude: ["node_modules/**", "dist/**", "e2e/**"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.d.ts"],
      reporter: ["text", "json-summary"],
      reportsDirectory: "./coverage",
    },
  },
  define: {
    __PANEL_BUILT_AT__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "react-vendor": ["react", "react-dom", "react-router-dom"],
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    strictPort: false,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
        cookieDomainRewrite: "",
        cookiePathRewrite: "/",
      },
      "/sub": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/comfort": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: "127.0.0.1",
    port: 4178,
    strictPort: true,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
        cookieDomainRewrite: "",
        cookiePathRewrite: "/",
      },
      "/sub": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/comfort": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});
