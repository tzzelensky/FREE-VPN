import type { TelegramClient } from "telegram";
import { getActiveBotHunterAccounts } from "./botHunterStore.js";
import type { BotHunterMtprotoAccount } from "./botHunterTypes.js";

const muteAllPromises = new Map<string, Promise<number>>();

/**
 * Переводит ВСЕ диалоги аккаунта в беззвучный режим (silent + muteUntil навсегда).
 * Запускается один раз за процесс для каждого аккаунта; пропускает уже заглушенные диалоги.
 */
export function ensureAllDialogsMuted(
  client: TelegramClient,
  accountKey = "default",
): Promise<number> {
  const existing = muteAllPromises.get(accountKey);
  if (existing) return existing;

  const p = (async () => {
    const { Api } = await import("telegram");
    let muted = 0;
    try {
      const dialogs = await client.getDialogs({ limit: 150 });
      const nowSec = Math.floor(Date.now() / 1000);
      for (const d of dialogs) {
        try {
          const notifySettings = (d.dialog as any)?.notifySettings;
          if (
            notifySettings &&
            (notifySettings.silent || Number(notifySettings.muteUntil) > nowSec + 86400 * 30)
          ) {
            continue;
          }
          const inputPeer = await client.getInputEntity(d.entity as never);
          await client.invoke(
            new Api.account.UpdateNotifySettings({
              peer: new Api.InputNotifyPeer({ peer: inputPeer }),
              settings: new Api.InputPeerNotifySettings({
                silent: true,
                muteUntil: 2147483647,
              }),
            }),
          );
          muted++;
        } catch {
          // отдельный диалог не критичен
        }
        await new Promise((r) => setTimeout(r, 60));
      }
    } catch (e) {
      console.warn("[botHunter] mute-all failed:", e instanceof Error ? e.message : e);
    }
    if (muted > 0) {
      console.log(`[botHunter] muted ${muted} dialogs (${accountKey})`);
    }
    return muted;
  })();
  muteAllPromises.set(accountKey, p);
  p.catch(() => {
    muteAllPromises.delete(accountKey);
  });
  return p;
}

/** Переводит конкретный диалог в беззвучный режим — вызывается для бота и каналов */
export async function muteTelegramDialog(client: TelegramClient, entity: unknown): Promise<void> {
  const { Api } = await import("telegram");
  try {
    const inputPeer = await client.getInputEntity(entity as never);
    await client.invoke(
      new Api.account.UpdateNotifySettings({
        peer: new Api.InputNotifyPeer({ peer: inputPeer }),
        settings: new Api.InputPeerNotifySettings({
          silent: true,
          muteUntil: 2147483647,
        }),
      }),
    );
  } catch (e) {
    console.warn("[botHunter] mute dialog failed:", e instanceof Error ? e.message : e);
  }
}

export type BotDiscoveryResult = {
  usernames: string[];
  queries: string[];
  error?: string;
};

type DiscoveryMock = (
  queries: string[],
  accounts?: BotHunterMtprotoAccount[],
) => Promise<BotDiscoveryResult> | BotDiscoveryResult;
let discoveryMock: DiscoveryMock | null = null;

export function setBotHunterDiscoveryMock(mock: DiscoveryMock | null): void {
  discoveryMock = mock;
}

const BOT_LINK_REGEX = /(?:t\.me\/|@|tg:\/\/resolve\?domain=)([a-zA-Z][a-zA-Z0-9_]{2,30})/gi;
const BOT_USERNAME_REGEX = /bot$/i;
const MAX_DISCOVERED = 60;

function isBotUsername(name: string): boolean {
  return name.length >= 5 && name.length <= 32 && BOT_USERNAME_REGEX.test(name);
}

function extractBotUsernamesFromText(text: string, extraUrls: string[] = []): string[] {
  const found = new Set<string>();
  const haystacks = [text, ...extraUrls];
  for (const hay of haystacks) {
    BOT_LINK_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = BOT_LINK_REGEX.exec(hay)) !== null) {
      const name = m[1]!;
      if (isBotUsername(name)) found.add(name.toLowerCase());
    }
  }
  return [...found];
}

