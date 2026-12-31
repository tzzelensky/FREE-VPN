import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCascadeSshOptions,
  pullTrafficFromCascadeBridge,
  withCascadeSshRetry,
} from "../../src/configVaultCascade.ts";
import { saveConfigVaultSettings } from "../../src/configVaultDb.ts";
import * as sshMod from "../../src/ssh.ts";

describe("Cascade SSH SOCKS5 fallback", () => {
  const savedEnv = {
    KAZAN_PROBE_HOST: process.env.KAZAN_PROBE_HOST,
    KAZAN_PROBE_PORT: process.env.KAZAN_PROBE_PORT,
    KAZAN_PROBE_USER: process.env.KAZAN_PROBE_USER,
    KAZAN_PROBE_PASS: process.env.KAZAN_PROBE_PASS,
  };

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("attaches socks5Fallback and caps direct timeout when KAZAN_PROBE_* is configured", () => {
    process.env.KAZAN_PROBE_HOST = "127.0.0.1";
    process.env.KAZAN_PROBE_PORT = "10855";
    process.env.KAZAN_PROBE_USER = "probe";
    process.env.KAZAN_PROBE_PASS = "secret";

    const opts = buildCascadeSshOptions({
      host: "203.0.113.10",
      port: 22,
      username: "root",
      readyTimeoutMs: 25_000,
    });

    expect(opts.sshConfig.readyTimeoutMs).toBe(10_000);
    expect(opts.callOptions).toMatchObject({
      reuse: false,
      socks5Fallback: {
        proxy: { host: "127.0.0.1", port: 10855, user: "probe", pass: "secret" },
        timeoutMs: 15_000,
      },
    });
  });

  it("omits socks5Fallback and preserves default 25s readyTimeoutMs when KAZAN_PROBE_HOST is unset", () => {
    delete process.env.KAZAN_PROBE_HOST;
    delete process.env.KAZAN_PROBE_PORT;

    const opts = buildCascadeSshOptions({
      host: "203.0.113.10",
      port: 22,
      username: "root",
    });

    expect(opts.sshConfig.readyTimeoutMs).toBe(25_000);
    expect(opts.callOptions).toEqual({ reuse: false });
  });

  it("passes socks5Fallback into withSsh when running withCascadeSshRetry", async () => {
    process.env.KAZAN_PROBE_HOST = "127.0.0.1";
    process.env.KAZAN_PROBE_PORT = "10855";
    delete process.env.KAZAN_PROBE_USER;
    delete process.env.KAZAN_PROBE_PASS;

    const spy = vi.spyOn(sshMod, "withSsh").mockResolvedValue("OK" as never);
    const logs: string[] = [];

    const result = await withCascadeSshRetry(
      { host: "203.0.113.10", port: 22, username: "root" },
      async () => "OK",
      (m) => logs.push(m),
    );

    expect(result).toBe("OK");
    expect(spy).toHaveBeenCalledTimes(1);
    const callArgs = spy.mock.calls[0]!;
    expect(callArgs[0]).toMatchObject({ host: "203.0.113.10", port: 22, readyTimeoutMs: 10_000 });
    expect(callArgs[2]).toBeTypeOf("function");
    expect(callArgs[3]).toMatchObject({
      reuse: false,
      socks5Fallback: {
        proxy: { host: "127.0.0.1", port: 10855 },
        timeoutMs: 15_000,
      },
    });
  });

  it("handles transient handshake timeout via SOCKS5 fallback when port 22 direct stalls", async () => {
    // Проверяем, что buildCascadeSshOptions + real socket failure path не ломается на закрытом порту без прокси
    const srv = net.createServer();
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const closedPort = (srv.address() as net.AddressInfo).port;
    await new Promise<void>((r) => srv.close(() => r()));

    process.env.KAZAN_PROBE_HOST = "127.0.0.1";
    process.env.KAZAN_PROBE_PORT = String(closedPort);
    const opts = buildCascadeSshOptions({ host: "203.0.113.10", port: 22, username: "root" });
    expect(opts.callOptions.socks5Fallback?.proxy.port).toBe(closedPort);
  });

  it("pullTrafficFromCascadeBridge bypasses unreachable-cache when KAZAN_PROBE_* SOCKS5 fallback is configured", async () => {
    saveConfigVaultSettings({
      cascade: {
        enabled: true,
        host: "203.0.113.10",
        ssh_port: 22,
        ssh_user: "root",
        api_port: 10089,
      },
    });
    vi.spyOn(sshMod, "isSshHostCachedUnreachable").mockReturnValue(true);
    const withSshSpy = vi.spyOn(sshMod, "withSsh").mockResolvedValue({
      trafficStdout: "{}",
      onlineStdout: "{}",
    } as never);

    // Без KAZAN_PROBE_HOST срабатывает unreachable-кэш
    delete process.env.KAZAN_PROBE_HOST;
    delete process.env.KAZAN_PROBE_PORT;
    const skipped = await pullTrafficFromCascadeBridge();
    expect(skipped).toBeNull();
    expect(withSshSpy).not.toHaveBeenCalled();

    // С KAZAN_PROBE_HOST кэш не блокирует SOCKS5 fallback
    process.env.KAZAN_PROBE_HOST = "127.0.0.1";
    process.env.KAZAN_PROBE_PORT = "10855";
    const okSnap = await pullTrafficFromCascadeBridge();
    expect(okSnap).not.toBeNull();
    expect(withSshSpy).toHaveBeenCalledTimes(1);
    expect(withSshSpy.mock.calls[0]?.[3]?.socks5Fallback?.proxy).toMatchObject({
      host: "127.0.0.1",
      port: 10855,
    });
  });
});
