import { useEffect, useRef } from "react";
import RouletteGame from "../../components/RouletteGame";
import { loadMySubRouletteHistory, loadMySubWebAppProfile } from "../../api";
import Card from "../components/Card";
import type { MySubWebAppController } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = { ctrl: MySubWebAppController };

export default function GameTabNew({ ctrl }: Props) {
  const { t } = useWebAppI18n();
  const historyFetchedRef = useRef(false);
  const {
    data,
    initData,
    setData,
    setTab,
    gameVisible,
    activeGame,
  } = ctrl;

  useEffect(() => {
    if (!initData || activeGame !== "roulette" || !data.roulette || historyFetchedRef.current) return;
    historyFetchedRef.current = true;
    let cancelled = false;
    void loadMySubRouletteHistory(initData)
      .then((hist) => {
        if (cancelled) return;
        setData((prev) => {
          if (!prev?.roulette) return prev;
          return {
            ...prev,
            roulette: {
              ...prev.roulette,
              history: hist.history,
              ticket_purchase_history: hist.ticket_purchase_history,
            },
          };
        });
      })
      .catch(() => {
        historyFetchedRef.current = false;
      });
    return () => {
      cancelled = true;
    };
  }, [activeGame, data.roulette, initData, setData]);

  if (!gameVisible) {
    return (
      <Card>
        <p className="mn-empty">{t("Игра сейчас недоступна.")}</p>
      </Card>
    );
  }

  if (activeGame === "roulette" && data.roulette) {
    return (
      <div className="mn-game-wrap">
        <RouletteGame
          initData={initData}
          theme={ctrl.theme}
          previewMode={ctrl.previewMode === true}
          subscriptions={data.subscriptions.map((s) => ({
            id: s.id,
            name: s.name,
            tickets: s.tickets ?? 0,
            total_gb: s.total_gb,
            expiry_time: s.expiry_time,
            gb_piggy: s.gb_piggy ?? null,
            stats: {
              remaining_days: s.stats.remaining_days,
              remaining_gb: s.stats.remaining_gb ?? null,
              unlimited_traffic: s.stats.unlimited_traffic,
              unlimited_time: s.stats.unlimited_time,
            },
          }))}
          ticketsPerPurchase={data.roulette.tickets_per_purchase ?? data.tickets_per_purchase ?? 1}
          prizes={data.roulette.prizes ?? []}
          uiMode={data.roulette.ui_mode === "case" ? "case" : "wheel"}
          ticketShop={data.roulette.ticket_shop}
          history={data.roulette.history ?? []}
          ticketPurchaseHistory={data.roulette.ticket_purchase_history ?? []}
          onSubscriptionUpdate={(subId, patch) =>
            setData((prev) => {
              if (!prev) return prev;
              const subs = prev.subscriptions.map((s) =>
                s.id !== subId
                  ? s
                  : {
                      ...s,
                      ...(patch.tickets != null ? { tickets: patch.tickets } : {}),
                      ...(patch.gb_piggy !== undefined ? { gb_piggy: patch.gb_piggy } : {}),
                      ...(patch.remaining_days !== undefined || patch.remaining_gb !== undefined
                        ? {
                            stats: {
                              ...s.stats,
                              ...(patch.remaining_days !== undefined
                                ? { remaining_days: patch.remaining_days }
                                : {}),
                              ...(patch.remaining_gb !== undefined
                                ? { remaining_gb: patch.remaining_gb }
                                : {}),
                            },
                          }
                        : {}),
                    },
              );
              const totalTickets = subs.reduce((sum, s) => sum + (s.tickets ?? 0), 0);
              return {
                ...prev,
                subscriptions: subs,
                roulette: prev.roulette ? { ...prev.roulette, tickets: totalTickets } : prev.roulette,
              };
            })
          }
          onBuyClick={() => setTab("subscription")}
          onRefreshProfile={() => {
            if (!initData) return;
            void loadMySubWebAppProfile(initData).then(setData).catch(() => {});
          }}
        />
      </div>
    );
  }

  return (
    <Card>
      <p className="mn-empty">Игра сейчас недоступна.</p>
    </Card>
  );
}
