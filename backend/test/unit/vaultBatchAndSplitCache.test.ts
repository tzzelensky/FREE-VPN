import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as docStorage from "../../src/documentStorage.js";
import { SplitStore } from "../../src/splitStore.js";
import {
  readVault,
  mutateVault,
  runConfigVaultBatchAsync,
  resetConfigVaultCacheForTests,
} from "../../src/vault/configVaultStore.js";

describe("Vault batch persistence & SplitStore mysql cache", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetConfigVaultCacheForTests();
  });

  it("runConfigVaultBatchAsync coalesces N mutateVault calls into a single async write", async () => {
    resetConfigVaultCacheForTests();
    const syncSpy = vi.spyOn(docStorage, "writeDocumentText");
    const asyncSpy = vi.spyOn(docStorage, "writeDocumentTextAsync");

    await runConfigVaultBatchAsync(() => {
      for (let i = 0; i < 25; i += 1) {
        mutateVault((v) => {
          v.next_key_id = 100 + i;
        });
      }
    });

    expect(syncSpy).not.toHaveBeenCalled();
    expect(asyncSpy).toHaveBeenCalledTimes(1);
    expect(readVault().next_key_id).toBe(124);
  });

  it("SplitStore.read caches parsed output in mysql mode and invalidates on write", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "split-cache-test-"));
    const fp = path.join(tmpDir, "sample.json");
    try {
      vi.spyOn(docStorage, "storageMode").mockReturnValue("mysql");
      let currentText: string | null = JSON.stringify({ count: 1 });
      vi.spyOn(docStorage, "readDocumentText").mockImplementation(() => currentText);
      vi.spyOn(docStorage, "writeDocumentText").mockImplementation((_name, _fp, text) => {
        currentText = text;
      });

      const parse = vi.fn((raw: Record<string, unknown> | null) => ({
        count: Number(raw?.count ?? 0),
      }));
      const store = new SplitStore<{ count: number }>({
        doc: "sample",
        filePath: () => fp,
        parse,
        compact: true,
      });

      expect(store.read()).toEqual({ count: 1 });
      expect(store.read()).toEqual({ count: 1 });
      expect(store.read()).toEqual({ count: 1 });
      expect(parse).toHaveBeenCalledTimes(1);

      store.write({ count: 2 });
      expect(currentText).toBe('{"count":2}');
      expect(store.read()).toEqual({ count: 2 });
      // write() primed mysqlCache so read() does not re-parse
      expect(parse).toHaveBeenCalledTimes(1);

      // External update changes underlying text reference -> re-parses once
      currentText = JSON.stringify({ count: 3 });
      expect(store.read()).toEqual({ count: 3 });
      expect(store.read()).toEqual({ count: 3 });
      expect(parse).toHaveBeenCalledTimes(2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
