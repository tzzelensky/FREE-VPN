import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  defaultTestFeedbackConfig,
  normalizeTestFeedbackConfig,
  normalizeTestFeedbackEvent,
  type TestFeedbackConfig,
  type TestFeedbackEventRow,
  type TestFeedbackStoreFile,
} from "./testFeedbackTypes.js";
import { SplitStore } from "./splitStore.js";

const dataPath = resolveDataPath();

function storePath(): string {
  return process.env.TEST_FEEDBACK_STORE_PATH ?? path.join(path.dirname(dataPath), "test_feedback_store.json");
}

function parseFile(raw: Record<string, unknown> | null): TestFeedbackStoreFile {
  if (!raw) return { settings: defaultTestFeedbackConfig(), events: [] };
  const parsed = raw as Partial<TestFeedbackStoreFile>;
  const events: TestFeedbackEventRow[] = [];
  if (Array.isArray(parsed.events)) {
    for (const e of parsed.events) {
      const n = normalizeTestFeedbackEvent(e);
      if (n) events.push(n);
    }
  }
  return {
    settings: normalizeTestFeedbackConfig(parsed.settings),
    events,
  };
}

const split = new SplitStore<TestFeedbackStoreFile>({
  doc: "test_feedback_store",
  filePath: storePath,
  parse: parseFile,
});

function readFile(): TestFeedbackStoreFile {
  return split.read();
}

function writeFile(data: TestFeedbackStoreFile): void {
  split.write(data);
}

function mutate(fn: (store: TestFeedbackStoreFile) => void): void {
  const store = readFile();
  fn(store);
  writeFile(store);
}

export function getTestFeedbackSettings(): TestFeedbackConfig {
  return readFile().settings;
}

export function setTestFeedbackSettings(patch: Partial<TestFeedbackConfig>): TestFeedbackConfig {
  let next = defaultTestFeedbackConfig();
  mutate((store) => {
    next = normalizeTestFeedbackConfig({ ...store.settings, ...patch });
    store.settings = next;
  });
  return next;
}

export type ListTestFeedbackEventsOpts = {
  limit?: number;
  offset?: number;
  /** Search name / tg id / user id */
  q?: string;
  /** all | rated | unrated */
  rating?: "all" | "rated" | "unrated";
};

export type ListTestFeedbackEventsResult = {
  events: TestFeedbackEventRow[];
  total: number;
  limit: number;
  offset: number;
};

export function listTestFeedbackEvents(
  opts: ListTestFeedbackEventsOpts = {},
): ListTestFeedbackEventsResult {
  const limit = Math.max(1, Math.min(5000, Math.floor(Number(opts.limit) || 500)));
  const offset = Math.max(0, Math.floor(Number(opts.offset) || 0));
  const q = String(opts.q ?? "")
    .trim()
    .toLowerCase();
  const rating = opts.rating === "rated" || opts.rating === "unrated" ? opts.rating : "all";

  let rows = [...readFile().events].sort((a, b) => {
    const ta = Date.parse(a.rated_at || a.survey_sent_at || "") || 0;
    const tb = Date.parse(b.rated_at || b.survey_sent_at || "") || 0;
    return tb - ta || b.user_id - a.user_id;
  });

  if (rating === "rated") {
    rows = rows.filter((e) => e.rating != null);
  } else if (rating === "unrated") {
    rows = rows.filter((e) => e.rating == null);
  }

  if (q) {
    rows = rows.filter((e) => {
      const name = (e.user_name || "").toLowerCase();
      const tg = (e.tg_id || "").toLowerCase();
      const id = String(e.user_id);
      return name.includes(q) || tg.includes(q) || id.includes(q);
    });
  }

  const total = rows.length;
  const events = rows.slice(offset, offset + limit);
  return { events, total, limit, offset };
}

export function listAllTestFeedbackEvents(): TestFeedbackEventRow[] {
  return [...readFile().events];
}

export function getTestFeedbackEvent(id: string): TestFeedbackEventRow | undefined {
  const key = String(id ?? "").trim();
  if (!key) return undefined;
  return readFile().events.find((e) => e.id === key);
}

export function findTestFeedbackEventByUserExpiry(userId: number, expiryTime: number): TestFeedbackEventRow | undefined {
  const uid = Math.floor(Number(userId));
  const exp = Math.floor(Number(expiryTime) || 0);
  return readFile().events.find((e) => e.user_id === uid && e.expiry_time === exp);
}

export function newTestFeedbackEventId(): string {
  return randomUUID().replace(/-/g, "");
}

export function upsertTestFeedbackEvent(
  row: Omit<TestFeedbackEventRow, "id"> & { id?: string },
): TestFeedbackEventRow {
  let out: TestFeedbackEventRow = {
    id: row.id?.trim() || newTestFeedbackEventId(),
    user_id: Math.floor(Number(row.user_id)),
    tg_id: String(row.tg_id ?? "").trim(),
    user_name: String(row.user_name ?? "").trim(),
    expiry_time: Math.max(0, Math.floor(Number(row.expiry_time) || 0)),
    survey_sent_at: row.survey_sent_at ?? null,
    survey_send_ok: row.survey_send_ok === true,
    rating: row.rating != null && row.rating >= 1 && row.rating <= 5 ? Math.floor(row.rating) : null,
    rated_at: row.rated_at ?? null,
    follow_up_sent_at: row.follow_up_sent_at ?? null,
    follow_up_send_ok: row.follow_up_send_ok === true,
  };
  mutate((store) => {
    const i = store.events.findIndex((e) => e.id === out.id);
    if (i >= 0) {
      out = { ...store.events[i]!, ...out, id: store.events[i]!.id };
      store.events[i] = out;
    } else {
      const byKey = store.events.findIndex(
        (e) => e.user_id === out.user_id && e.expiry_time === out.expiry_time,
      );
      if (byKey >= 0) {
        out = { ...store.events[byKey]!, ...out, id: store.events[byKey]!.id };
        store.events[byKey] = out;
      } else {
        store.events.push(out);
      }
    }
  });
  return out;
}

export function patchTestFeedbackEvent(
  id: string,
  patch: Partial<Omit<TestFeedbackEventRow, "id" | "user_id" | "expiry_time">>,
): TestFeedbackEventRow | undefined {
  let out: TestFeedbackEventRow | undefined;
  mutate((store) => {
    const i = store.events.findIndex((e) => e.id === id);
    if (i < 0) return;
    const cur = store.events[i]!;
    const rating =
      patch.rating !== undefined
        ? patch.rating != null && patch.rating >= 1 && patch.rating <= 5
          ? Math.floor(patch.rating)
          : null
        : cur.rating;
    out = {
      ...cur,
      ...patch,
      id: cur.id,
      user_id: cur.user_id,
      expiry_time: cur.expiry_time,
      rating,
    };
    store.events[i] = out;
  });
  return out;
}
