export type FloatingPopoverPos = {
  top: number;
  left: number;
  placement: "above" | "below";
  arrowLeft: number;
  width: number;
};

const VIEW_MARGIN = 10;
const GAP = 8;
const ARROW_EDGE = 16;

/** Вычисляет координаты всплывающего портала относительно кнопки-триггера в пределах вьюпорта. */
export function computeFloatingPopoverPos(
  anchor: HTMLElement,
  popoverHeight = 160,
  maxWidth = 320,
): FloatingPopoverPos {
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(maxWidth, window.innerWidth - VIEW_MARGIN * 2);
  const anchorCenterX = rect.left + rect.width / 2;

  let left = anchorCenterX - width / 2;
  left = Math.max(VIEW_MARGIN, Math.min(left, window.innerWidth - width - VIEW_MARGIN));

  const arrowLeft = Math.max(
    ARROW_EDGE,
    Math.min(anchorCenterX - left, width - ARROW_EDGE),
  );

  const spaceBelow = window.innerHeight - rect.bottom - GAP;
  const spaceAbove = rect.top - GAP;
  const placement =
    spaceBelow >= Math.min(popoverHeight, 160) || spaceBelow >= spaceAbove ? "below" : "above";

  let top: number;
  if (placement === "below") {
    top = rect.bottom + GAP;
    const maxTop = window.innerHeight - VIEW_MARGIN - Math.min(popoverHeight, spaceBelow);
    if (top > maxTop && spaceAbove > spaceBelow) {
      top = Math.max(VIEW_MARGIN, rect.top - GAP - popoverHeight);
      return { top, left, placement: "above", arrowLeft, width };
    }
  } else {
    top = rect.top - GAP - popoverHeight;
    if (top < VIEW_MARGIN) top = VIEW_MARGIN;
  }

  return { top, left, placement, arrowLeft, width };
}