const QUERY_VARIANTS = ["", " бот", " прокси", " подписка", " trial", " ключ", " для сервера"];

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function buildDiscoveryQueries(base: string[]): string[] {
  const out = new Set<string>();
  for (const q of base) {
    out.add(q);
    const variant = QUERY_VARIANTS[Math.floor(Math.random() * QUERY_VARIANTS.length)]!;
    if (variant) out.add(`${q}${variant}`);
  }
  return shuffle([...out]).slice(0, 24);
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function discoverWithAccount(
  account: BotHunterMtprotoAccount,
  accountQueries: string[],
  sharedFound: Set<string>,
  opts?: {
    timeoutMs?: number;
    signal?: AbortSignal;
    getClient?: (acc?: BotHunterMtprotoAccount) => Promise<TelegramClient | null>;
  },
): Promise<void> {
  if (opts?.signal?.aborted) return;
  if (!account.tg_api_id || !account.tg_api_hash || !account.tg_session_string) {
    throw new Error("MTProto сессия не настроена");
  }
  const { TelegramClient, Api } = await import("telegram");
  const { StringSession } = await import("telegram/sessions/index.js");

  let client: TelegramClient | null = null;
  let ownedClient = false;
  if (opts?.getClient) {
    client = await opts.getClient(account);
  }
  if (!client) {
    const session = new StringSession(account.tg_session_string);
    client = new TelegramClient(session, account.tg_api_id, account.tg_api_hash, {
      connectionRetries: 3,
      timeout: Math.floor((opts?.timeoutMs ?? 60_000) / 1000),
    });
    await client.connect();
    ownedClient = true;
  }

  try {
    if (opts?.signal?.aborted) return;
    await Promise.race([
      ensureAllDialogsMuted(client, account.id || "default"),
      abortableSleep(1500, opts?.signal),
    ]);
    for (const q of accountQueries) {
      if (opts?.signal?.aborted || sharedFound.size >= MAX_DISCOVERED) break;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (opts?.signal?.aborted) break;
        try {
          const [contactsSettled, globalSettled] = await Promise.allSettled([
            client.invoke(new Api.contacts.Search({ q, limit: 20 })),
            client.invoke(
              new Api.messages.SearchGlobal({
                q,
                filter: new Api.InputMessagesFilterEmpty(),
                minDate: 0,
                maxDate: 0,
                offsetRate: Math.floor(Math.random() * 90),
                offsetPeer: new Api.InputPeerEmpty(),
                offsetId: 0,
                limit: 50,
              }),
            ),
          ]);

          if (contactsSettled.status === "fulfilled") {
            const contacts = contactsSettled.value as {
              users?: Array<{ bot?: boolean; username?: string }>;
            };
            for (const u of contacts.users ?? []) {
              if (u.bot && u.username) {
                const name = u.username.toLowerCase();
                if (isBotUsername(name)) sharedFound.add(name);
              }
            }
          }

          if (globalSettled.status === "fulfilled") {
            const res = globalSettled.value as {
              messages?: Array<{
                message?: string;
                entities?: Array<{ className?: string; url?: string }>;
              }>;
              users?: Array<{ bot?: boolean; username?: string }>;
            };
            for (const msg of res.messages ?? []) {
              const urls = (msg.entities ?? [])
                .map((e) => (e.className === "MessageEntityTextUrl" ? String(e.url ?? "") : ""))
                .filter(Boolean);
              for (const name of extractBotUsernamesFromText(String(msg.message ?? ""), urls)) {
                sharedFound.add(name);
              }
            }
            for (const u of res.users ?? []) {
              if (u.bot && u.username) {
                const name = u.username.toLowerCase();
                if (isBotUsername(name)) sharedFound.add(name);
              }
            }
          }

          if (contactsSettled.status === "rejected" && globalSettled.status === "rejected") {
            throw globalSettled.reason ?? contactsSettled.reason;
          }
        } catch (e) {
          if (opts?.signal?.aborted) break;
          if (attempt === 0) {
            await abortableSleep(1000, opts?.signal);
            continue;
          }
          console.warn(
            `[botHunter] discover query "${q}" (${account.label}) failed:`,
            e instanceof Error ? e.message : e,
          );
        }
        break;
      }
      if (opts?.signal?.aborted || sharedFound.size >= MAX_DISCOVERED) break;
      await abortableSleep(150, opts?.signal);
    }
  } finally {
    if (ownedClient) {
      await client.disconnect().catch(() => {});
    }
  }
}

export async function discoverVpnBotUsernames(opts?: {
  queries?: string[];
  timeoutMs?: number;
  accounts?: BotHunterMtprotoAccount[];
  signal?: AbortSignal;
  getClient?: (acc?: BotHunterMtprotoAccount) => Promise<TelegramClient | null>;
}): Promise<BotDiscoveryResult> {
  const baseQueries = (opts?.queries ?? []).map((q) => q.trim()).filter(Boolean);
  const queries = buildDiscoveryQueries(baseQueries);
  if (queries.length === 0 || opts?.signal?.aborted) return { usernames: [], queries };

  const activeAccounts =
    opts?.accounts && opts.accounts.length > 0 ? opts.accounts : getActiveBotHunterAccounts();

  if (discoveryMock) {
    const res = await discoveryMock(queries, activeAccounts);
    return { usernames: res.usernames, queries: res.queries ?? queries, error: res.error };
  }

  if (activeAccounts.length === 0) {
    return {
      usernames: [],
      queries,
      error: "MTProto сессия не настроена",
    };
  }

  const found = new Set<string>();
  const buckets: string[][] = activeAccounts.map(() => []);
  queries.forEach((q, idx) => {
    buckets[idx % activeAccounts.length]!.push(q);
  });
  for (let i = 0; i < buckets.length; i++) {
    if (buckets[i]!.length === 0) {
      buckets[i] = [...baseQueries];
    }
  }

  const settled = await Promise.allSettled(
    activeAccounts.map((acc, idx) =>
      discoverWithAccount(acc, buckets[idx]!, found, {
        timeoutMs: opts?.timeoutMs,
        signal: opts?.signal,
        getClient: opts?.getClient,
      }),
    ),
  );

  const allFailed = settled.every((s) => s.status === "rejected");
  if (allFailed) {
    const firstErr = settled.find((s): s is PromiseRejectedResult => s.status === "rejected")?.reason;
    return {
      usernames: [],
      queries,
      error: firstErr instanceof Error ? firstErr.message : String(firstErr ?? "Ошибка MTProto"),
    };
  }

  return { usernames: [...found].slice(0, MAX_DISCOVERED), queries };
}
