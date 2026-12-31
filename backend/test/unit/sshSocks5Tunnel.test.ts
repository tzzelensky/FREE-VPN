import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import ssh2 from "ssh2";
import { encryptSecret } from "../../src/crypto.js";
import {
  clearSshHostUnreachable,
  closeAllSshPoolConnections,
  isSshHostCachedUnreachable,
  openSocks5TunnelSocket,
  resolveKazanSocksProxy,
  sshExecOn,
  sshSftpReadOn,
  sshSftpWriteOn,
  withSsh,
  type SshConfig,
} from "../../src/ssh.js";
import { sha256HexHostKey } from "../../src/sshHostKey.js";
import * as cascadeCommon from "../../src/vault/cascadeCommon.js";
import {
  ROUTER_VLESS_PKI_DIR,
  ROUTER_VLESS_XRAY_CONFIG_PATH,
  applyRouterVlessAndBuildOvpn,
} from "../../src/routerVlessOvpnService.js";

const { Server: SshServer, utils: sshUtils } = ssh2;

type CleanupFn = () => Promise<void>;

function generateHostKey(): { privatePem: string; sha256Hex: string } {
  let lastError: string = "unknown error";
  // ssh2@1.16 generateKeyPairSync("ed25519") occasionally emits a key that fails parseKey();
  // retry a few times to avoid flaky CI failures on valid environments.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const pair = sshUtils.generateKeyPairSync("ed25519");
    const parsed = sshUtils.parseKey(pair.private);
    if (!(parsed instanceof Error) && !Array.isArray(parsed)) {
      const sha256Hex = sha256HexHostKey(parsed.getPublicSSH());
      return { privatePem: pair.private, sha256Hex };
    }
    lastError = parsed instanceof Error ? parsed.message : "unexpected multi-key result";
  }
  throw new Error(`Failed to parse generated host key: ${lastError}`);
}

async function getUnusedLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
    srv.on("error", reject);
  });
}

