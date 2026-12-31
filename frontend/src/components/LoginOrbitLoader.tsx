import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import {
  buildOrbitPerimeterPath,
  createDefaultOrbitMetrics,
  ORBIT_LAP_MS,
  ORBIT_LAUNCH_MS,
  ORBIT_VORTEX_SPIRAL_MS,
  pointsToSvgPath,
  sampleLaunchCurve,
  sampleOrbitPerimeter,
  sampleReturnCurve,
  sampleVortexSpiral,
  type OrbitMetrics,
  type OrbitPoint,
} from "../lib/loginOrbitGeometry";

const ORBIT_PAD_PX = 14;
const MAX_TRAIL_POINTS = 26;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function measureOrbitMetrics(
  fieldsEl: HTMLDivElement | null,
  submitBtnEl: HTMLButtonElement | null,
): OrbitMetrics {
  if (!fieldsEl) return createDefaultOrbitMetrics();
  const fRect = fieldsEl.getBoundingClientRect();
  if (fRect.width < 100 || fRect.height < 60) return createDefaultOrbitMetrics();

  let buttonCenterOffsetBelowFields = 52;
  let restXOffset = fRect.width / 2;
  if (submitBtnEl) {
    const bRect = submitBtnEl.getBoundingClientRect();
    if (bRect.width > 0 && bRect.height > 0) {
      restXOffset = bRect.left + bRect.width / 2 - fRect.left;
      buttonCenterOffsetBelowFields = bRect.top + bRect.height / 2 - fRect.bottom;
    }
  }
  const base = createDefaultOrbitMetrics(fRect.width, fRect.height, ORBIT_PAD_PX, buttonCenterOffsetBelowFields);
  return {
    ...base,
    restX: restXOffset + ORBIT_PAD_PX,
  };
}

export type LoginOrbitPhase = "authenticating" | "returning" | "vortex";

