import fs from "node:fs";
import { readDocumentText, storageMode, writeDocumentText, writeDocumentTextAsync } from "./documentStorage.js";

type Row = Record<string, unknown>;

export type SplitStoreOptions<S> = {
  doc: string;
  filePath: () => string;
  parse: (raw: Row | null) => S;
  shared?: boolean;
  omit?: () => string[];
  /** Компактный JSON без отступов — ускоряет сериализацию/парсинг и уменьшает объём больших сторов (~35-40%). */
  compact?: boolean;
};

function fileStatSignature(filePath: string): string {
  if (storageMode() === "mysql") return "mysql";
  const st = fs.statSync(filePath, { throwIfNoEntry: false });
  if (!st) return "missing";
  return `${st.ino}:${st.size}:${st.mtimeMs}`;
}

/** Документ целиком через documentStorage (json-файл или MySQL documents). */
export class SplitStore<S extends object> {
  private cache: S | null = null;
  private statCache: { filePath: string; sig: string; data: S } | null = null;
  private mysqlCache: { text: string | null; data: S } | null = null;
  private writeSeq = 0;

  constructor(readonly opts: SplitStoreOptions<S>) {}

  private parseText(text: string | null): S {
    if (text == null) return this.opts.parse(null);
    const raw = JSON.parse(text) as Row;
    return this.opts.parse(raw && typeof raw === "object" ? raw : null);
  }

  readDocument(): S {
    return this.parseText(readDocumentText(this.opts.doc, this.opts.filePath()));
  }

  private omitted(): Set<string> {
    return new Set(this.opts.omit?.() ?? []);
  }

  private serializeDocument(s: S): string {
    const omit = this.omitted();
    const body = omit.size > 0 ? Object.fromEntries(Object.entries(s as Row).filter(([k]) => !omit.has(k))) : s;
    return this.opts.compact ? JSON.stringify(body) : JSON.stringify(body, null, 2);
  }

  read(): S {
    if (this.opts.shared) {
      if (!this.cache) this.cache = this.readDocument();
      return this.cache;
    }
    if (storageMode() !== "mysql") {
      const fp = this.opts.filePath();
      const sig = fileStatSignature(fp);
      if (this.statCache && this.statCache.filePath === fp && this.statCache.sig === sig) {
        return this.statCache.data;
      }
      const doc = this.readDocument();
      this.statCache = { filePath: fp, sig: fileStatSignature(fp), data: doc };
      return doc;
    }
    const text = readDocumentText(this.opts.doc, this.opts.filePath());
    if (this.mysqlCache && this.mysqlCache.text === text) {
      return this.mysqlCache.data;
    }
    const data = this.parseText(text);
    this.mysqlCache = { text, data };
    return data;
  }

  write(next: S): void {
    this.writeSeq += 1;
    const text = this.serializeDocument(next);
    writeDocumentText(this.opts.doc, this.opts.filePath(), text);
    this.cache = this.opts.shared ? next : null;
    if (storageMode() !== "mysql") {
      const fp = this.opts.filePath();
      this.statCache = { filePath: fp, sig: fileStatSignature(fp), data: next };
      this.mysqlCache = null;
    } else {
      this.mysqlCache = { text, data: next };
    }
  }

  writeAsync(next: S): Promise<void> {
    const seq = ++this.writeSeq;
    const text = this.serializeDocument(next);
    this.cache = this.opts.shared ? next : null;
    this.statCache = null;
    if (storageMode() === "mysql") {
      this.mysqlCache = { text, data: next };
    } else {
      this.mysqlCache = null;
    }
    return writeDocumentTextAsync(this.opts.doc, this.opts.filePath(), text).then(() => {
      if (this.writeSeq === seq && storageMode() !== "mysql") {
        const fp = this.opts.filePath();
        this.statCache = { filePath: fp, sig: fileStatSignature(fp), data: next };
      }
    });
  }

  mutate<T>(fn: (s: S) => T): T {
    const draft = structuredClone(this.read());
    const out = fn(draft);
    this.write(draft);
    return out;
  }

  /** Прямая запись поля (редко); пишет весь документ с обновлённым полем. */
  writeSetting(field: string, value: unknown): void {
    const s = this.readDocument() as Row;
    s[field] = value;
    this.write(s as S);
  }

  reset(): void {
    this.writeSeq += 1;
    this.cache = null;
    this.statCache = null;
    this.mysqlCache = null;
  }

  /** Только для PANEL_TEST_HOOKS — сброс кеша. */
  clearForTests(): void {
    this.reset();
  }
}
