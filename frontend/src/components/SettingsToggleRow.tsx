import type { ReactNode } from "react";
import { SettingHint } from "./SettingHint";
import { settingDomId } from "../panelSettingsSearchCatalog";

type Props = {
  label: string;
  hint: string;
  on: boolean;
  onToggle: () => void;
  settingId?: string;
  extra?: ReactNode;
  disabled?: boolean;
};

export default function SettingsToggleRow({ label, hint, on, onToggle, settingId, extra, disabled }: Props) {
  return (
    <div
      className="settings-toggle-row grouped-row"
      id={settingId ? settingDomId(settingId) : undefined}
    >
      <div className="settings-toggle-row__label row-label-group">
        <span className="settings-toggle-row__text">{label}</span>
        <SettingHint text={hint} />
      </div>
      <div className="settings-toggle-row__right">
        {extra}
        <button
          type="button"
          className={`toggle ios-switch ${on ? "on" : ""}`}
          aria-label={label}
          aria-pressed={on}
          disabled={disabled}
          onClick={onToggle}
        />
      </div>
    </div>
  );
}
