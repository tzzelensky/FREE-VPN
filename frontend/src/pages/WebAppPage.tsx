import { useMemo } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import PageSectionHero from "../components/PageSectionHero";
import PanelTabs from "../components/PanelTabs";
import DailyGiftPage from "./DailyGiftPage";
import RouletteGamePage from "./RouletteGamePage";
import WebAppBannersPanel from "./WebAppBannersPanel";

type HubTab = "banners" | "daily_gift" | "roulette";

const HUB_TABS: Array<{ id: HubTab; label: string; path: string }> = [
  { id: "banners", label: "Баннеры", path: "/webapp/banners" },
  { id: "daily_gift", label: "Ежедневный подарок", path: "/webapp/daily-gift" },
  { id: "roulette", label: "Рулетка", path: "/webapp/roulette" },
];

function hubTabFromPath(pathname: string): HubTab {
  if (pathname.startsWith("/webapp/roulette")) return "roulette";
  if (pathname.startsWith("/webapp/daily-gift")) return "daily_gift";
  return "banners";
}

export default function WebAppPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const hubTab = hubTabFromPath(location.pathname);

  const tabs = useMemo(() => HUB_TABS.map(({ id, label }) => ({ id, label })), []);

  return (
    <>
      <PageSectionHero
        title="Web-приложение"
        helpCards={[
          {
            kicker: "Баннеры",
            title: "Главная Mini App",
            text: "До 5 PNG/JPEG, карусель 10 с, клик — экран WebApp или внешняя ссылка.",
          },
          {
            kicker: "Подарок",
            title: "Ежедневный подарок",
            text: "Настройки наград и напоминаний. В Mini App блок на вкладке «Активности».",
          },
          {
            kicker: "Игра",
            title: "Рулетка",
            text: "Призы, билеты и отчёты. Вход из вкладки «Активности» в WebApp.",
          },
        ]}
      />

      <PanelTabs
        tabs={tabs}
        value={hubTab}
        onChange={(next) => {
          const target = HUB_TABS.find((t) => t.id === next)?.path ?? "/webapp/banners";
          if (next === "roulette") {
            navigate({ pathname: "/webapp/roulette/roulette", search: location.search });
          } else {
            navigate({ pathname: target, search: location.search });
          }
        }}
      />

      {hubTab === "banners" ? <WebAppBannersPanel /> : null}
      {hubTab === "daily_gift" ? <DailyGiftPage embedded /> : null}
      {hubTab === "roulette" ? (
        <RouletteGamePage embedded basePath="/webapp/roulette" />
      ) : null}
    </>
  );
}

/** Редирект со старых путей раздела. */
export function WebAppLegacyRedirect({ to }: { to: string }) {
  const location = useLocation();
  return <Navigate to={{ pathname: to, search: location.search }} replace />;
}
