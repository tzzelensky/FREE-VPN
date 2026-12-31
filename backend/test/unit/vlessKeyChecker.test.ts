import net from "node:net";
import { describe, expect, it, vi } from "vitest";
import {
  CONFIRM_TUNNEL_MAX_TIMEOUT_MS,
  CONFIRM_TUNNEL_MIN_TIMEOUT_MS,
  buildViaHysteriaClientJson,
  checkProbeHttpResponse,
  emulateClientOverSocket,
  isHysteriaShareLink,
  probeVlessEndpointViaSocks,
  resolveConfirmTunnelTimeoutMs,
  shouldSkipRawHttpTlsProbe,
} from "../../src/configVaultViaConfig.ts";
import {
  filterAndSortConfigVaultKeysForUser,
  importConfigVaultUrisAsPanel,
  applyConfigVaultCheckResult,
  listConfigVaultKeys,
} from "../../src/configVaultDb.ts";
import { DEFAULT_CONFIG_VAULT_SETTINGS } from "../../src/configVaultTypes.ts";
import { sanitizeHappProfileForReality } from "../../src/happSubscriptionJson.ts";
import { probeEndpointOnce } from "../../src/vlessKeyChecker.ts";
import { parseProxyUri } from "../../src/configVaultUri.ts";

describe("vlessKeyChecker and Probe Response Verification", () => {
  describe("checkProbeHttpResponse - False positive prevention", () => {
    it("rejects Cloudflare, DDoS-Guard and CDN error/challenge pages", () => {
      const cf403 =
        "HTTP/1.1 403 Forbidden\r\nServer: cloudflare\r\nContent-Type: text/html\r\n\r\n" +
        "<html><head><title>Attention Required! | Cloudflare</title></head><body>error code: 1020</body></html>";
      const res403 = checkProbeHttpResponse(cf403, false);
      expect(res403.ok).toBe(false);
      expect(res403.error).toMatch(/Cloudflare/i);

      const cf521 =
        "HTTP/1.1 521 Web Server is Down\r\nServer: cloudflare\r\n\r\n" +
        "<html><body>Error 521: Web Server is Down</body></html>";
      const res521 = checkProbeHttpResponse(cf521, false);
      expect(res521.ok).toBe(false);
      expect(res521.error).toMatch(/Cloudflare|521/i);

      const ddosGuard =
        "HTTP/1.1 403 Forbidden\r\nServer: ddos-guard\r\n\r\n" +
        "<html><body>DDOS-GUARD: Checking your browser</body></html>";
      const resDdos = checkProbeHttpResponse(ddosGuard, false);
      expect(resDdos.ok).toBe(false);

      const cf1000 =
        "HTTP/1.1 530 \r\nServer: cloudflare\r\n\r\n" +
        "<html><body>error code: 1000 DNS points to prohibited IP</body></html>";
      const res1000 = checkProbeHttpResponse(cf1000, false);
      expect(res1000.ok).toBe(false);

      const http404 = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";
      expect(checkProbeHttpResponse(http404, false).ok).toBe(false);

      const http400 = "HTTP/1.1 400 Bad Request\r\n\r\n";
      expect(checkProbeHttpResponse(http400, false).ok).toBe(false);

      const http504 = "HTTP/1.1 504 Gateway Timeout\r\n\r\n";
      expect(checkProbeHttpResponse(http504, false).ok).toBe(false);
    });

    it("rejects Russian TSPU / RKN and ISP block pages / redirects", () => {
      const rknPage =
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n" +
        "<html><body>Доступ ограничен по решению органов государственной власти (eais.rkn.gov.ru)</body></html>";
      const res = checkProbeHttpResponse(rknPage, false);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/ТСПУ\/РКН/i);

      const rtPage =
        "HTTP/1.1 200 OK\r\nLocation: http://warning.rt.ru\r\n\r\n" +
        "<html><body>warning.rt.ru: Доступ к информационному ресурсу ограничен</body></html>";
      const resRt = checkProbeHttpResponse(rtPage, false);
      expect(resRt.ok).toBe(false);
      expect(resRt.error).toMatch(/ТСПУ\/РКН/i);

      const mtsRedirect =
        "HTTP/1.1 302 Found\r\nLocation: https://block.mts.ru/denied\r\n\r\n";
      const resMts = checkProbeHttpResponse(mtsRedirect, false);
      expect(resMts.ok).toBe(false);
      expect(resMts.error).toMatch(/блокировк/i);
    });

    it("verifies WebSocket 101 Switching Protocols strictly", () => {
      const validWs =
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n";
      expect(checkProbeHttpResponse(validWs, true).ok).toBe(true);

      const ws403 = "HTTP/1.1 403 Forbidden\r\nServer: cloudflare\r\n\r\n";
      const fail403 = checkProbeHttpResponse(ws403, true);
      expect(fail403.ok).toBe(false);
      expect(fail403.error).toMatch(/403|Cloudflare|не переключился/i);

      const ws502 = "HTTP/1.1 502 Bad Gateway\r\n\r\n";
      const fail502 = checkProbeHttpResponse(ws502, true);
      expect(fail502.ok).toBe(false);
      expect(fail502.error).toMatch(/502|не переключился/i);
    });

    it("accepts valid HTTP/TLS probe responses for proxy endpoints (origin/decoy reachability)", () => {
      const http200 = "HTTP/1.1 200 OK\r\nContent-Length: 12\r\n\r\nHello World!";
      expect(checkProbeHttpResponse(http200, false).ok).toBe(true);

      const http204 = "HTTP/1.1 204 No Content\r\n\r\n";
      expect(checkProbeHttpResponse(http204, false).ok).toBe(true);

      const http302 = "HTTP/1.1 302 Found\r\nLocation: https://example.com/new\r\n\r\n";
      expect(checkProbeHttpResponse(http302, false).ok).toBe(true);
    });
  });

  describe("Reality parameter validation", () => {
    it("rejects Reality with missing or invalid public key upfront", async () => {
      const noPbkUri = "vless://b66c4cb7-1111-2222-3333-444455556666@127.0.0.1:443?type=tcp&security=reality&sni=google.com&sid=1234#NoPbk";
      const parsedNoPbk = parseProxyUri(noPbkUri)!;
      const resNoPbk = await probeEndpointOnce(parsedNoPbk, 2000);
      expect(resNoPbk.ok).toBe(false);
      expect(resNoPbk.error).toMatch(/отсутствует public key/i);

      const badPbkUri = "vless://b66c4cb7-1111-2222-3333-444455556666@127.0.0.1:443?type=tcp&security=reality&sni=google.com&pbk=short&sid=1234#BadPbk";
      const parsedBadPbk = parseProxyUri(badPbkUri)!;
      const resBadPbk = await probeEndpointOnce(parsedBadPbk, 2000);
      expect(resBadPbk.ok).toBe(false);
      expect(resBadPbk.error).toMatch(/32 байта/i);
    });

    it("rejects Reality with missing SNI upfront", async () => {
      const validPbk = "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY"; // 32 bytes in base64url
      const noSniUri = `vless://b66c4cb7-1111-2222-3333-444455556666@127.0.0.1:443?type=tcp&security=reality&pbk=${validPbk}#NoSni`;
      const parsedNoSni = parseProxyUri(noSniUri)!;
      const resNoSni = await probeEndpointOnce(parsedNoSni, 2000);
      expect(resNoSni.ok).toBe(false);
      expect(resNoSni.error).toMatch(/отсутствует SNI/i);
    });

    it("treats Reality TCP connect as reachability-only (no decoy TLS false positive)", async () => {
      const validPbk = "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY";
      const server = await new Promise<import("node:net").Server>((resolve) => {
        const s = net.createServer((socket) => {
          // Accept TCP and idle — Reality probe must not require TLS/HTTP
          socket.on("error", () => {});
        });
        s.listen(0, "127.0.0.1", () => resolve(s));
      });
      const port = (server.address() as import("node:net").AddressInfo).port;
      const uri = `vless://b66c4cb7-1111-2222-3333-444455556666@127.0.0.1:${port}?type=tcp&security=reality&sni=google.com&pbk=${validPbk}&sid=abcd#TcpOnly`;
      const parsed = parseProxyUri(uri)!;
      const res = await probeEndpointOnce(parsed, 3000);
      server.close();
      expect(res.ok).toBe(true);
      expect(res.error).toBeNull();
    });

    it("emulateClientOverSocket Reality short-circuit does not throw timer TDZ", async () => {
      const validPbk = "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY";
      const { socket: client, server } = await new Promise<{
        socket: net.Socket;
        server: net.Server;
      }>((resolve, reject) => {
        const s = net.createServer((sock) => {
          sock.on("error", () => {});
        });
        s.listen(0, "127.0.0.1", () => {
          const port = (s.address() as net.AddressInfo).port;
          const c = net.connect({ host: "127.0.0.1", port }, () => {
            resolve({ socket: c, server: s });
          });
          c.on("error", reject);
        });
      });
      const uri = `vless://b66c4cb7-1111-2222-3333-444455556666@127.0.0.1:443?type=tcp&security=reality&sni=google.com&pbk=${validPbk}&sid=abcd#TdZ`;
      const parsed = parseProxyUri(uri)!;
      const res = await emulateClientOverSocket(client, parsed, { timeoutMs: 2000 });
      server.close();
      expect(res.ok).toBe(true);
      expect(res.error).toBeNull();
    });
  });

  describe("Happ Client Profile Sanitation for Reality", () => {
    it("ensures flow: xtls-rprx-vision and fingerprint: chrome for VLESS Reality TCP", () => {
      const rawProfile = {
        remarks: "Test Reality TCP",
        outbounds: [
          {
            protocol: "vless",
            settings: {
              vnext: [
                {
                  address: "1.2.3.4",
                  port: 443,
                  users: [{ id: "uuid-123", encryption: "none", flow: "" }],
                },
              ],
            },
            streamSettings: {
              network: "tcp",
              security: "reality",
              realitySettings: {
                serverName: "yahoo.com",
                publicKey: "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY",
              },
              tcpSettings: {
                header: { type: "http" },
              },
            },
          },
        ],
      };

      const sanitized = sanitizeHappProfileForReality(rawProfile);
      const outbound = (sanitized.outbounds as any[])[0];
      const user = outbound.settings.vnext[0].users[0];
      const stream = outbound.streamSettings;

      expect(user.flow).toBe("xtls-rprx-vision");
      expect(stream.realitySettings.fingerprint).toBe("chrome");
      expect(stream.tcpSettings).toBeUndefined(); // Corrupted header removed for Reality
    });

    it("preserves empty flow for VLESS Reality gRPC while ensuring fingerprint: chrome", () => {
      const rawGrpcProfile = {
        remarks: "Test Reality gRPC",
        outbounds: [
          {
            protocol: "vless",
            settings: {
              vnext: [
                {
                  address: "1.2.3.4",
                  port: 443,
                  users: [{ id: "uuid-123", encryption: "none", flow: "" }],
                },
              ],
            },
            streamSettings: {
              network: "grpc",
              security: "reality",
              realitySettings: {
                serverName: "google.com",
                publicKey: "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY",
              },
              grpcSettings: {
                serviceName: "mygrpc",
              },
            },
          },
        ],
      };

      const sanitized = sanitizeHappProfileForReality(rawGrpcProfile);
      const outbound = (sanitized.outbounds as any[])[0];
      const user = outbound.settings.vnext[0].users[0];
      const stream = outbound.streamSettings;

      expect(user.flow).toBe(""); // gRPC should not have flow
      expect(stream.realitySettings.fingerprint).toBe("chrome");
      expect(stream.grpcSettings.serviceName).toBe("mygrpc");
    });
  });

  describe("Imported keys verification lifecycle", () => {
    it("newly imported keys are created with added_to_subscriptions: false and auto_removed_from_subs: true", () => {
      const validPbk = "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoxMjM0NTY";
      const uri = `vless://b66c4cb7-1111-2222-3333-444455556666@10.0.0.1:443?type=tcp&security=reality&pbk=${validPbk}&sni=example.com#ImportTest`;
      const res = importConfigVaultUrisAsPanel([uri]);
      expect(res.added).toBe(1);
      const keyId = res.key_ids[0];
      const key = listConfigVaultKeys().find((k) => k.id === keyId);
      expect(key).toBeDefined();
      expect(key!.added_to_subscriptions).toBe(false);
      expect(key!.auto_removed_from_subs).toBe(true);
      expect(key!.last_check_status).toBe("never");

      // При получении результата available: ключ автоматически переводится в added_to_subscriptions: true
      const { key: updatedKey } = applyConfigVaultCheckResult(keyId, {
        status: "available",
        attempts_total: 1,
        attempts_success: 1,
        attempts_failed: 0,
        avg_latency_ms: 50,
        min_latency_ms: 50,
        max_latency_ms: 50,
        error_message: null,
        auto_manage_subs: true,
      });
      expect(updatedKey.added_to_subscriptions).toBe(true);
      expect(updatedKey.auto_removed_from_subs).toBe(false);
    });
  });

  describe("probeVlessEndpoint and probeVlessEndpointViaSocks input validation", () => {
    it("returns unavailable for invalid proxy URI", async () => {
      const res = await probeVlessEndpointViaSocks("invalid-uri", "127.0.0.1", 10855, 1, 3);
      expect(res.status).toBe("unavailable");
      expect(res.last_error).toMatch(/некорректная ссылка/i);
    });
  });

  describe("Subscription filtering of unavailable keys", () => {
    it("excludes unavailable keys even when fastest_mode_enabled is false", () => {
      const fakeUser: any = { id: 1, name: "test_user" };
      const settings = {
        ...DEFAULT_CONFIG_VAULT_SETTINGS,
        fastest_mode_enabled: false,
        exclude_unavailable_keys: true,
      };
      const keys = filterAndSortConfigVaultKeysForUser(fakeUser, settings);
      // Ни один ключ со статусом unavailable не должен попасть в выдачу подписки
      for (const k of keys) {
        expect(k.last_check_status).not.toBe("unavailable");
        expect(k.last_check_status).not.toBe("unstable");
      }
    });
  });

  describe("Non-Reality TLS transports & Hysteria2 / timeout guardrails", () => {
    it("shouldSkipRawHttpTlsProbe skips ws/xhttp/splithttp/grpc/httpupgrade/h2/http over TLS and h2-only ALPN", () => {
      const base = "vless://b66c4cb7-1111-2222-3333-444455556666@example.com:443";
      for (const netType of ["ws", "xhttp", "splithttp", "grpc", "httpupgrade", "h2", "http"]) {
        const parsed = parseProxyUri(`${base}?type=${netType}&security=tls&sni=example.com`)!;
        expect(shouldSkipRawHttpTlsProbe(parsed, true)).toBe(true);
      }

      const wsH2 = parseProxyUri(`${base}?type=ws&security=tls&alpn=h2&sni=example.com`)!;
      expect(shouldSkipRawHttpTlsProbe(wsH2, true)).toBe(true);

      const tcpH2Only = parseProxyUri(`${base}?type=tcp&security=tls&alpn=h2&sni=example.com`)!;
      expect(shouldSkipRawHttpTlsProbe(tcpH2Only, true)).toBe(true);

      const tcpH2AndHttp11 = parseProxyUri(`${base}?type=tcp&security=tls&alpn=h2,http/1.1&sni=example.com`)!;
      expect(shouldSkipRawHttpTlsProbe(tcpH2AndHttp11, true)).toBe(false);

      const tcpHttp11 = parseProxyUri(`${base}?type=tcp&security=tls&alpn=http/1.1&sni=example.com`)!;
      expect(shouldSkipRawHttpTlsProbe(tcpHttp11, true)).toBe(false);

      const plainWs = parseProxyUri(
        "vless://b66c4cb7-1111-2222-3333-444455556666@example.com:80?type=ws&security=none",
      )!;
      expect(shouldSkipRawHttpTlsProbe(plainWs, false)).toBe(false);
    });

    it("emulateClientOverSocket short-circuits vless/ws/tls (alpn=h2), xhttp/tls and grpc/tls without writing raw HTTP/1.1", async () => {
      const uris = [
        "vless://b66c4cb7-1111-2222-3333-444455556666@127.0.0.1:443?type=ws&security=tls&alpn=h2&sni=game-turbo.example.com#WS-H2",
        "vless://b66c4cb7-1111-2222-3333-444455556666@127.0.0.1:443?type=xhttp&security=tls&sni=example.com#XHTTP",
        "vless://b66c4cb7-1111-2222-3333-444455556666@127.0.0.1:443?type=grpc&security=tls&sni=example.com#GRPC",
      ];

      for (const uri of uris) {
        let receivedBytes = 0;
        const { socket: client, server } = await new Promise<{
          socket: net.Socket;
          server: net.Server;
        }>((resolve, reject) => {
          const s = net.createServer((sock) => {
            sock.on("data", (chunk) => {
              receivedBytes += chunk.length;
            });
            sock.on("error", () => {});
          });
          s.listen(0, "127.0.0.1", () => {
            const port = (s.address() as net.AddressInfo).port;
            const c = net.connect({ host: "127.0.0.1", port }, () => {
              resolve({ socket: c, server: s });
            });
            c.on("error", reject);
          });
        });

        const parsed = parseProxyUri(uri)!;
        const res = await emulateClientOverSocket(client, parsed, { timeoutMs: 2000 });
        await new Promise((r) => setTimeout(r, 20));
        server.close();

        expect(res.ok).toBe(true);
        expect(res.error).toBeNull();
        expect(receivedBytes).toBe(0);
      }
    });

    it("probeEndpointOnce short-circuits vless/ws/tls (alpn=h2) without TLS handshake error", async () => {
      let receivedBytes = 0;
      const server = await new Promise<net.Server>((resolve) => {
        const s = net.createServer((sock) => {
          sock.on("data", (chunk) => {
            receivedBytes += chunk.length;
          });
          sock.on("error", () => {});
        });
        s.listen(0, "127.0.0.1", () => resolve(s));
      });
      const port = (server.address() as net.AddressInfo).port;
      const uri = `vless://b66c4cb7-1111-2222-3333-444455556666@127.0.0.1:${port}?type=ws&security=tls&alpn=h2&sni=example.com#DirectWsH2`;
      const parsed = parseProxyUri(uri)!;
      const res = await probeEndpointOnce(parsed, 3000);
      await new Promise((r) => setTimeout(r, 20));
      server.close();

      expect(res.ok).toBe(true);
      expect(res.error).toBeNull();
      expect(receivedBytes).toBe(0);
    });

    it("isHysteriaShareLink detects hysteria2/hysteria/hy2 links accurately", () => {
      expect(isHysteriaShareLink("hysteria2://pass@example.com:443?sni=example.com#HY2")).toBe(true);
      expect(isHysteriaShareLink("hysteria://pass@example.com:443#HY")).toBe(true);
      expect(isHysteriaShareLink("hy2://pass@example.com:443#HY2Short")).toBe(true);
      expect(isHysteriaShareLink("# comment\nhysteria2://pass@example.com:443#HY2")).toBe(true);
      expect(isHysteriaShareLink("vless://uuid@example.com:443?security=reality#VL")).toBe(false);
      expect(isHysteriaShareLink("trojan://pass@example.com:443#TR")).toBe(false);
    });

    it("buildViaHysteriaClientJson supports standard obfs=salamander&obfs-password and fm params", () => {
      const stdCfg = buildViaHysteriaClientJson(
        "hysteria2://secret@example.com:443?sni=sni.example.com&insecure=1&obfs=salamander&obfs-password=obfspass#HY2",
        19080,
      );
      expect(stdCfg.server).toBe("example.com:443");
      expect(stdCfg.auth).toBe("secret");
      expect(stdCfg.tls).toEqual({ sni: "sni.example.com", insecure: true });
      expect(stdCfg.obfs).toEqual({ type: "salamander", salamander: { password: "obfspass" } });

      const fmJson = encodeURIComponent(JSON.stringify({ udp: [{ type: "salamander", settings: { password: "fmpass" } }] }));
      const fmCfg = buildViaHysteriaClientJson(
        `hysteria2://secret@example.com:443?sni=sni.example.com&fm=${fmJson}#HY2FM`,
        19081,
      );
      expect(fmCfg.obfs).toEqual({ type: "salamander", salamander: { password: "fmpass" } });
    });

    it("resolveConfirmTunnelTimeoutMs enforces 8s minimum and 15s cap", () => {
      expect(DEFAULT_CONFIG_VAULT_SETTINGS.attempt_timeout_sec).toBe(8);
      expect(resolveConfirmTunnelTimeoutMs(4000)).toBe(CONFIRM_TUNNEL_MIN_TIMEOUT_MS);
      expect(resolveConfirmTunnelTimeoutMs(5000)).toBe(8000);
      expect(resolveConfirmTunnelTimeoutMs(10000)).toBe(10000);
      expect(resolveConfirmTunnelTimeoutMs(30000)).toBe(CONFIRM_TUNNEL_MAX_TIMEOUT_MS);
      expect(resolveConfirmTunnelTimeoutMs(Number.NaN)).toBe(CONFIRM_TUNNEL_MIN_TIMEOUT_MS);
    });
  });
});
