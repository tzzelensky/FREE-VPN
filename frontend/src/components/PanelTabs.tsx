import type { ReactNode } from "react";

export type PanelTabItem<T extends string> = {
  id: T;
  label: string;
};

type PanelTabsProps<T extends string> = {
  tabs: PanelTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  actions?: ReactNode;
  className?: string;
};

export default function PanelTabs<T extends string>({
  tabs,
  value,
  onChange,
  actions,
  className,
}: PanelTabsProps<T>) {
  return (
    <section
      className={`panel referral-tabs-bar panel-tabs-bar${actions ? " panel-tabs-bar--with-actions" : ""}${className ? ` ${className}` : ""}`}
    >
      <div className="referral-main-tabs panel-tabs" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={value === tab.id}
            className={value === tab.id ? "active" : ""}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {actions ? <div className="panel-tabs-actions">{actions}</div> : null}
    </section>
  );
}
