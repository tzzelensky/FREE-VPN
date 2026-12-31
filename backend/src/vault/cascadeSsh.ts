import {
  resolveKazanSocksProxy,
  withSsh,
  type SshCallOptions,
  type SshConfig,
} from "../ssh.js";

export function buildCascadeSshOptions(cfg: SshConfig): {
  sshConfig: SshConfig;
  callOptions: SshCallOptions;
} {
  const socksProxy = resolveKazanSocksProxy();
  const directTimeoutMs = socksProxy
    ? Math.min(cfg.readyTimeoutMs ?? 12_000, 10_000)
    : (cfg.readyTimeoutMs ?? 25_000);
  const sshConfig: SshConfig = {
    ...cfg,
    readyTimeoutMs: directTimeoutMs,
  };
  const callOptions: SshCallOptions = {
    reuse: false,
    ...(socksProxy
      ? {
          socks5Fallback: {
            proxy: socksProxy,
            timeoutMs: 15_000,
          },
        }
      : {}),
  };
  return { sshConfig, callOptions };
}

export async function withCascadeSshRetry<T>(
  cfg: SshConfig,
  fn: (conn: Parameters<Parameters<typeof withSsh>[1]>[0]) => Promise<T>,
  pushLog: (msg: string) => void,
): Promise<T> {
  const { sshConfig, callOptions } = buildCascadeSshOptions(cfg);
  try {
    return await withSsh(sshConfig, fn, pushLog, callOptions);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/timed out while waiting for handshake|ECONNRESET|ETIMEDOUT|Channel open failure/i.test(msg)) {
      pushLog(`Временный сбой SSH-сессии (${msg}), повторяем подключение…`);
      await new Promise((r) => setTimeout(r, 1500));
      return await withSsh(sshConfig, fn, pushLog, callOptions);
    }
    throw err;
  }
}
