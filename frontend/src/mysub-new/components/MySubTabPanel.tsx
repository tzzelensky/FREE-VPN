import { lazy, memo, Suspense } from "react";
import type { MySubNavTabId, MySubWebAppController } from "../types";
import HomeTabNew from "../tabs/HomeTabNew";

const PayTabNew = lazy(() => import("../tabs/PayTabNew"));
const FriendsTabNew = lazy(() => import("../tabs/FriendsTabNew"));
const ProfileTabNew = lazy(() => import("../tabs/ProfileTabNew"));
const DevicesTabNew = lazy(() => import("../tabs/DevicesTabNew"));
const MoreTabNew = lazy(() => import("../tabs/MoreTabNew"));
const SupportTabNew = lazy(() => import("../tabs/SupportTabNew"));
const GameTabNew = lazy(() => import("../tabs/GameTabNew"));

type Props = {
  id: MySubNavTabId;
  ctrl: MySubWebAppController;
};

function LazyTab({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}

function MySubTabPanel({ id, ctrl }: Props) {
  let content = null as React.ReactNode;
  if (id === "home") content = <HomeTabNew ctrl={ctrl} />;
  else if (id === "subscription")
    content = (
      <LazyTab>
        <PayTabNew ctrl={ctrl} />
      </LazyTab>
    );
  else if (id === "devices")
    content = (
      <LazyTab>
        <DevicesTabNew ctrl={ctrl} />
      </LazyTab>
    );
  else if (id === "more")
    content = (
      <LazyTab>
        <MoreTabNew ctrl={ctrl} />
      </LazyTab>
    );
  else if (id === "support")
    content = (
      <LazyTab>
        <SupportTabNew ctrl={ctrl} />
      </LazyTab>
    );
  else if (id === "friends")
    content = (
      <LazyTab>
        <FriendsTabNew ctrl={ctrl} />
      </LazyTab>
    );
  else if (id === "profile")
    content = (
      <LazyTab>
        <ProfileTabNew ctrl={ctrl} />
      </LazyTab>
    );
  else if (id === "game")
    content = (
      <LazyTab>
        <GameTabNew ctrl={ctrl} />
      </LazyTab>
    );

  return <div className="mn-tab-stack">{content}</div>;
}

export default memo(MySubTabPanel);
