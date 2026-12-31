import { type ReactNode } from "react";
import { restartOnboarding } from "../components/WebAppOnboarding";
import type { MySubWebAppController } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = { ctrl: MySubWebAppController };

type Tile = {
  id: string;
  title: string;
  tone: "accent" | "blue" | "violet" | "emerald" | "slate";
  wide?: boolean;
  locked?: boolean;
  icon: ReactNode;
  onClick: () => void;
};

function IconFriends() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="15" r="7" />
      <circle cx="11" cy="24" r="5.5" />
      <circle cx="37" cy="24" r="5.5" />
      <path d="M12 40c0-6 5.4-10.5 12-10.5S36 34 36 40" />
    </svg>
  );
}

function IconLock() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function IconTour() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="16" />
      <path d="M24 16v10M24 32.5v.5" />
    </svg>
  );
}

function IconSupport() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path d="M11 26v-3a13 13 0 0 1 26 0v3" />
      <rect x="7" y="25" width="7" height="11" rx="3" />
      <rect x="34" y="25" width="7" height="11" rx="3" />
      <path d="M37 36v2a4 4 0 0 1-4 4h-7" />
    </svg>
  );
}

function IconRoulette() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="16" />
      <circle cx="24" cy="24" r="4" />
      <path d="M24 8v8M24 32v8M8 24h8M32 24h8M13 13l6 6M29 29l6 6M35 13l-6 6M19 29l-6 6" />
    </svg>
  );
}

function IconCase() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <rect x="7" y="17" width="34" height="23" rx="3" />
      <path d="M18 17v-3a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v3M7 26h34M21 26h6v5h-6z" />
    </svg>
  );
}

function IconTheme({ dark }: { dark: boolean }) {
  if (dark) {
    return (
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <path d="M28 8a14 14 0 1 0 12 20A12 12 0 0 1 28 8z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="8" />
      <path d="M24 8v4M24 36v4M8 24h4M36 24h4M12.5 12.5l2.8 2.8M32.7 32.7l2.8 2.8M35.5 12.5l-2.8 2.8M15.3 32.7l-2.8 2.8" />
    </svg>
  );
}

export default function MoreTabNew({ ctrl }: Props) {
  const { t } = useWebAppI18n();
  const { data, setTab, theme, applyMySubTheme } = ctrl;

  const tiles: Tile[] = [];

  // Кейсы / Рулетка (игры)
  if (ctrl.gameVisible) {
    const isCase = ctrl.activeGame === "roulette" && data.roulette?.ui_mode === "case";
    const gameTitle = isCase ? t("Кейсы") : t("Рулетка");
    tiles.push({
      id: "game",
      title: gameTitle,
      tone: "emerald",
      icon: isCase ? <IconCase /> : <IconRoulette />,
      onClick: () => setTab("game"),
    });
  }

  // Друзья
  if (data.referral?.enabled) {
    tiles.push({
      id: "friends",
      title: t("Друзья"),
      tone: "accent",
      icon: <IconFriends />,
      onClick: () => setTab("friends"),
    });
  }

  // Строка 2: Поддержка
  if (data.support_appeals?.enabled) {
    tiles.push({
      id: "support",
      title: t("Поддержка"),
      tone: "slate",
      icon: <IconSupport />,
      onClick: () => setTab("support"),
    });
  }

  // Строка 3: Тема и Обучение
  tiles.push({
    id: "theme",
    title: t("Тема"),
    tone: "violet",
    icon: <IconTheme dark={theme === "dark"} />,
    onClick: () => applyMySubTheme(theme === "dark" ? "light" : "dark"),
  });

  tiles.push({
    id: "tour",
    title: t("Обучение"),
    tone: "blue",
    icon: <IconTour />,
    onClick: () => restartOnboarding(data.tg_id),
  });

  return (
    <>
      <div className="mn-more">
        {tiles.map((tile) => (
          <button
            key={tile.id}
            type="button"
            className={`mn-tile mn-tile--${tile.tone}${tile.wide ? " mn-tile--wide" : ""}${tile.locked ? " mn-tile--locked" : ""}`}
            onClick={tile.onClick}
          >
            {tile.locked ? (
              <span className="mn-tile__lock-badge" title={t("Доступно только при активной подписке")} aria-label={t("Заблокировано")}>
                <IconLock />
              </span>
            ) : null}
            <span className="mn-tile__art" aria-hidden>
              {tile.icon}
            </span>
            <span className="mn-tile__title">{tile.title}</span>
          </button>
        ))}
      </div>
    </>
  );
}
