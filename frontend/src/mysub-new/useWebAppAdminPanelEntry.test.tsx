// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MySubProfileDto } from "../api";
import UserHeaderNew from "./components/UserHeaderNew";
import {
  ADMIN_HOLD_MS,
  ADMIN_HOLD_VISUAL_DELAY_MS,
  useWebAppAdminPanelEntry,
} from "./useWebAppAdminPanelEntry";

const checkWebAppAdminGateMock = vi.fn();

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    checkWebAppAdminGate: (...args: unknown[]) => checkWebAppAdminGateMock(...args),
  };
});

function makeProfile(name = "Alex Admin"): MySubProfileDto {
  return {
    tg_id: 123,
    name,
    username: "alex",
    avatar_url: null,
    subscriptions: [],
  } as unknown as MySubProfileDto;
}

function Harness({
  initData = "tg_init_data",
  disabled = false,
  onOpenProfile,
}: {
  initData?: string;
  disabled?: boolean;
  onOpenProfile: () => void;
}) {
  const gate = useWebAppAdminPanelEntry(initData, disabled);
  return (
    <div>
      <UserHeaderNew
        data={makeProfile()}
        subscription={null}
        onOpenProfile={onOpenProfile}
        adminNameHold={disabled ? undefined : gate.nameHold}
      />
      <div data-testid="admin-open">{gate.open ? "open" : "closed"}</div>
    </div>
  );
}

describe("useWebAppAdminPanelEntry (5s hold on user header card)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    checkWebAppAdminGateMock.mockReset();
    checkWebAppAdminGateMock.mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("opens profile on quick tap without starting fill animation or admin check", () => {
    const onOpenProfile = vi.fn();
    render(<Harness onOpenProfile={onOpenProfile} />);

    const card = screen.getByRole("region", { name: "Профиль пользователя" });
    fireEvent(card, new MouseEvent("pointerdown", { bubbles: true, clientX: 50, clientY: 20 }));
    act(() => {
      vi.advanceTimersByTime(ADMIN_HOLD_VISUAL_DELAY_MS - 40);
    });
    expect(card.className).not.toContain("mn-user-header--holding");

    fireEvent.pointerUp(card);
    fireEvent.click(card);

    expect(onOpenProfile).toHaveBeenCalledTimes(1);
    expect(checkWebAppAdminGateMock).not.toHaveBeenCalled();
  });

  it("shows fill animation across the whole card and cancels cleanly if released before 5s", () => {
    const onOpenProfile = vi.fn();
    render(<Harness onOpenProfile={onOpenProfile} />);

    const card = screen.getByRole("region", { name: "Профиль пользователя" });
    expect(card.querySelector(".mn-user-header__hold-fill")).not.toBeNull();

    fireEvent(card, new MouseEvent("pointerdown", { bubbles: true, clientX: 20, clientY: 20 }));
    act(() => {
      vi.advanceTimersByTime(ADMIN_HOLD_VISUAL_DELAY_MS + 10);
    });
    expect(card.className).toContain("mn-user-header--holding");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.pointerUp(card);
    fireEvent.click(card);

    expect(card.className).not.toContain("mn-user-header--holding");
    expect(onOpenProfile).not.toHaveBeenCalled();
    expect(checkWebAppAdminGateMock).not.toHaveBeenCalled();
  });

  it("cancels hold when pointer moves away (scroll / pull-to-refresh)", () => {
    const onOpenProfile = vi.fn();
    render(<Harness onOpenProfile={onOpenProfile} />);

    const card = screen.getByRole("region", { name: "Профиль пользователя" });
    fireEvent(card, new MouseEvent("pointerdown", { bubbles: true, clientX: 50, clientY: 20 }));
    act(() => {
      vi.advanceTimersByTime(ADMIN_HOLD_VISUAL_DELAY_MS + 10);
    });
    expect(card.className).toContain("mn-user-header--holding");

    fireEvent(card, new MouseEvent("pointermove", { bubbles: true, clientX: 50, clientY: 45 }));
    expect(card.className).not.toContain("mn-user-header--holding");

    act(() => {
      vi.advanceTimersByTime(ADMIN_HOLD_MS);
    });
    expect(checkWebAppAdminGateMock).not.toHaveBeenCalled();
  });

  it("triggers admin gate after 5s hold anywhere on card and opens modal when authorized", async () => {
    const onOpenProfile = vi.fn();
    render(<Harness onOpenProfile={onOpenProfile} />);

    const card = screen.getByRole("region", { name: "Профиль пользователя" });
    fireEvent(card, new MouseEvent("pointerdown", { bubbles: true, clientX: 20, clientY: 20 }));

    await act(async () => {
      vi.advanceTimersByTime(ADMIN_HOLD_MS);
      await Promise.resolve();
    });

    expect(checkWebAppAdminGateMock).toHaveBeenCalledWith("tg_init_data");
    expect(card.className).not.toContain("mn-user-header--holding");
    expect(screen.getByTestId("admin-open").textContent).toBe("open");

    fireEvent.pointerUp(card);
    fireEvent.click(card);
    expect(onOpenProfile).not.toHaveBeenCalled();
  });
});
