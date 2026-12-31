import { useEffect, useState } from "react";

export type PublicSiteMeta = {
  hasPanelAccessPath: boolean;
  panelDisabled: boolean;
};

const SITE_META_STORAGE_KEY = "vpn_public_site_meta_v2";

function readStoredSiteMeta(): PublicSiteMeta | null {
  try {
    const raw = window.sessionStorage.getItem(SITE_META_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { hasPanelAccessPath?: unknown; panelDisabled?: unknown };
    return {
      hasPanelAccessPath: parsed.hasPanelAccessPath === true,
      panelDisabled: parsed.panelDisabled === true,
    };
  } catch {
    return null;
  }
}

function writeStoredSiteMeta(meta: PublicSiteMeta): void {
  try {
    window.sessionStorage.setItem(SITE_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    /* ignore */
  }
}

let cached: PublicSiteMeta | null = readStoredSiteMeta();
let inflight: Promise<PublicSiteMeta> | null = null;
const listeners = new Set<(meta: PublicSiteMeta) => void>();

function notifyListeners(meta: PublicSiteMeta): void {
  for (const listener of listeners) {
    try {
      listener(meta);
    } catch {
      /* ignore */
    }
  }
}

async function loadPublicSiteMeta(): Promise<PublicSiteMeta> {
  if (cached) return cached;
  if (inflight) return inflight;

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;

  inflight = fetch("/api/public/site-meta", {
    credentials: "same-origin",
    signal: controller?.signal,
  })
    .then(async (res) => {
      if (timer) clearTimeout(timer);
      if (!res.ok) {
        cached = { hasPanelAccessPath: false, panelDisabled: false };
        return cached;
      }
      const data = (await res.json()) as { hasPanelAccessPath?: unknown; panelDisabled?: unknown };
      cached = {
        hasPanelAccessPath: data.hasPanelAccessPath === true,
        panelDisabled: data.panelDisabled === true,
      };
      writeStoredSiteMeta(cached);
      return cached;
    })
    .catch(() => {
      if (timer) clearTimeout(timer);
      cached = { hasPanelAccessPath: false, panelDisabled: false };
      return cached;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function prefetchPublicSiteMeta(): void {
  if (!cached && !inflight) {
    void loadPublicSiteMeta();
  }
}

export async function reloadPublicSiteMeta(): Promise<PublicSiteMeta> {
  cached = null;
  const meta = await loadPublicSiteMeta();
  notifyListeners(meta);
  return meta;
}

export function usePublicSiteMeta(enabled = true): PublicSiteMeta | null {
  const [meta, setMeta] = useState<PublicSiteMeta | null>(() =>
    enabled ? cached : { hasPanelAccessPath: false, panelDisabled: false },
  );

  useEffect(() => {
    if (!enabled) {
      setMeta({ hasPanelAccessPath: false, panelDisabled: false });
      return;
    }

    const onUpdate = (next: PublicSiteMeta) => {
      setMeta(next);
    };
    listeners.add(onUpdate);

    if (cached) {
      setMeta(cached);
    } else {
      let cancelled = false;
      void loadPublicSiteMeta().then((m) => {
        if (!cancelled) setMeta(m);
      });
      return () => {
        cancelled = true;
        listeners.delete(onUpdate);
      };
    }

    return () => {
      listeners.delete(onUpdate);
    };
  }, [enabled]);

  return meta;
}

export function invalidatePublicSiteMetaCache(): void {
  cached = null;
  void reloadPublicSiteMeta();
}
