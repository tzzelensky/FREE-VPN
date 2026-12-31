import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { upsertEnvKey } from "../../src/adminCredentials.js";
import { assertPublicHttpUrl, isPrivateOrReservedIp } from "../../src/net/safeFetch.js";
import { pushClientUuidToRuServer } from "../../src/ruVpnService.js";
import { renderSbpOpenPage } from "../../src/sbpOpenPage.js";
import { allowLocalDevWebAppBypass, assertLocalDevWebAppSafe } from "../../src/telegram/webAppInitData.js";
import { getTestApp } from "../helpers/app.js";

describe("Security audit regression tests", () => {
  describe("SSRF URL & IP validation (safeFetch)", () => {
    it("blocks loopback, private, link-local, metadata, and IPv4-mapped IPv6 addresses", () => {
      for (const ip of [
        "127.0.0.1",
        "127.255.255.254",
        "10.0.0.1",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "::1",
        "::",
        "0:0:0:0:0:0:0:1",
        "0000:0000:0000:0000:0000:0000:0000:0001",
        "0::1",
        "0:0:0:0:0:0:0:0",
        "fc00::1",
        "fd12:3456::1",
        "fe80::1",
        "::ffff:127.0.0.1",
        "::ffff:7f00:1",
        "::ffff:169.254.169.254",
        "0:0:0:0:0:ffff:127.0.0.1",
        "0:0:0:0:0:ffff:7f00:1",
        "64:ff9b::127.0.0.1",
        "2001:db8::1",
        "100::1",
      ]) {
        expect(isPrivateOrReservedIp(ip), `expected ${ip} to be blocked`).toBe(true);
      }
      for (const pub of ["1.1.1.1", "8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"]) {
        expect(isPrivateOrReservedIp(pub), `expected ${pub} to be allowed`).toBe(false);
      }
    });

    it("rejects non-http schemes, localhost, internal domains, and private IPs", async () => {
      for (const bad of [
        "file:///etc/passwd",
        "gopher://127.0.0.1:6379/_INFO",
        "http://localhost/admin",
        "http://127.0.0.1:8080/api",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]:3000/",
        "http://service.internal/secret",
        "https://printer.local/",
      ]) {
        await expect(assertPublicHttpUrl(bad)).rejects.toThrow();
      }
      const ok = await assertPublicHttpUrl("https://1.1.1.1/sub");
      expect(ok.hostname).toBe("1.1.1.1");
    });
  });

  describe("ALLOW_LOCAL_DEV_WEBAPP production guard", () => {
    it("disables bypass and throws in assertLocalDevWebAppSafe when NODE_ENV=production", () => {
      const prevEnv = process.env.NODE_ENV;
      const prevFlag = process.env.ALLOW_LOCAL_DEV_WEBAPP;
      try {
        process.env.NODE_ENV = "production";
        process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
        expect(allowLocalDevWebAppBypass()).toBe(false);
        expect(() => assertLocalDevWebAppSafe()).toThrow(/ALLOW_LOCAL_DEV_WEBAPP/);
      } finally {
        if (prevEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevEnv;
        if (prevFlag === undefined) delete process.env.ALLOW_LOCAL_DEV_WEBAPP;
        else process.env.ALLOW_LOCAL_DEV_WEBAPP = prevFlag;
      }
    });
  });

  describe("upsertEnvKey $ substitution safety", () => {
    it("preserves bcrypt hashes containing $2a$12$ and $$ sequences verbatim", () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "env-test-"));
      const envFile = path.join(tmpDir, ".env");
      try {
        fs.writeFileSync(envFile, "ADMIN_PASSWORD_HASH=old\nOTHER=1\n", "utf8");
        const hash = "$2a$12$$&$`$'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
        upsertEnvKey(envFile, "ADMIN_PASSWORD_HASH", hash);
        const content = fs.readFileSync(envFile, "utf8");
        expect(content).toContain(`ADMIN_PASSWORD_HASH=${hash}`);
        expect(content).toContain("OTHER=1");
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe("ruVpnService UUID validation", () => {
    it("rejects non-UUID injection payloads", async () => {
      await expect(pushClientUuidToRuServer("'; rm -rf /; '")).rejects.toThrow(/UUID/);
      await expect(pushClientUuidToRuServer("not-a-uuid")).rejects.toThrow(/UUID/);
    });
  });

  describe("sbpOpenPage schema & logoUrl validation", () => {
    it("ignores unsafe bank schemas and javascript: logoUrl", () => {
      const htmlBadSchema = renderSbpOpenPage(
        {
          name: "EvilBank",
          schema: "javascript:alert(1)//",
          packageName: "",
          logoUrl: "javascript:alert(1)",
        },
        "+79991112233",
      );
      expect(htmlBadSchema).toContain("Банк не найден");
      expect(htmlBadSchema).not.toContain("javascript:");

      for (const badScheme of ["javascript", "data", "vbscript", "file"]) {
        const html = renderSbpOpenPage(
          { name: "Evil", schema: badScheme, packageName: "", logoUrl: "" },
          "+79991112233",
        );
        expect(html).toContain("Банк не найден");
        expect(html).not.toContain(`${badScheme}://`);
      }
    });
  });

  describe("Enforced CSP compatibility with Telegram WebApp & Google Fonts", () => {
    it("allows telegram.org script, Google Fonts, Telegram Web frame-ancestors and omits unsafe-eval/upgrade-insecure-requests", async () => {
      const res = await request(getTestApp()).get("/api/health");
      const csp = String(res.headers["content-security-policy"] ?? "");
      expect(csp).toContain("script-src 'self' 'unsafe-inline' https://telegram.org");
      expect(csp).toContain("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com");
      expect(csp).toContain("font-src 'self' data: https://fonts.gstatic.com");
      expect(csp).toContain("frame-ancestors 'self' https://web.telegram.org https://*.telegram.org");
      expect(csp).not.toContain("unsafe-eval");
      expect(csp).not.toContain("upgrade-insecure-requests");
    });
  });
});
