import type { PanelSettings } from "../../../panelSettingsTypes";
import { PANEL_HINTS } from "../../../panelSettingsHints";
import {
  settingDomId,
  type SettingsCollapsibleCard,
} from "../../../panelSettingsSearchCatalog";
import SettingsToggleRow from "../../SettingsToggleRow";
import VpnDisplaySettingsPanel from "../../VpnDisplaySettingsPanel";
import SettingsCard from "../SettingsCard";
import { useSettingsSearchHighlight } from "../useSettingsSearchHighlight";
import type { PatchDraft } from "../types";
import { useAdminI18n } from "../../../i18n/adminI18n";

export default function NavVpnTab({
  draft,
  patchDraft,
  focusSettingId = null,
}: {
  draft: PanelSettings;
  patchDraft: PatchDraft;
  focusSettingId?: string | null;
  focusCard?: SettingsCollapsibleCard | null;
}) {
  const { t } = useAdminI18n();
  useSettingsSearchHighlight(focusSettingId);

  return (
    <div
      className="panel-settings-tab-content panel-settings-tab-content--animate"
      id={focusSettingId === "tab-navVpn" ? settingDomId("tab-navVpn") : undefined}
    >
      <SettingsCard title={t("Настройка протоколов")} sub="VLESS, Hysteria 2">
        <div className="settings-toggle-list">
          <SettingsToggleRow
            settingId="advancedProtocolSettings"
            label="Расширенная настройка протоколов (VLESS, Hy2)"
            hint={PANEL_HINTS.advancedProtocolSettings}
            on={Boolean(draft.ui.advancedProtocolSettings)}
            onToggle={() =>
              patchDraft((d) => ({
                ...d,
                ui: {
                  ...d.ui,
                  advancedProtocolSettings: !d.ui.advancedProtocolSettings,
                },
                admin: {
                  ...d.admin,
                  advancedProtocolSettings: !d.ui.advancedProtocolSettings,
                },
              }))
            }
          />
        </div>
      </SettingsCard>

      <SettingsCard title={t("Отображение VPN")} sub={t("Порядок серверов в клиенте")}>
        <div id={settingDomId("vpnDisplayIntro")}>
          <VpnDisplaySettingsPanel
            entryOrder={draft.vpnDisplay?.entryOrder ?? []}
            onEntryOrderChange={(keys) =>
              patchDraft((d) => ({
                ...d,
                vpnDisplay: {
                  serverOrder: keys
                    .map((k) => /^vless:(\d+)$/.exec(k))
                    .filter(Boolean)
                    .map((m) => Number(m![1])),
                  entryOrder: keys,
                },
              }))
            }
          />
        </div>
      </SettingsCard>
    </div>
  );
}
