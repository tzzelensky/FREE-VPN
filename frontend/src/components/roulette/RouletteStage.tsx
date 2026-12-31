import type { CSSProperties, RefObject } from "react";
import RoulettePrizeIcon from "../RoulettePrizeIcon";
import type { MySubRoulettePrizeDto, RouletteUiMode } from "../../api";
import type { AppLanguage } from "../../i18n/types";
import { CASE_ITEM_GAP, CASE_ITEM_WIDTH } from "../../lib/rouletteCaseReel";
import { labelTransformCss } from "../../lib/rouletteWheel";
import {
  getPrizeAccentClass,
  getPrizeLabelTextClass,
  getPrizeSectorColor,
  getPrizeShortTitle,
} from "../../roulettePrizeDisplay";
import { toDisplayPrize } from "./rouletteGameHelpers";

export type RouletteCaseStripSlot = {
  key: string;
  index: number;
  prize: MySubRoulettePrizeDto;
};

type Props = {
  uiMode: RouletteUiMode;
  stageWinFlash: boolean;
  winnerIndex: number | null;
  winnerSlotIndex: number | null;
  spinning: boolean;
  spinRequesting: boolean;
  caseStageRef: RefObject<HTMLDivElement>;
  caseViewportRef: RefObject<HTMLDivElement>;
  caseTrackRef: RefObject<HTMLDivElement>;
  caseStrip: RouletteCaseStripSlot[];
  wheelPointerRef: RefObject<HTMLDivElement>;
  wheelRef: RefObject<HTMLDivElement>;
  wheelGradient: string;
  activePrizes: MySubRoulettePrizeDto[];
  segAngle: number;
  labelRadiusPx: number;
  compactLabel: boolean;
  lang: AppLanguage;
};

export function RouletteStage({
  uiMode,
  stageWinFlash,
  winnerIndex,
  winnerSlotIndex,
  spinning,
  spinRequesting,
  caseStageRef,
  caseViewportRef,
  caseTrackRef,
  caseStrip,
  wheelPointerRef,
  wheelRef,
  wheelGradient,
  activePrizes,
  segAngle,
  labelRadiusPx,
  compactLabel,
  lang,
}: Props) {
  return (
    <div
      className={`roulette-game__stage ${uiMode === "case" ? "roulette-game__stage--case" : ""} ${stageWinFlash ? "roulette-game__stage--win" : ""} ${winnerIndex != null && !spinning ? "roulette-game__stage--settled" : ""}`}
    >
      {uiMode === "case" ? (
        <div
          ref={caseStageRef}
          className={`roulette-case ${spinRequesting ? "roulette-case--pending" : ""} ${spinning ? "roulette-case--spinning" : ""} ${winnerIndex != null && !spinning ? "roulette-case--settled" : ""}`}
        >
          <div className="roulette-case__backdrop-glow" aria-hidden="true" />
          <div className="roulette-case__pointer roulette-case__pointer--top" aria-hidden="true" />
          <div className="roulette-case__pointer roulette-case__pointer--bottom" aria-hidden="true" />
          <div className="roulette-case__frame">
            <div className="roulette-case__spotlight" aria-hidden="true" />
            <div className="roulette-case__center-lens" aria-hidden="true" style={{ width: CASE_ITEM_WIDTH }} />
            <div ref={caseViewportRef} className="roulette-case__viewport">
              <div
                ref={caseTrackRef}
                className="roulette-case__track"
                style={{ gap: CASE_ITEM_GAP }}
              >
                {caseStrip.map((slot, slotIdx) => {
                  const display = toDisplayPrize(slot.prize);
                  const isWinner =
                    !spinning &&
                    !spinRequesting &&
                    winnerIndex != null &&
                    (winnerSlotIndex != null ? slotIdx === winnerSlotIndex : winnerIndex === slot.index);
                  return (
                    <div
                      key={slot.key}
                      className={`roulette-case__item ${getPrizeAccentClass(display)} ${isWinner ? "roulette-case__item--winner" : ""}`}
                      style={{ width: CASE_ITEM_WIDTH }}
                    >
                      <div className="roulette-case__icon-ring">
                        <RoulettePrizeIcon type={display.type} size={26} className="roulette-case__icon-svg" />
                      </div>
                      <span className="roulette-case__label">{getPrizeShortTitle(display, lang)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="roulette-game__stage-glow" aria-hidden />
          <div
            ref={wheelPointerRef}
            className={`roulette-game__pointer-wrap ${winnerIndex != null && !spinning ? "roulette-game__pointer-wrap--landed" : ""}`}
            aria-hidden
          >
            <div className="roulette-game__pointer">
              <div className="roulette-game__pointer-body" />
            </div>
          </div>
          <div className="roulette-game__wheel-frame">
            <div
              ref={wheelRef}
              className={`roulette-game__wheel ${spinRequesting ? "roulette-game__wheel--pending" : ""} ${spinning ? "roulette-game__wheel--spinning" : ""} ${winnerIndex != null && !spinning ? "roulette-game__wheel--settled" : ""}`}
              style={{
                background: wheelGradient,
              }}
            >
              <div className="roulette-game__wheel-shine" aria-hidden />
              {activePrizes.map((_, i) => (
                <div
                  key={`spoke-${i}`}
                  className="roulette-game__spoke"
                  style={{ transform: `rotate(${i * segAngle}deg)` }}
                  aria-hidden
                />
              ))}
              {activePrizes.map((p, i) => {
                const display = toDisplayPrize(p);
                const sectorColor = getPrizeSectorColor(display, i);
                const textClass = getPrizeLabelTextClass(sectorColor);
                const shortTitle = getPrizeShortTitle(display, lang);
                const isWinner = winnerIndex === i && !spinning;
                return (
                  <div
                    key={p.id}
                    className={`roulette-game__label ${textClass} ${getPrizeAccentClass(display)} ${isWinner ? "roulette-game__label--winner" : ""}`}
                    style={{ transform: labelTransformCss(i, activePrizes.length, labelRadiusPx) }}
                  >
                    <span className="roulette-game__label-icon-wrap">
                      <RoulettePrizeIcon type={display.type} size={compactLabel ? 13 : 15} className="roulette-game__label-icon-svg" />
                    </span>
                    <span
                      className={`roulette-game__label-text ${compactLabel ? "roulette-game__label-text--compact" : ""}`}
                    >
                      {shortTitle}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="roulette-game__rim-lights" aria-hidden>
              {Array.from({ length: 12 }, (_, i) => (
                <span
                  key={i}
                  className="roulette-game__rim-light"
                  style={{ "--rim-angle": `${i * 30}deg` } as CSSProperties}
                />
              ))}
            </div>
          </div>
          <div className="roulette-game__wheel-cap" aria-hidden>
            <span className="roulette-game__wheel-cap-btn">
              <RoulettePrizeIcon type="custom" size={22} className="roulette-game__wheel-cap-icon" />
            </span>
          </div>
        </>
      )}
    </div>
  );
}
