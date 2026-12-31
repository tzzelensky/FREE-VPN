import { useEffect, useMemo, useRef, useState } from "react";
import {
  cachedWebAppAccent,
  normalizeWebAppAccent,
  webAppAccent,
  type WebAppAccentId,
} from "../../webAppAccents";
import PanelSaturnLoader from "./PanelSaturnLoader";
import NewYearSnowOverlay from "./NewYearSnowOverlay";
import { useWebAppI18n } from "../../i18n/webappI18n";
import { resolveNewYearThemeActive } from "../../webAppNewYear";

/** Задержка анимации завершения перед передачей управления приложению */
const COMPLETION_MS = 150;

type Props = {
  theme?: "dark" | "light";
  ready?: boolean;
  accent?: string;
  newYearTheme?: boolean;
  embedInAdmin?: boolean;
  onDone?: () => void;
};

export default function MySubLoadingScreen({
  theme = "dark",
  ready = false,
  accent,
  newYearTheme,
  embedInAdmin = false,
  onDone,
}: Props) {
  const { t } = useWebAppI18n();
  const isNewYear = resolveNewYearThemeActive(newYearTheme);
  const [percent, setPercent] = useState(0);
  const [complete, setComplete] = useState(false);
  const [accentId, setAccentId] = useState<WebAppAccentId>(() =>
    normalizeWebAppAccent(accent || cachedWebAppAccent())
  );

  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const completeTriggered = useRef(false);

  useEffect(() => {
    if (accent) {
      setAccentId(normalizeWebAppAccent(accent));
    }
  }, [accent]);

  useEffect(() => {
    if (ready) return;
    const start = Date.now();
    const id = window.setInterval(() => {
      const sec = (Date.now() - start) / 1000;
      setPercent(Math.min(88, Math.round(100 * (1 - Math.exp(-sec / 2.0)))));
    }, 40);
    return () => window.clearInterval(id);
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    setPercent(100);
  }, [ready]);

  useEffect(() => {
    if (!ready || percent < 100 || completeTriggered.current) return;
    completeTriggered.current = true;
    setComplete(true);
    const t = window.setTimeout(() => onDoneRef.current?.(), COMPLETION_MS);
    return () => window.clearTimeout(t);
  }, [ready, percent]);

  const activeAccent = useMemo(() => webAppAccent(accentId), [accentId]);

  return (
    <div
      className={[
        "mysub-loading-screen",
        "mysub-loading-screen--progress",
        "mn-cyber-load",
        "mn-saturn-load",
        complete ? "is-complete" : "",
        percent >= 100 ? "is-full" : "",
        theme === "light" ? "mysub-loading-screen--light" : "",
        isNewYear ? "mysub-loading-screen--new-year" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-mn-accent={accentId}
      style={
        {
          "--mn-accent-from": activeAccent.from,
          "--mn-accent-to": activeAccent.to,
          "--mn-accent-solid": activeAccent.solid,
          "--mn-accent-bg-dark": activeAccent.bgDark,
          "--mn-accent-bg-light": activeAccent.bgLight,
        } as React.CSSProperties
      }
      aria-live="polite"
    >
      <div className="mn-cyber-load__ambient" aria-hidden>
        <div className="mn-cyber-load__ambient-glow" />
        <div className="mn-cyber-load__ambient-flare" />
      </div>
      <NewYearSnowOverlay active={isNewYear} embedInAdmin={embedInAdmin} />

      <div
        className="mn-cyber-load__stage mn-saturn-load__stage"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t("Загрузка приложения")}
      >
        <PanelSaturnLoader progress={percent} complete={complete} className="mn-saturn-load__mark" />
      </div>

      <div className="mn-saturn-load__percent" aria-hidden={false}>
        <span className="mn-saturn-load__percent-num">{percent}</span>
        <span className="mn-saturn-load__percent-unit">%</span>
      </div>
    </div>
  );
}