async function startTestSshServer(opts: {
  password?: string;
  onAuthAttempt?: (method: string) => void;
  onExec?: (cmd: string) => { code: number; stdout: string; stderr?: string };
  sftpFiles?: Map<string, Buffer>;
}): Promise<{
  port: number;
  hostKeySha256: string;
  sessionCount: () => number;
  close: CleanupFn;
}> {
  const { privatePem, sha256Hex } = generateHostKey();
  let sessions = 0;
  const activeSockets = new Set<net.Socket>();
  const SFTP_STATUS = sshUtils.sftp.STATUS_CODE;

  const server = new SshServer({ hostKeys: [privatePem] }, (client) => {
    sessions += 1;
    client.on("authentication", (ctx) => {
      opts.onAuthAttempt?.(ctx.method);
      if (ctx.method === "password" && opts.password !== undefined && ctx.password === opts.password) {
        ctx.accept();
        return;
      }
      ctx.reject(["password"]);
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        const session = accept();
        session.on("exec", (acceptExec, _rejectExec, info) => {
          const stream = acceptExec();
          const res = opts.onExec ? opts.onExec(info.command) : { code: 0, stdout: "OK\n", stderr: "" };
          if (res.stdout) stream.write(res.stdout);
          if (res.stderr) stream.stderr.write(res.stderr);
          stream.exit(res.code);
          stream.end();
        });
        if (opts.sftpFiles) {
          const files = opts.sftpFiles;
          session.on("sftp", (acceptSftp) => {
            const sftp = acceptSftp();
            const handles = new Map<number, { path: string; chunks: Buffer[]; writable: boolean }>();
            let nextHandle = 1;
            const makeHandle = (id: number) => {
              const b = Buffer.alloc(4);
              b.writeUInt32BE(id, 0);
              return b;
            };
            const parseHandle = (h: Buffer) => (h.length >= 4 ? h.readUInt32BE(0) : -1);

            sftp.on("OPEN", (reqid, filename, flags) => {
              const isWrite = (flags & sshUtils.sftp.OPEN_MODE.WRITE) !== 0;
              const existing = files.get(filename);
              if (!isWrite && !existing) {
                sftp.status(reqid, SFTP_STATUS.NO_SUCH_FILE);
                return;
              }
              const id = nextHandle++;
              handles.set(id, {
                path: filename,
                chunks: isWrite ? [] : [existing!],
                writable: isWrite,
              });
              sftp.handle(reqid, makeHandle(id));
            });
            sftp.on("FSTAT", (reqid, handle) => {
              const entry = handles.get(parseHandle(handle));
              if (!entry) {
                sftp.status(reqid, SFTP_STATUS.FAILURE);
                return;
              }
              const size = entry.chunks.reduce((sum, c) => sum + c.length, 0);
              sftp.attrs(reqid, {
                mode: 0o100644,
                uid: 0,
                gid: 0,
                size,
                atime: 0,
                mtime: 0,
              });
            });
            sftp.on("STAT", (reqid, filename) => {
              const existing = files.get(filename);
              if (!existing) {
                sftp.status(reqid, SFTP_STATUS.NO_SUCH_FILE);
                return;
              }
              sftp.attrs(reqid, {
                mode: 0o100644,
                uid: 0,
                gid: 0,
                size: existing.length,
                atime: 0,
                mtime: 0,
              });
            });
            sftp.on("READ", (reqid, handle, offset, length) => {
              const entry = handles.get(parseHandle(handle));
              if (!entry) {
                sftp.status(reqid, SFTP_STATUS.FAILURE);
                return;
              }
              const full = Buffer.concat(entry.chunks);
              if (offset >= full.length) {
                sftp.status(reqid, SFTP_STATUS.EOF);
                return;
              }
              sftp.data(reqid, full.subarray(offset, Math.min(full.length, offset + length)));
            });
            sftp.on("WRITE", (reqid, handle, _offset, data) => {
              const entry = handles.get(parseHandle(handle));
              if (!entry || !entry.writable) {
                sftp.status(reqid, SFTP_STATUS.FAILURE);
                return;
              }
              entry.chunks.push(Buffer.from(data));
              sftp.status(reqid, SFTP_STATUS.OK);
            });
            sftp.on("CLOSE", (reqid, handle) => {
              const id = parseHandle(handle);
              const entry = handles.get(id);
              if (entry && entry.writable) {
                files.set(entry.path, Buffer.concat(entry.chunks));
              }
              handles.delete(id);
              sftp.status(reqid, SFTP_STATUS.OK);
            });
          });
        }
      });
    });
    client.on("error", () => {});
  });

  server.on("connection", (_client, _info) => {
    // Track raw sockets via net.Server 'connection' isn't directly exposed after ssh2 wraps it,
    // so server.close() + client cleanup handles termination.
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    port,
    hostKeySha256: sha256Hex,
    sessionCount: () => sessions,
    close: async () => {
      for (const s of activeSockets) {
        try {
          s.destroy();
        } catch {}
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

type SocksRequestLog = {
  destHost: string;
  destPort: number;
};

async function startTestSocks5Server(opts: {
  expectedAuth?: { user: string; pass: string };
  resolveTarget?: (destHost: string, destPort: number) => { host: string; port: number } | { rejectRep: number };
  splitReplyChunks?: boolean;
  coalesceBanner?: string;
  coalesceUpstreamBanner?: boolean;
  atypMode?: "ipv4" | "domain" | "ipv6";
  hangBeforeConnectReply?: boolean;
  closeDuringGreeting?: boolean;
}): Promise<{
  port: number;
  requests: SocksRequestLog[];
  activeClientSockets: Set<net.Socket>;
  close: CleanupFn;
}> {
  const requests: SocksRequestLog[] = [];
  const activeClientSockets = new Set<net.Socket>();
  const upstreamSockets = new Set<net.Socket>();

  const srv = net.createServer((clientSock) => {
    activeClientSockets.add(clientSock);
    clientSock.on("close", () => activeClientSockets.delete(clientSock));
    clientSock.on("error", () => {});

    let stage: "greeting" | "auth" | "connect" | "piping" = "greeting";
    let buf = Buffer.alloc(0);

    const onData = (chunk: Buffer) => {
      if (stage === "piping") return;
      buf = Buffer.concat([buf, chunk]);

      if (stage === "greeting") {
        if (buf.length < 2) return;
        const nMethods = buf[1]!;
        if (buf.length < 2 + nMethods) return;
        const methods = buf.subarray(2, 2 + nMethods);
        buf = buf.subarray(2 + nMethods);

        if (opts.closeDuringGreeting) {
          clientSock.destroy();
          return;
        }

        if (opts.expectedAuth) {
          if (!methods.includes(0x02)) {
            clientSock.write(Buffer.from([0x05, 0xff]));
            clientSock.end();
            return;
          }
          stage = "auth";
          clientSock.write(Buffer.from([0x05, 0x02]));
        } else {
          stage = "connect";
          clientSock.write(Buffer.from([0x05, 0x00]));
        }
      }

      if (stage === "auth") {
        if (buf.length < 2) return;
        const uLen = buf[1]!;
        if (buf.length < 3 + uLen) return;
        const pLen = buf[2 + uLen]!;
        if (buf.length < 3 + uLen + pLen) return;
        const user = buf.subarray(2, 2 + uLen).toString("utf8");
        const pass = buf.subarray(3 + uLen, 3 + uLen + pLen).toString("utf8");
        buf = buf.subarray(3 + uLen + pLen);

        if (opts.expectedAuth && user === opts.expectedAuth.user && pass === opts.expectedAuth.pass) {
          stage = "connect";
          clientSock.write(Buffer.from([0x01, 0x00]));
        } else {
          clientSock.write(Buffer.from([0x01, 0x01]));
          clientSock.end();
          return;
        }
      }

      if (stage === "connect") {
        if (buf.length < 4) return;
        const atyp = buf[3]!;
        let addrEnd = 0;
        let destHost = "";
        if (atyp === 0x01) {
          if (buf.length < 10) return;
          destHost = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
          addrEnd = 8;
        } else if (atyp === 0x03) {
          if (buf.length < 5) return;
          const dLen = buf[4]!;
          if (buf.length < 5 + dLen + 2) return;
          destHost = buf.subarray(5, 5 + dLen).toString("utf8");
          addrEnd = 5 + dLen;
        } else if (atyp === 0x04) {
          if (buf.length < 22) return;
          const groups: string[] = [];
          for (let i = 0; i < 8; i++) {
            groups.push(buf.readUInt16BE(4 + i * 2).toString(16));
          }
          destHost = groups.join(":");
          addrEnd = 20;
        } else {
          clientSock.write(Buffer.from([0x05, 0x08, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          clientSock.end();
          return;
        }
        const destPort = buf.readUInt16BE(addrEnd);
        buf = buf.subarray(addrEnd + 2);
        requests.push({ destHost, destPort });

        if (opts.hangBeforeConnectReply) {
          return;
        }

        const buildSuccessReply = () => {
          if (opts.atypMode === "domain") {
            const d = Buffer.from("bridge.local", "utf8");
            return Buffer.concat([Buffer.from([0x05, 0x00, 0x00, 0x03, d.length]), d, Buffer.from([0x00, 0x16])]);
          }
          if (opts.atypMode === "ipv6") {
            const rep = Buffer.alloc(22);
            rep[0] = 0x05;
            rep[1] = 0x00;
            rep[2] = 0x00;
            rep[3] = 0x04;
            rep[19] = 0x01;
            rep.writeUInt16BE(destPort, 20);
            return rep;
          }
          return Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 22]);
        };

        if (opts.coalesceBanner !== undefined) {
          stage = "piping";
          clientSock.off("data", onData);
          const reply = buildSuccessReply();
          clientSock.write(Buffer.concat([reply, Buffer.from(opts.coalesceBanner, "utf8")]));
          return;
        }

        const resolved = opts.resolveTarget
          ? opts.resolveTarget(destHost, destPort)
          : { host: destHost, port: destPort };
        if ("rejectRep" in resolved) {
          clientSock.write(Buffer.from([0x05, resolved.rejectRep, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          clientSock.end();
          return;
        }

        const upSock = net.createConnection({ host: resolved.host, port: resolved.port });
        upstreamSockets.add(upSock);
        upSock.on("close", () => upstreamSockets.delete(upSock));

        upSock.once("connect", () => {
          stage = "piping";
          clientSock.off("data", onData);
          const reply = buildSuccessReply();
          if (opts.coalesceUpstreamBanner) {
            upSock.once("data", (firstUpstreamChunk: Buffer) => {
              if (!clientSock.destroyed) {
                clientSock.write(Buffer.concat([reply, firstUpstreamChunk]));
                if (buf.length > 0) upSock.write(buf);
                clientSock.pipe(upSock);
                upSock.pipe(clientSock);
              }
            });
          } else if (opts.splitReplyChunks) {
            clientSock.write(reply.subarray(0, 4));
            setTimeout(() => {
              if (!clientSock.destroyed) {
                clientSock.write(reply.subarray(4));
                if (buf.length > 0) upSock.write(buf);
                clientSock.pipe(upSock);
                upSock.pipe(clientSock);
              }
            }, 15);
          } else {
            clientSock.write(reply);
            if (buf.length > 0) upSock.write(buf);
            clientSock.pipe(upSock);
            upSock.pipe(clientSock);
          }
        });

        upSock.once("error", () => {
          if (!clientSock.destroyed) {
            clientSock.write(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
            clientSock.end();
          }
        });
        clientSock.once("close", () => upSock.destroy());
        upSock.once("close", () => clientSock.destroy());
      }
    };

    clientSock.on("data", onData);
  });

  await new Promise<void>((resolve, reject) => {
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    port,
    requests,
    activeClientSockets,
    close: async () => {
      for (const s of activeClientSockets) {
        try {
          s.destroy();
        } catch {}
      }
      for (const s of upstreamSockets) {
        try {
          s.destroy();
        } catch {}
      }
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    },
  };
}

describe("SSH SOCKS5 tunnel and fallback", () => {
  const cleanups: CleanupFn[] = [];

  afterEach(async () => {
    closeAllSshPoolConnections();
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it("resolveKazanSocksProxy parses KAZAN_PROBE_* env vars cleanly", () => {
    const prevHost = process.env.KAZAN_PROBE_HOST;
    const prevPort = process.env.KAZAN_PROBE_PORT;
    const prevUser = process.env.KAZAN_PROBE_USER;
    const prevPass = process.env.KAZAN_PROBE_PASS;
    try {
      process.env.KAZAN_PROBE_HOST = " 127.0.0.1 ";
      process.env.KAZAN_PROBE_PORT = "10855";
      delete process.env.KAZAN_PROBE_USER;
      delete process.env.KAZAN_PROBE_PASS;
      expect(resolveKazanSocksProxy()).toEqual({ host: "127.0.0.1", port: 10855, user: undefined, pass: undefined });

      process.env.KAZAN_PROBE_USER = "u1";
      process.env.KAZAN_PROBE_PASS = "p1";
      expect(resolveKazanSocksProxy()).toEqual({ host: "127.0.0.1", port: 10855, user: "u1", pass: "p1" });

      process.env.KAZAN_PROBE_PORT = "0";
      expect(resolveKazanSocksProxy()).toBeNull();
    } finally {
      if (prevHost === undefined) delete process.env.KAZAN_PROBE_HOST;
      else process.env.KAZAN_PROBE_HOST = prevHost;
      if (prevPort === undefined) delete process.env.KAZAN_PROBE_PORT;
      else process.env.KAZAN_PROBE_PORT = prevPort;
      if (prevUser === undefined) delete process.env.KAZAN_PROBE_USER;
      else process.env.KAZAN_PROBE_USER = prevUser;
      if (prevPass === undefined) delete process.env.KAZAN_PROBE_PASS;
      else process.env.KAZAN_PROBE_PASS = prevPass;
    }
  });

  it("openSocks5TunnelSocket handles split replies, domain/IPv6 ATYP, auth, and unshifts coalesced server bytes", async () => {
    const socksCoalesced = await startTestSocks5Server({
      expectedAuth: { user: "kzn", pass: "secret" },
      atypMode: "domain",
      coalesceBanner: "SSH-2.0-OpenSSH_9.6\r\n",
    });
    cleanups.push(socksCoalesced.close);

    const sock1 = await openSocks5TunnelSocket({
      proxyHost: "127.0.0.1",
      proxyPort: socksCoalesced.port,
      destHost: "bridge.internal",
      destPort: 22,
      user: "kzn",
      pass: "secret",
      timeoutMs: 2_000,
    });
    const received = await new Promise<string>((resolve) => {
      sock1.once("data", (d) => resolve(d.toString("utf8")));
      sock1.resume();
    });
    expect(received).toBe("SSH-2.0-OpenSSH_9.6\r\n");
    expect(socksCoalesced.requests).toEqual([{ destHost: "bridge.internal", destPort: 22 }]);
    sock1.destroy();

    const socksIpv6 = await startTestSocks5Server({
      atypMode: "ipv6",
      coalesceBanner: "HELLO",
    });
    cleanups.push(socksIpv6.close);
    const sock2 = await openSocks5TunnelSocket({
      proxyHost: "127.0.0.1",
      proxyPort: socksIpv6.port,
      destHost: "::1",
      destPort: 2222,
      timeoutMs: 2_000,
    });
    const hello = await new Promise<string>((resolve) => {
      sock2.once("data", (d) => resolve(d.toString("utf8")));
      sock2.resume();
    });
    expect(hello).toBe("HELLO");
    expect(socksIpv6.requests[0]?.destPort).toBe(2222);
    sock2.destroy();
  });

  it("openSocks5TunnelSocket destroys socket cleanly on timeout, bad auth, closed greeting, and refused CONNECT", async () => {
    const socksBadAuth = await startTestSocks5Server({ expectedAuth: { user: "u", pass: "p" } });
    cleanups.push(socksBadAuth.close);
    await expect(
      openSocks5TunnelSocket({
        proxyHost: "127.0.0.1",
        proxyPort: socksBadAuth.port,
        destHost: "127.0.0.1",
        destPort: 22,
        user: "u",
        pass: "wrong",
        timeoutMs: 1_500,
      }),
    ).rejects.toThrow(/ошибка авторизации/i);

    const socksDrop = await startTestSocks5Server({ closeDuringGreeting: true });
    cleanups.push(socksDrop.close);
    await expect(
      openSocks5TunnelSocket({
        proxyHost: "127.0.0.1",
        proxyPort: socksDrop.port,
        destHost: "127.0.0.1",
        destPort: 22,
        timeoutMs: 1_500,
      }),
    ).rejects.toThrow(/SOCKS5/);

    const socksHang = await startTestSocks5Server({ hangBeforeConnectReply: true });
    cleanups.push(socksHang.close);
    await expect(
      openSocks5TunnelSocket({
        proxyHost: "127.0.0.1",
        proxyPort: socksHang.port,
        destHost: "127.0.0.1",
        destPort: 22,
        timeoutMs: 500,
      }),
    ).rejects.toThrow(/таймаут/i);

    const socksRefuse = await startTestSocks5Server({
      resolveTarget: () => ({ rejectRep: 0x05 }),
    });
    cleanups.push(socksRefuse.close);
    await expect(
      openSocks5TunnelSocket({
        proxyHost: "127.0.0.1",
        proxyPort: socksRefuse.port,
        destHost: "127.0.0.1",
        destPort: 22,
        timeoutMs: 1_500,
      }),
    ).rejects.toThrow(/Connection refused/i);
  });

  it("withSsh falls back via SOCKS5 to 127.0.0.1:<port>, enforces hostVerifier, avoids unreachable cache, and cleans up sockets", async () => {
    const sshSrv = await startTestSshServer({
      password: "bridge-secret-password",
      onExec: (cmd) => ({ code: 0, stdout: `RAN:${cmd}` }),
    });
    cleanups.push(sshSrv.close);

    const closedPort = await getUnusedLocalPort();
    clearSshHostUnreachable("127.0.0.1", closedPort);

    const logs: string[] = [];
    const cfg: SshConfig = {
      host: "127.0.0.1",
      port: closedPort,
      username: "root",
      authMethod: "password",
      passwordEnc: encryptSecret("bridge-secret-password"),
      hostKeySha256: sshSrv.hostKeySha256,
      readyTimeoutMs: 1_500,
    };

    const socksMapped = await startTestSocks5Server({
      splitReplyChunks: true,
      resolveTarget: (destHost, destPort) => {
        if (destHost === "127.0.0.1" && destPort === closedPort) {
          return { host: "127.0.0.1", port: sshSrv.port };
        }
        return { rejectRep: 0x05 };
      },
    });
    cleanups.push(socksMapped.close);

    const out = await withSsh(
      cfg,
      async (conn) => {
        const res = await sshExecOn(conn, "echo hello");
        return res.stdout;
      },
      (m) => logs.push(m),
      {
        reuse: false,
        skipUnreachableMark: true,
        socks5Fallback: {
          proxy: { host: "127.0.0.1", port: socksMapped.port },
          timeoutMs: 3_000,
        },
      },
    );

    expect(out).toBe("RAN:echo hello");
    expect(socksMapped.requests).toEqual([{ destHost: "127.0.0.1", destPort: closedPort }]);
    expect(isSshHostCachedUnreachable("127.0.0.1", closedPort)).toBe(false);
    expect(logs.some((l) => l.includes("SOCKS5 127.0.0.1"))).toBe(true);

    // Wait briefly for close cleanup and confirm non-pooled sockets closed
    await new Promise((r) => setTimeout(r, 80));
    expect(socksMapped.activeClientSockets.size).toBe(0);

    // Second run with reuse:false opens a fresh non-pooled session
    await withSsh(
      cfg,
      async (conn) => {
        await sshExecOn(conn, "echo second");
      },
      undefined,
      {
        reuse: false,
        skipUnreachableMark: true,
        socks5Fallback: {
          proxy: { host: "127.0.0.1", port: socksMapped.port },
          timeoutMs: 3_000,
        },
      },
    );
    expect(sshSrv.sessionCount()).toBe(2);
  });

  it("enforces hostVerifier before auth over SOCKS5 tunnel and cleans up socket on errors", async () => {
    let authAttempts = 0;
    const sshSrv = await startTestSshServer({
      password: "secret",
      onAuthAttempt: () => {
        authAttempts += 1;
      },
    });
    cleanups.push(sshSrv.close);

    const closedPort = await getUnusedLocalPort();
    const socks = await startTestSocks5Server({
      resolveTarget: () => ({ host: "127.0.0.1", port: sshSrv.port }),
    });
    cleanups.push(socks.close);

    // 1. Mismatched hostKeySha256: must reject BEFORE auth
    await expect(
      withSsh(
        {
          host: "127.0.0.1",
          port: closedPort,
          username: "root",
          authMethod: "password",
          passwordEnc: encryptSecret("secret"),
          hostKeySha256: "ff".repeat(32),
          readyTimeoutMs: 1_500,
        },
        async () => "never",
        undefined,
        {
          reuse: false,
          skipUnreachableMark: true,
          socks5Fallback: { proxy: { host: "127.0.0.1", port: socks.port }, timeoutMs: 2_000 },
        },
      ),
    ).rejects.toThrow(/verification failed|mismatch/i);
    expect(authAttempts).toBe(0);

    // 2. Empty hostKeySha256 (unconfirmed): must reject with host_key_unconfirmed BEFORE auth
    await expect(
      withSsh(
        {
          host: "127.0.0.1",
          port: closedPort,
          username: "root",
          authMethod: "password",
          passwordEnc: encryptSecret("secret"),
          hostKeySha256: "",
          readyTimeoutMs: 1_500,
        },
        async () => "never",
        undefined,
        {
          reuse: false,
          skipUnreachableMark: true,
          socks5Fallback: { proxy: { host: "127.0.0.1", port: socks.port }, timeoutMs: 2_000 },
        },
      ),
    ).rejects.toThrow(`host_key_unconfirmed:${sshSrv.hostKeySha256}`);
    expect(authAttempts).toBe(0);

    // 3. Error thrown inside fn(conn) still closes & cleans up SOCKS5 tunnel socket
    await expect(
      withSsh(
        {
          host: "127.0.0.1",
          port: closedPort,
          username: "root",
          authMethod: "password",
          passwordEnc: encryptSecret("secret"),
          hostKeySha256: sshSrv.hostKeySha256,
          readyTimeoutMs: 1_500,
        },
        async () => {
          throw new Error("boom inside callback");
        },
        undefined,
        {
          reuse: false,
          skipUnreachableMark: true,
          socks5Fallback: { proxy: { host: "127.0.0.1", port: socks.port }, timeoutMs: 2_000 },
        },
      ),
    ).rejects.toThrow("boom inside callback");

    await new Promise((r) => setTimeout(r, 100));
    expect(socks.activeClientSockets.size).toBe(0);
    expect(isSshHostCachedUnreachable("127.0.0.1", closedPort)).toBe(false);
  });

  it("falls back to cfg.host when 127.0.0.1 fails through loopback SOCKS5, and leaves unreachable cache clear when skipUnreachableMark is true", async () => {
    const sshSrv = await startTestSshServer({
      password: "secret",
      onExec: () => ({ code: 0, stdout: "VIA_CFG_HOST" }),
    });
    cleanups.push(sshSrv.close);

    const closedPort = await getUnusedLocalPort();
    // Suppose proxy refuses 127.0.0.1 (e.g. different relay) and accepts "bridge.example.test"
    const socks = await startTestSocks5Server({
      resolveTarget: (destHost) => {
        if (destHost === "127.0.0.1") return { rejectRep: 0x05 };
        if (destHost === "bridge.example.test") return { host: "127.0.0.1", port: sshSrv.port };
        return { rejectRep: 0x04 };
      },
    });
    cleanups.push(socks.close);

    // Make direct fail quickly by pointing socksFallback.targetHosts or testing with unreachable direct port:
    // Actually "bridge.example.test" fails DNS/direct quickly or wait -> let's test direct ECONNREFUSED by using targetHosts?
    // Even better: direct host "127.0.0.1" closedPort would collide with destHost "127.0.0.1" in dedupe,
    // so use "127.0.0.1" + "bridge.example.test" via targetHosts or direct host "127.0.0.1" with targetHosts: ["127.0.0.1", "bridge.example.test"].
    const res = await withSsh(
      {
        host: "127.0.0.1",
        port: closedPort,
        username: "root",
        authMethod: "password",
        passwordEnc: encryptSecret("secret"),
        hostKeySha256: sshSrv.hostKeySha256,
        readyTimeoutMs: 1_200,
      },
      async (conn) => (await sshExecOn(conn, "id")).stdout,
      undefined,
      {
        reuse: false,
        skipUnreachableMark: true,
        socks5Fallback: {
          proxy: { host: "127.0.0.1", port: socks.port },
          targetHosts: ["127.0.0.1", "bridge.example.test"],
          timeoutMs: 2_000,
        },
      },
    );
    expect(res).toBe("VIA_CFG_HOST");
    expect(socks.requests.map((r) => r.destHost)).toEqual(["127.0.0.1", "bridge.example.test"]);

    // When both direct and SOCKS5 fail, skipUnreachableMark:true does NOT poison unreachable cache
    const deadSocksPort = await getUnusedLocalPort();
    await expect(
      withSsh(
        {
          host: "127.0.0.1",
          port: closedPort,
          username: "root",
          authMethod: "password",
          passwordEnc: encryptSecret("secret"),
          hostKeySha256: sshSrv.hostKeySha256,
          readyTimeoutMs: 1_000,
        },
        async () => "never",
        undefined,
        {
          reuse: false,
          skipUnreachableMark: true,
          socks5Fallback: {
            proxy: { host: "127.0.0.1", port: deadSocksPort },
            timeoutMs: 1_000,
          },
        },
      ),
    ).rejects.toThrow(/SOCKS5/);
    expect(isSshHostCachedUnreachable("127.0.0.1", closedPort)).toBe(false);
  });

  it("retries transient direct SSH failure when directRetries is configured without SOCKS5", async () => {
    const { privatePem, sha256Hex } = generateHostKey();
    let connCount = 0;
    const srv = new SshServer({ hostKeys: [privatePem] }, (client) => {
      connCount += 1;
      if (connCount === 1) {
        // Drop first connection before handshake completes (transient failure)
        client.end();
        return;
      }
      client.on("authentication", (ctx) => ctx.accept());
      client.on("ready", () => {
        client.on("session", (accept) => {
          const s = accept();
          s.on("exec", (acceptExec) => {
            const st = acceptExec();
            st.write("RETRY_OK");
            st.exit(0);
            st.end();
          });
        });
      });
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    cleanups.push(() => new Promise<void>((resolve) => srv.close(() => resolve())));
    const addr = srv.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    const result = await withSsh(
      {
        host: "127.0.0.1",
        port,
        username: "root",
        authMethod: "password",
        passwordEnc: encryptSecret("any"),
        hostKeySha256: sha256Hex,
        readyTimeoutMs: 2_000,
      },
      async (conn) => (await sshExecOn(conn, "echo ok")).stdout,
      undefined,
      {
        reuse: false,
        skipUnreachableMark: true,
        directRetries: 1,
      },
    );

    expect(result).toBe("RETRY_OK");
    expect(connCount).toBe(2);
    expect(isSshHostCachedUnreachable("127.0.0.1", port)).toBe(false);
  });

  it("times out direct connection to remote bridge IP quickly and tunnels to 127.0.0.1:<port> via loopback SOCKS5 without retrying wrong password", async () => {
    let passwordAuthAttempts = 0;
    const sshSrv = await startTestSshServer({
      password: "right-password",
      onAuthAttempt: (method) => {
        if (method === "password") passwordAuthAttempts += 1;
      },
      onExec: () => ({ code: 0, stdout: "BRIDGE_OK" }),
    });
    cleanups.push(sshSrv.close);

    const socks = await startTestSocks5Server({
      resolveTarget: (destHost, destPort) => {
        if (destHost === "127.0.0.1" && destPort === sshSrv.port) {
          return { host: "127.0.0.1", port: sshSrv.port };
        }
        return { rejectRep: 0x05 };
      },
    });
    cleanups.push(socks.close);

    // 198.51.100.55 is TEST-NET-2 (blackhole/timeout); readyTimeoutMs=1000 bounds direct hang to ~1s
    const t0 = Date.now();
    const out = await withSsh(
      {
        host: "198.51.100.55",
        port: sshSrv.port,
        username: "root",
        authMethod: "password",
        passwordEnc: encryptSecret("right-password"),
        hostKeySha256: sshSrv.hostKeySha256,
        readyTimeoutMs: 1_000,
      },
      async (conn) => (await sshExecOn(conn, "uname")).stdout,
      undefined,
      {
        reuse: false,
        skipUnreachableMark: true,
        socks5Fallback: { proxy: { host: "127.0.0.1", port: socks.port }, timeoutMs: 3_000 },
      },
    );
    const elapsed = Date.now() - t0;
    expect(out).toBe("BRIDGE_OK");
    expect(elapsed).toBeLessThan(4_500);
    // Automatic target resolution for loopback SOCKS5 + pinned hostKey selects 127.0.0.1:<port>
    expect(socks.requests).toEqual([{ destHost: "127.0.0.1", destPort: sshSrv.port }]);
    expect(isSshHostCachedUnreachable("198.51.100.55", sshSrv.port)).toBe(false);

    // Wrong password over verified SOCKS5 tunnel does NOT retry or fall back to second target
    passwordAuthAttempts = 0;
    const closedPort = await getUnusedLocalPort();
    const socksWrongPass = await startTestSocks5Server({
      resolveTarget: () => ({ host: "127.0.0.1", port: sshSrv.port }),
    });
    cleanups.push(socksWrongPass.close);

    await expect(
      withSsh(
        {
          host: "127.0.0.1",
          port: closedPort,
          username: "root",
          authMethod: "password",
          passwordEnc: encryptSecret("wrong-password"),
          hostKeySha256: sshSrv.hostKeySha256,
          readyTimeoutMs: 1_000,
        },
        async () => "never",
        undefined,
        {
          reuse: false,
          skipUnreachableMark: true,
          socks5Fallback: { proxy: { host: "127.0.0.1", port: socksWrongPass.port }, timeoutMs: 2_000 },
        },
      ),
    ).rejects.toThrow(/authentication methods failed/i);
    expect(passwordAuthAttempts).toBe(1);
    expect(sshSrv.sessionCount()).toBe(2);
    await new Promise((r) => setTimeout(r, 80));
    expect(socksWrongPass.activeClientSockets.size).toBe(0);
  });

  it("completes full SSH + SFTP read/write over SOCKS5 even when SOCKS5 reply and SSH banner arrive coalesced", async () => {
    const sftpFiles = new Map<string, Buffer>([
      [
        ROUTER_VLESS_XRAY_CONFIG_PATH,
        Buffer.from(
          JSON.stringify({
            inbounds: [{ tag: "socks-diag", listen: "127.0.0.1", port: 10991, protocol: "socks" }],
            outbounds: [{ tag: "vless-active", protocol: "vless", settings: { vnext: [] } }],
            routing: { rules: [{ type: "field", inboundTag: ["socks-diag"], outboundTag: "vless-active" }] },
          }),
          "utf8",
        ),
      ],
      [`${ROUTER_VLESS_PKI_DIR}/ca.crt`, Buffer.from("-----BEGIN CERTIFICATE-----\nCA_REAL\n-----END CERTIFICATE-----")],
      [
        `${ROUTER_VLESS_PKI_DIR}/client1.crt`,
        Buffer.from("-----BEGIN CERTIFICATE-----\nC1_REAL\n-----END CERTIFICATE-----"),
      ],
      [
        `${ROUTER_VLESS_PKI_DIR}/client1.key`,
        Buffer.from("-----BEGIN PRIVATE KEY-----\nK1_REAL\n-----END PRIVATE KEY-----"),
      ],
      [
        `${ROUTER_VLESS_PKI_DIR}/ta.key`,
        Buffer.from("-----BEGIN OpenVPN Static key V1-----\nTA_REAL\n-----END OpenVPN Static key V1-----"),
      ],
    ]);

    const sshSrv = await startTestSshServer({
      password: "bridge-password",
      sftpFiles,
      onExec: (cmd) => {
        if (cmd.includes("run -test")) return { code: 0, stdout: "Configuration OK", stderr: "" };
        if (cmd.includes("mv -f") && cmd.includes("config.tmp.json")) {
          const tmp = sftpFiles.get("/etc/xray-router-vless/config.tmp.json");
          const cur = sftpFiles.get(ROUTER_VLESS_XRAY_CONFIG_PATH);
          if (cur) sftpFiles.set("/etc/xray-router-vless/config.bak.json", cur);
          if (tmp) sftpFiles.set(ROUTER_VLESS_XRAY_CONFIG_PATH, tmp);
          sftpFiles.delete("/etc/xray-router-vless/config.tmp.json");
          return { code: 0, stdout: "", stderr: "" };
        }
        if (cmd.includes("--socks5-hostname 127.0.0.1:10991")) {
          return { code: 0, stdout: "PROBE:200 0.142\n", stderr: "" };
        }
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    cleanups.push(sshSrv.close);

    const socks = await startTestSocks5Server({
      coalesceUpstreamBanner: true,
      resolveTarget: (destHost, destPort) => {
        if (destHost === "127.0.0.1" && destPort === closedPort) {
          return { host: "127.0.0.1", port: sshSrv.port };
        }
        return { rejectRep: 0x05 };
      },
    });
    cleanups.push(socks.close);

    const closedPort = await getUnusedLocalPort();
    // 1. Direct SFTP read/write via withSsh + coalesced SOCKS5 reply + SSH banner
    const sftpText = await withSsh(
      {
        host: "127.0.0.1",
        port: closedPort,
        username: "root",
        authMethod: "password",
        passwordEnc: encryptSecret("bridge-password"),
        hostKeySha256: sshSrv.hostKeySha256,
        readyTimeoutMs: 1_500,
      },
      async (conn) => {
        await sshSftpWriteOn(conn, "/tmp/probe.txt", Buffer.from("COALESCED_SFTP_OK", "utf8"));
        return (await sshSftpReadOn(conn, "/tmp/probe.txt")).toString("utf8");
      },
      undefined,
      {
        reuse: false,
        skipUnreachableMark: true,
        socks5Fallback: { proxy: { host: "127.0.0.1", port: socks.port }, timeoutMs: 3_000 },
      },
    );
    expect(sftpText).toBe("COALESCED_SFTP_OK");

    // 2. End-to-end applyRouterVlessAndBuildOvpn over real ssh2.Server + SFTP + exec + KAZAN_PROBE SOCKS5 tunnel
    const prevHost = process.env.KAZAN_PROBE_HOST;
    const prevPort = process.env.KAZAN_PROBE_PORT;
    try {
      process.env.KAZAN_PROBE_HOST = "127.0.0.1";
      process.env.KAZAN_PROBE_PORT = String(socks.port);
      vi.spyOn(cascadeCommon, "resolveCascadeBridgeTarget").mockReturnValue({
        host: "127.0.0.1",
        sshConfig: {
          host: "127.0.0.1",
          port: closedPort,
          username: "root",
          authMethod: "password",
          passwordEnc: encryptSecret("bridge-password"),
          hostKeySha256: sshSrv.hostKeySha256,
        },
        source: "manual",
        serverId: null,
        serverName: "RU-Bridge",
      });

      const res = await applyRouterVlessAndBuildOvpn(
        "vless://00000000-0000-4000-8000-000000000042@198.51.100.140:443?flow=xtls-rprx-vision&type=tcp&security=reality&fp=edge&sni=edge.example.org&pbk=GBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBg&sid=0123456789abcdef#DE",
      );
      expect(res.vlessAddress).toBe("198.51.100.140");
      expect(res.latencyMs).toBe(142);
      expect(res.ovpnContent).toContain("CA_REAL");
      expect(res.ovpnContent).toContain("C1_REAL");
      expect(sftpFiles.get(ROUTER_VLESS_XRAY_CONFIG_PATH)?.toString("utf8")).toContain("198.51.100.140");
    } finally {
      vi.restoreAllMocks();
      if (prevHost === undefined) delete process.env.KAZAN_PROBE_HOST;
      else process.env.KAZAN_PROBE_HOST = prevHost;
      if (prevPort === undefined) delete process.env.KAZAN_PROBE_PORT;
      else process.env.KAZAN_PROBE_PORT = prevPort;
    }

    await new Promise((r) => setTimeout(r, 80));
    expect(socks.activeClientSockets.size).toBe(0);
  });

  it("handles post-handshake socket error before caller attaches listeners and avoids double timeout retry on open tunnel", async () => {
    const socksDrop = await startTestSocks5Server({
      atypMode: "ipv4",
      coalesceBanner: "",
    });
    cleanups.push(socksDrop.close);

    // Emit 'error' immediately after openSocks5TunnelSocket resolves (simulating RST during handoff)
    const sock = await openSocks5TunnelSocket({
      proxyHost: "127.0.0.1",
      proxyPort: socksDrop.port,
      destHost: "127.0.0.1",
      destPort: 22,
      timeoutMs: 1_500,
    });
    expect(() => sock.emit("error", new Error("ECONNRESET during handoff"))).not.toThrow();
    expect(sock.destroyed).toBe(true);

    // Hanging SSH server behind SOCKS5 (accepts TCP via SOCKS5, never sends SSH banner)
    const silentSockets = new Set<net.Socket>();
    const silentTcp = net.createServer((s) => {
      silentSockets.add(s);
      s.on("close", () => silentSockets.delete(s));
      s.on("error", () => {});
      s.resume();
    });
    await new Promise<void>((resolve) => silentTcp.listen(0, "127.0.0.1", () => resolve()));
    cleanups.push(async () => {
      for (const s of silentSockets) {
        try {
          s.destroy();
        } catch {}
      }
      await new Promise<void>((resolve) => silentTcp.close(() => resolve()));
    });
    const silentAddr = silentTcp.address();
    const silentPort = typeof silentAddr === "object" && silentAddr ? silentAddr.port : 0;

    const closedPort = await getUnusedLocalPort();
    const socksSilent = await startTestSocks5Server({
      resolveTarget: () => ({ host: "127.0.0.1", port: silentPort }),
    });
    cleanups.push(socksSilent.close);

    const t0 = Date.now();
    await expect(
      withSsh(
        {
          host: "127.0.0.1",
          port: closedPort,
          username: "root",
          authMethod: "password",
          passwordEnc: encryptSecret("pw"),
          hostKeySha256: "aa".repeat(32),
          readyTimeoutMs: 1_000,
        },
        async () => "never",
        undefined,
        {
          reuse: false,
          skipUnreachableMark: true,
          socks5Fallback: {
            proxy: { host: "127.0.0.1", port: socksSilent.port },
            targetHosts: ["127.0.0.1"],
            timeoutMs: 1_000,
          },
        },
      ),
    ).rejects.toThrow(/Timed out while waiting for handshake/i);
    // Single 1s timeout attempt (not 2x 1s retry)
    expect(Date.now() - t0).toBeLessThan(1_800);
  });
});
