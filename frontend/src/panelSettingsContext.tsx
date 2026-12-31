import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { applyPanelUiSettings } from "./applyPanelUi";
import { fetchPanelSettings, patchPanelSettings, type PanelSettingsPatchPayload } from "./api";
import { PANEL_NAV_SECTIONS } from "./panelNavUtils";
import type { PanelSettings, PanelSettingsResponse, PanelSectionMeta } from "./panelSettingsTypes";

type PanelSettingsContextValue = {
  loaded: boolean;
  settings: PanelSettings | null;
  meta: PanelSectionMeta[];
  telegram: PanelSettingsResponse["telegram"] | null;
  deepseek: PanelSettingsResponse["deepseek"] | null;
  usersDayminusApiKeyConfigured: boolean;
  usersDayminusApiKeyMasked: string;
  avatarUrl: string | null;
  refresh: () => Promise<void>;
  applyPatch: (payload: PanelSettingsPatchPayload) => Promise<PanelSettingsResponse>;
  confirmDangerous: (message: string) => boolean;
  maskSecret: (value: string) => string;
};

const PanelSettingsContext = createContext<PanelSettingsContextValue | null>(null);

export function PanelSettingsProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [loaded, setLoaded] = useState(!enabled);
  const [data, setData] = useState<PanelSettingsResponse | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setLoaded(true);
      return;
    }
    try {
      const r = await fetchPanelSettings();
      setData((prev) => {
        if (
          prev &&
          prev.settings.updatedAt === r.settings.updatedAt &&
          prev.settings.panel.avatarPath === r.settings.panel.avatarPath &&
          prev.avatarUrl === r.avatarUrl
        ) {
          return prev;
        }
        return r;
      });
      applyPanelUiSettings(r.settings);
    } catch {
      setData(null);
    } finally {
      setLoaded(true);
    }
  }, [enabled]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const applyPatch = useCallback(async (payload: PanelSettingsPatchPayload) => {
    const r = await patchPanelSettings(payload);
    setData(r);
    applyPanelUiSettings(r.settings);
    return r;
  }, []);

  const value = useMemo<PanelSettingsContextValue>(() => {
    const settings = data?.settings ?? null;
    const meta = data?.meta.sections?.length ? data.meta.sections : PANEL_NAV_SECTIONS;

    return {
      loaded,
      settings,
      meta,
      telegram: data?.telegram ?? null,
      deepseek: data?.deepseek ?? null,
      usersDayminusApiKeyConfigured: data?.usersDayminusApiKeyConfigured === true,
      usersDayminusApiKeyMasked: data?.usersDayminusApiKeyMasked ?? "",
      avatarUrl: data?.avatarUrl ?? null,
      refresh,
      applyPatch,
      confirmDangerous: (message: string) => {
        if (!settings?.security.confirmDangerousActions) return true;
        return window.confirm(message);
      },
      maskSecret: (value: string) => {
        const v = String(value ?? "").trim();
        if (!settings?.security.maskSecrets || !v) return v;
        if (v.length <= 8) return "••••••••";
        return `${"•".repeat(8)}${v.slice(-4)}`;
      },
    };
  }, [loaded, data, refresh, applyPatch]);

  return <PanelSettingsContext.Provider value={value}>{children}</PanelSettingsContext.Provider>;
}

export function usePanelSettings(): PanelSettingsContextValue {
  const ctx = useContext(PanelSettingsContext);
  if (!ctx) {
    return {
      loaded: true,
      settings: null,
      meta: [],
      telegram: null,
      deepseek: null,
      usersDayminusApiKeyConfigured: false,
      usersDayminusApiKeyMasked: "",
      avatarUrl: null,
      refresh: async () => {},
      applyPatch: async () => {
        throw new Error("no_provider");
      },
      confirmDangerous: (m) => window.confirm(m),
      maskSecret: (v) => v,
    };
  }
  return ctx;
}
