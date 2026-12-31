/** In-memory pending SSH host-key fingerprints awaiting admin confirm (TOFU). */
const pendingByServerId = new Map<number, string>();

export function setPendingHostKey(serverId: number, sha256Hex: string): void {
  const id = Math.floor(Number(serverId));
  const sha = String(sha256Hex ?? "")
    .trim()
    .toLowerCase();
  if (!Number.isFinite(id) || id <= 0 || sha.length !== 64) return;
  pendingByServerId.set(id, sha);
}

export function getPendingHostKey(serverId: number): string | null {
  const id = Math.floor(Number(serverId));
  if (!Number.isFinite(id) || id <= 0) return null;
  return pendingByServerId.get(id) ?? null;
}

export function clearPendingHostKey(serverId: number): void {
  const id = Math.floor(Number(serverId));
  if (!Number.isFinite(id) || id <= 0) return;
  pendingByServerId.delete(id);
}

/** Snapshot of all pending fingerprints (for bulk confirm UI). */
export function listPendingHostKeys(): { serverId: number; sha256: string }[] {
  return [...pendingByServerId.entries()].map(([serverId, sha256]) => ({ serverId, sha256 }));
}

export function resetPendingHostKeysForTests(): void {
  pendingByServerId.clear();
}
