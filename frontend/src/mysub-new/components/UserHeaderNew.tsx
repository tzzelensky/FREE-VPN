import { useState, type CSSProperties } from "react";
import type { MySubProfileDto } from "../../api";
import { useWebAppI18n } from "../../i18n/webappI18n";
import type { NameHoldBinding } from "../useWebAppAdminPanelEntry";
import Badge from "./Badge";

type Props = {
  data: MySubProfileDto;
  subscription: MySubProfileDto["subscriptions"][number] | null;
  onOpenProfile?: () => void;
  adminNameHold?: NameHoldBinding;
};

function subscriptionStatusLabel(
  sub: MySubProfileDto["subscriptions"][number] | null,
  t: (ruText: string, params?: Record<string, string | number>) => string,
): { text: string; tone: "success" | "warning" | "muted" } {
  if (!sub) return { text: t("Подписка не активна"), tone: "warning" };
  if (sub.stats.unlimited_time) return { text: t("Без срока"), tone: "success" };
  if (sub.stats.subscription_active) {
    if (sub.stats.expiry_label) return { text: t("До {date}", { date: sub.stats.expiry_label }), tone: "success" };
    return { text: t("Активна"), tone: "success" };
  }
  return { text: t("Подписка не активна"), tone: "warning" };
}

function AvatarVisual({ data }: { data: MySubProfileDto }) {
  const [broken, setBroken] = useState(false);
  if (data.avatar_url && !broken) {
    return (
      <img
        src={data.avatar_url}
        alt=""
        className="mn-user-header__avatar"
        decoding="async"
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <div className="mn-user-header__avatar mn-user-header__avatar--fallback">
      {(data.name || "U").trim().slice(0, 1).toUpperCase()}
    </div>
  );
}

export default function UserHeaderNew({ data, subscription, onOpenProfile, adminNameHold }: Props) {
  const { t } = useWebAppI18n();
  const status = subscriptionStatusLabel(subscription, t);
  const isInteractive = Boolean(onOpenProfile);

  const holdStyle = adminNameHold
    ? ({ "--mn-hold-ms": `${adminNameHold.durationMs}ms` } as CSSProperties)
    : undefined;

  const metaContent = (
    <div className="mn-user-header__meta">
      <h1 className="mn-user-header__name">{data.name}</h1>
      <div className="mn-user-header__badges">
        <Badge tone={status.tone}>{status.text}</Badge>
      </div>
    </div>
  );

  return (
    <div
      className={`mn-user-header${isInteractive ? " mn-user-header--interactive" : ""}${adminNameHold ? " mn-user-header--holdable" : ""}${adminNameHold?.holding ? " mn-user-header--holding" : ""}`}
      style={holdStyle}
      role={isInteractive ? "region" : undefined}
      aria-label={t("Профиль пользователя")}
      onPointerDown={adminNameHold?.onPointerDown}
      onPointerMove={adminNameHold?.onPointerMove}
      onPointerUp={adminNameHold?.onPointerUp}
      onPointerCancel={adminNameHold?.onPointerCancel}
      onPointerLeave={adminNameHold?.onPointerLeave}
      onContextMenu={adminNameHold?.onContextMenu}
      onClick={() => {
        if (!onOpenProfile) return;
        if (adminNameHold?.consumeSuppressedClick()) return;
        onOpenProfile();
      }}
    >
      {isInteractive ? <span className="mn-user-header__beam-track" aria-hidden="true" /> : null}
      {adminNameHold ? <span className="mn-user-header__hold-fill" aria-hidden="true" /> : null}

      <AvatarVisual key={data.avatar_url || "none"} data={data} />

      {onOpenProfile ? (
        <button
          type="button"
          className="mn-user-header__meta-hit"
          onClick={(e) => {
            e.stopPropagation();
            if (adminNameHold?.consumeSuppressedClick()) return;
            onOpenProfile();
          }}
          aria-label={t("Открыть профиль пользователя")}
        >
          {metaContent}
        </button>
      ) : (
        metaContent
      )}
    </div>
  );
}