export default function LoginOrbitLoader({
  phase,
  fieldsRef,
  submitBtnRef,
  returnDurationMs,
}: {
  phase: LoginOrbitPhase;
  fieldsRef: RefObject<HTMLDivElement | null>;
  submitBtnRef: RefObject<HTMLButtonElement | null>;
  returnDurationMs: number;
}) {
  const uid = useId().replace(/:/g, "");
  const gradId = `login-orbit-grad-${uid}`;

  const [metrics, setMetrics] = useState<OrbitMetrics>(() =>
    measureOrbitMetrics(fieldsRef.current, submitBtnRef.current),
  );

  const phaseRef = useRef<LoginOrbitPhase>(phase);
  const metricsRef = useRef<OrbitMetrics>(metrics);
  metricsRef.current = metrics;

  const trackRef = useRef<SVGPathElement | null>(null);
  const glowRef = useRef<SVGPathElement | null>(null);
  const trailRef = useRef<SVGPathElement | null>(null);
  const arrowGroupRef = useRef<SVGGElement | null>(null);

  const animStateRef = useRef<{
    startedAt: number;
    currentPoint: OrbitPoint;
    transitionFromPhase: LoginOrbitPhase;
    transitionStartedAt: number;
    transitionSnapshot: OrbitPoint;
    trail: Array<{ x: number; y: number }>;
    lastSampleAt: number;
  }>({
    startedAt: 0,
    currentPoint: { x: metrics.restX, y: metrics.restY, angleDeg: 0 },
    transitionFromPhase: "authenticating",
    transitionStartedAt: 0,
    transitionSnapshot: { x: metrics.restX, y: metrics.restY, angleDeg: 0 },
    trail: [],
    lastSampleAt: 0,
  });

  // Отслеживаем смену фазы внутри активного rAF без пересоздания цикла и без скачков позиции
  useEffect(() => {
    const prev = phaseRef.current;
    phaseRef.current = phase;
    if (prev !== phase && (phase === "vortex" || phase === "returning")) {
      const st = animStateRef.current;
      st.transitionFromPhase = phase;
      st.transitionStartedAt = performance.now();
      st.transitionSnapshot = { ...st.currentPoint };
    }
  }, [phase]);

  // Перемеряем реальные размеры инпутов при ресайзе окна, пока поля и кнопка не трансформированы воронкой
  useEffect(() => {
    const update = () => {
      if (phaseRef.current !== "authenticating") return;
      setMetrics(measureOrbitMetrics(fieldsRef.current, submitBtnRef.current));
    };
    update();
    if (typeof ResizeObserver === "undefined" || !fieldsRef.current) return;
    const ro = new ResizeObserver(update);
    ro.observe(fieldsRef.current);
    return () => ro.disconnect();
  }, [fieldsRef, submitBtnRef]);

  const perimeterPath = useMemo(() => buildOrbitPerimeterPath(metrics), [metrics]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      return;
    }
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    const st = animStateRef.current;
    const now0 = performance.now();
    st.startedAt = now0;
    st.lastSampleAt = now0;
    st.currentPoint = { x: metricsRef.current.restX, y: metricsRef.current.restY, angleDeg: 0 };
    st.trail = [{ x: st.currentPoint.x, y: st.currentPoint.y }];

    let rafId = 0;

    const tick = (now: number) => {
      const m = metricsRef.current;
      const curPhase = phaseRef.current;

      let x = st.currentPoint.x;
      let y = st.currentPoint.y;
      let angleDeg = st.currentPoint.angleDeg;
      let scale = 1;
      let arrowOpacity = 1;
      let trackOpacity = 0;
      let trailOpacity = 1;

      if (curPhase === "authenticating") {
        const elapsed = Math.max(0, now - st.startedAt);
        if (elapsed < ORBIT_LAUNCH_MS) {
          const u = easeInOutCubic(elapsed / ORBIT_LAUNCH_MS);
          const pt = sampleLaunchCurve(m, u);
          x = pt.x;
          y = pt.y;
          angleDeg = pt.angleDeg;
          trackOpacity = Math.min(1, u * 1.15);
        } else {
          const orbitElapsed = elapsed - ORBIT_LAUNCH_MS;
          const u = (orbitElapsed % ORBIT_LAP_MS) / ORBIT_LAP_MS;
          const pt = sampleOrbitPerimeter(m, u);
          x = pt.x;
          y = pt.y;
          angleDeg = pt.angleDeg;
          trackOpacity = 1;
        }
        st.currentPoint = { x, y, angleDeg };
        if (now - st.lastSampleAt >= 12) {
          st.lastSampleAt = now;
          st.trail.push({ x, y });
          if (st.trail.length > MAX_TRAIL_POINTS) {
            st.trail.splice(0, st.trail.length - MAX_TRAIL_POINTS);
          }
        }
      } else if (curPhase === "vortex") {
        const t = Math.min(1, Math.max(0, (now - st.transitionStartedAt) / ORBIT_VORTEX_SPIRAL_MS));
        const pt = sampleVortexSpiral(m, st.transitionSnapshot, t);
        x = pt.x;
        y = pt.y;
        angleDeg = pt.angleDeg;
        scale = pt.scale;
        arrowOpacity = pt.opacity;
        trackOpacity = Math.max(0, 1 - t * 3.4);
        trailOpacity = pt.opacity;
        st.currentPoint = { x, y, angleDeg };

        if (now - st.lastSampleAt >= 12) {
          st.lastSampleAt = now;
          st.trail.push({ x, y });
          const targetLen = Math.max(4, Math.round(MAX_TRAIL_POINTS * (1 - t * 0.65)));
          if (st.trail.length > targetLen) {
            st.trail.splice(0, st.trail.length - targetLen);
          }
        }
      } else {
        // returning: стрелка плавно возвращается из текущей точки орбиты на своё место под инпутами
        const dur = Math.max(120, returnDurationMs);
        const t = Math.min(1, Math.max(0, (now - st.transitionStartedAt) / dur));
        const pt = sampleReturnCurve(m, st.transitionSnapshot, t);
        x = pt.x;
        y = pt.y;
        angleDeg = pt.angleDeg;
        trackOpacity = Math.max(0, 1 - t * 2.2);
        trailOpacity = Math.max(0, 1 - t * 1.45);
        st.currentPoint = { x, y, angleDeg };

        if (now - st.lastSampleAt >= 12) {
          st.lastSampleAt = now;
          st.trail.push({ x, y });
          const targetLen = Math.max(0, Math.round(MAX_TRAIL_POINTS * Math.max(0, 1 - t * 1.35)));
          if (st.trail.length > targetLen) {
            st.trail.splice(0, st.trail.length - targetLen);
          }
        }
      }

      if (arrowGroupRef.current) {
        arrowGroupRef.current.setAttribute(
          "transform",
          `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${angleDeg.toFixed(2)}) scale(${scale.toFixed(3)})`,
        );
        arrowGroupRef.current.style.opacity = arrowOpacity.toFixed(3);
      }

      if (trackRef.current) {
        trackRef.current.style.opacity = trackOpacity.toFixed(3);
      }

      const trailD = st.trail.length >= 2 ? pointsToSvgPath(st.trail) : "";
      if (trailRef.current) {
        trailRef.current.setAttribute("d", trailD);
        trailRef.current.style.opacity = trailOpacity.toFixed(3);
      }
      if (glowRef.current) {
        glowRef.current.setAttribute("d", trailD);
        glowRef.current.style.opacity = (trailOpacity * 0.34).toFixed(3);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [returnDurationMs]);

  return (
    <svg
      className={`login-orbit login-orbit--${phase}`}
      viewBox={`0 0 ${metrics.width} ${metrics.height}`}
      fill="none"
      aria-hidden
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="var(--login-a1)" />
          <stop offset="55%" stopColor="var(--login-a2)" />
          <stop offset="100%" stopColor="var(--login-a3)" />
        </linearGradient>
      </defs>
      <g className="login-orbit__body">
        <path
          ref={trackRef}
          className="login-orbit__track"
          d={perimeterPath}
          strokeWidth="1.5"
          style={{ opacity: 0 }}
        />
        <path
          ref={glowRef}
          className="login-orbit__glow"
          d=""
          stroke={`url(#${gradId})`}
          strokeWidth="7.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          ref={trailRef}
          className="login-orbit__trail"
          d=""
          stroke={`url(#${gradId})`}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <g
          ref={arrowGroupRef}
          className="login-orbit__arrow"
          transform={`translate(${metrics.restX.toFixed(2)} ${metrics.restY.toFixed(2)})`}
        >
          <path
            className="login-orbit__arrow-glyph"
            d="M -7.58 0 L 7.58 0 M 0 -7.58 L 7.58 0 L 0 7.58"
            stroke="var(--neu-accent-text)"
            strokeWidth="2.28"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </g>
    </svg>
  );
}
