import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { checkWebAppAdminGate, loginVerifyCode, loginWebAppAdmin } from "../api";
import { ADMIN_HOME_PATH } from "../adminHomePath";

export const ADMIN_HOLD_MS = 5000;
export const ADMIN_HOLD_VISUAL_DELAY_MS = 160;
const HOLD_MOVE_CANCEL_PX = 10;
const CLICK_SUPPRESS_TTL_MS = 400;

export type NameHoldBinding = {
  holding: boolean;
  durationMs: number;
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onPointerLeave: () => void;
  onContextMenu: (e: MouseEvent<HTMLElement>) => void;
  consumeSuppressedClick: () => boolean;
};

function triggerHoldHaptic(kind: "start" | "complete"): void {
  try {
    const hf = (
      window as unknown as {
        Telegram?: {
          WebApp?: {
            HapticFeedback?: {
              impactOccurred?: (style: string) => void;
              notificationOccurred?: (type: string) => void;
            };
          };
        };
      }
    ).Telegram?.WebApp?.HapticFeedback;
    if (kind === "start") {
      hf?.impactOccurred?.("light");
    } else {
      hf?.notificationOccurred?.("success");
    }
  } catch {
    /* ignore outside Telegram WebApp */
  }
}

export function useWebAppAdminPanelEntry(initData: string, disabled = false) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [holding, setHolding] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");

  const visualTimerRef = useRef(0);
  const holdTimerRef = useRef(0);
  const suppressTimerRef = useRef(0);
  const suppressNextClickRef = useRef(false);
  const pointerStartRef = useRef<{ id: number; x: number; y: number } | null>(null);

  const reset = useCallback(() => {
    setOpen(false);
    setNeedsCode(false);
    setCode("");
    setCodeError("");
  }, []);

  const scheduleSuppressReset = useCallback(() => {
    window.clearTimeout(suppressTimerRef.current);
    if (!suppressNextClickRef.current) return;
    suppressTimerRef.current = window.setTimeout(() => {
      suppressNextClickRef.current = false;
    }, CLICK_SUPPRESS_TTL_MS);
  }, []);

  const cancelHold = useCallback(() => {
    window.clearTimeout(visualTimerRef.current);
    window.clearTimeout(holdTimerRef.current);
    visualTimerRef.current = 0;
    holdTimerRef.current = 0;
    pointerStartRef.current = null;
    setHolding(false);
    scheduleSuppressReset();
  }, [scheduleSuppressReset]);

  useEffect(() => {
    return () => {
      window.clearTimeout(visualTimerRef.current);
      window.clearTimeout(holdTimerRef.current);
      window.clearTimeout(suppressTimerRef.current);
    };
  }, []);

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (disabled || !initData.trim() || open || busy) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;

      window.clearTimeout(visualTimerRef.current);
      window.clearTimeout(holdTimerRef.current);
      window.clearTimeout(suppressTimerRef.current);
      suppressNextClickRef.current = false;
      pointerStartRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY };

      visualTimerRef.current = window.setTimeout(() => {
        if (!pointerStartRef.current) return;
        suppressNextClickRef.current = true;
        setHolding(true);
        triggerHoldHaptic("start");
      }, ADMIN_HOLD_VISUAL_DELAY_MS);

      holdTimerRef.current = window.setTimeout(() => {
        window.clearTimeout(visualTimerRef.current);
        visualTimerRef.current = 0;
        holdTimerRef.current = 0;
        pointerStartRef.current = null;
        suppressNextClickRef.current = true;
        setHolding(false);
        scheduleSuppressReset();
        triggerHoldHaptic("complete");

        void checkWebAppAdminGate(initData)
          .then((r) => {
            if (r.ok) {
              setNeedsCode(false);
              setCode("");
              setCodeError("");
              setOpen(true);
            }
          })
          .catch(() => undefined);
      }, ADMIN_HOLD_MS);
    },
    [busy, disabled, initData, open, scheduleSuppressReset],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const start = pointerStartRef.current;
      if (!start || start.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > HOLD_MOVE_CANCEL_PX) {
        cancelHold();
      }
    },
    [cancelHold],
  );

  const onContextMenu = useCallback((e: MouseEvent<HTMLElement>) => {
    if (disabled) return;
    e.preventDefault();
  }, [disabled]);

  const consumeSuppressedClick = useCallback(() => {
    if (!suppressNextClickRef.current) return false;
    suppressNextClickRef.current = false;
    window.clearTimeout(suppressTimerRef.current);
    return true;
  }, []);

  const nameHold = useMemo<NameHoldBinding>(
    () => ({
      holding,
      durationMs: Math.max(0, ADMIN_HOLD_MS - ADMIN_HOLD_VISUAL_DELAY_MS),
      onPointerDown,
      onPointerMove,
      onPointerUp: cancelHold,
      onPointerCancel: cancelHold,
      onPointerLeave: cancelHold,
      onContextMenu,
      consumeSuppressedClick,
    }),
    [cancelHold, consumeSuppressedClick, holding, onContextMenu, onPointerDown, onPointerMove],
  );

  const cancel = useCallback(() => {
    if (busy) return;
    reset();
  }, [busy, reset]);

  const confirm = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setCodeError("");
    try {
      if (needsCode) {
        await loginVerifyCode(code.trim());
        window.location.replace(ADMIN_HOME_PATH);
        return;
      }
      const res = await loginWebAppAdmin(initData);
      if (res.ok === false && res.requires_code) {
        setNeedsCode(true);
        setCode("");
        return;
      }
      window.location.replace(ADMIN_HOME_PATH);
    } catch {
      if (needsCode) {
        setCodeError("Неверный или просроченный код");
        return;
      }
      setCodeError("Нет доступа к панели");
    } finally {
      setBusy(false);
    }
  }, [busy, code, initData, needsCode]);

  return {
    open,
    busy,
    holding,
    needsCode,
    code,
    setCode,
    codeError,
    nameHold,
    confirm,
    cancel,
  };
}
