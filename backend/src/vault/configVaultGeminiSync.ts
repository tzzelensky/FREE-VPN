import { checkGeminiAccessForKey, formatKeyNameWithAi } from "../configVaultGeminiChecker.js";
import { maskProxyUri, setProxyUriRemark } from "../configVaultUri.js";
import { mutateVault, readVault } from "./configVaultStore.js";

export type GeminiSyncProgress = {
  running: boolean;
  done: number;
  total: number;
  updated: number;
};

let geminiSyncState: GeminiSyncProgress = { running: false, done: 0, total: 0, updated: 0 };

export function getGeminiSyncProgress(): GeminiSyncProgress {
  return { ...geminiSyncState };
}

export function startConfigVaultGeminiSync(): { started: boolean; already_running: boolean; total: number } {
  if (geminiSyncState.running) {
    return { started: false, already_running: true, total: geminiSyncState.total };
  }
  const keys = [...readVault().keys].sort((a, b) => b.id - a.id);
  void syncConfigVaultGeminiTags();
  return { started: true, already_running: false, total: keys.length };
}

/**
 * Синхронизирует пометку +AI для всех доступных узлов хранилища.
 */
export async function syncConfigVaultGeminiTags(): Promise<{ updated: number }> {
  let updated = 0;
  const keys = [...readVault().keys].sort((a, b) => b.id - a.id);
  geminiSyncState = { running: true, done: 0, total: keys.length, updated: 0 };
  // Параллелизм: каждый ключ поднимает свой xray-туннель, поэтому держим
  // умеренную конкурентность — x4 ускоряет прогон без флуда на сервере.
  const CONCURRENCY = 4;
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const i = cursor++;
      if (i >= keys.length) return;
      const k = keys[i]!;
      geminiSyncState.done += 1;
      // Проверяем все доступные ключи — реальный egress определяет только проба,
      // имя/флаг страны могут врать (например 🇷🇺-метка при выходе через NL).
      const geminiOk =
        k.last_check_status === "available" ? await checkGeminiAccessForKey(k) : false;
      const targetName = formatKeyNameWithAi(k.name, geminiOk);
      if (k.gemini_available !== geminiOk || k.name !== targetName) {
        mutateVault((v) => {
          const idx = v.keys.findIndex((x) => x.id === k.id);
          if (idx >= 0) {
            const cur = v.keys[idx]!;
            const name = targetName;
            const raw_uri = setProxyUriRemark(cur.raw_uri, name) ?? cur.raw_uri;
            v.keys[idx] = {
              ...cur,
              name,
              raw_uri,
              masked_uri: maskProxyUri(raw_uri),
              gemini_available: geminiOk,
              updated_at: new Date().toISOString(),
            };
            updated++;
          }
        });
      }
      geminiSyncState.updated = updated;
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, keys.length) }, worker));
  } finally {
    geminiSyncState.running = false;
  }
  return { updated };
}
