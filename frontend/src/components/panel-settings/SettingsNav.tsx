import type { ReactNode } from "react";
import type { SettingsTabId } from "./types";
import { usePanelUpdates } from "../../panelUpdatesContext";
import { useAdminI18n } from "../../i18n/adminI18n";

type NavItemConfig = {
  id: SettingsTabId;
  label: string;
  gradient: string;
  section: "config" | "system";
  icon: ReactNode;
};

const NAV_ITEMS: NavItemConfig[] = [
  {
    id: "brand",
    label: "Бренд",
    gradient: "linear-gradient(135deg, #0071e3, #42a5f5)",
    section: "config",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    ),
  },
  {
    id: "navVpn",
    label: "Протоколы и VPN",
    gradient: "linear-gradient(135deg, #00c0b5, #30b0c7)",
    section: "config",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
      </svg>
    ),
  },
  {
    id: "bot",
    label: "Telegram-бот",
    gradient: "linear-gradient(135deg, #30d158, #34c759)",
    section: "config",
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
        <path d="m22 2-7 20-4-9-9-4Z" />
      </svg>
    ),
  },
  {
    id: "aiAgents",
    label: "ИИ-агенты",
    gradient: "linear-gradient(135deg, #af52de, #bf5af2)",
    section: "config",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2l2.4 7.4h7.6l-6.1 4.5 2.3 7.1-6.2-4.6-6.2 4.6 2.3-7.1-6.1-4.5h7.6z" />
      </svg>
    ),
  },
  {
    id: "appearance",
    label: "Внешний вид",
    gradient: "linear-gradient(135deg, #5856d6, #5e5ce6)",
    section: "system",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
        <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
        <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
        <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
        <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.563-2.512 5.563-5.563C22 6.46 17.5 2 12 2z" />
      </svg>
    ),
  },
  {
    id: "system",
    label: "Система",
    gradient: "linear-gradient(135deg, #ff9500, #ff9f0a)",
    section: "system",
    icon: (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      </svg>
    ),
  },
];

export default function SettingsNav({
  tab,
  onChange,
}: {
  tab: SettingsTabId;
  onChange: (id: SettingsTabId) => void;
}) {
  const { t } = useAdminI18n();
  const { updateAvailable } = usePanelUpdates();

  const configItems = NAV_ITEMS.filter((i) => i.section === "config");
  const systemItems = NAV_ITEMS.filter((i) => i.section === "system");

  const renderNavItem = (item: NavItemConfig) => {
    const active = tab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        className={`apple-nav-item panel-settings-nav__item ${active ? "active" : ""}`}
        aria-current={active ? "page" : undefined}
        onClick={() => onChange(item.id)}
      >
        <div className="squircle-icon" style={{ background: item.gradient }}>
          {item.icon}
        </div>
        <span className="apple-nav-item__label">{t(item.label)}</span>
        {item.id === "system" && updateAvailable ? (
          <span className="admin-notify-dot admin-notify-dot--inline" aria-label={t("Есть обновление")} />
        ) : null}
      </button>
    );
  };

  return (
    <>
      <nav className="macos-sidebar panel-settings-nav" aria-label={t("Разделы настроек")}>
        <div className="sidebar-section-title">{t("Конфигурация")}</div>
        {configItems.map(renderNavItem)}

        <div className="sidebar-section-title" style={{ marginTop: "10px" }}>
          {t("Внешний вид и система")}
        </div>
        {systemItems.map(renderNavItem)}
      </nav>

      <div className="panel-settings-nav-mobile survey-segmented" role="tablist">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            className={`survey-segmented-btn apple-nav-item--mobile ${tab === item.id ? "active" : ""}`}
            aria-selected={tab === item.id}
            onClick={() => onChange(item.id)}
          >
            <div
              className="squircle-icon squircle-icon--mini"
              style={{ background: item.gradient }}
            >
              {item.icon}
            </div>
            <span className="panel-settings-nav__label">{t(item.label)}</span>
            {item.id === "system" && updateAvailable ? (
              <span className="admin-notify-dot admin-notify-dot--inline" aria-label={t("Есть обновление")} />
            ) : null}
          </button>
        ))}
      </div>
    </>
  );
}
