export type OrbitPoint = {
  x: number;
  y: number;
  /** Угол касательной в градусах (0° = вправо, -90° = вверх, 180° = влево, 90° = вниз). */
  angleDeg: number;
};

export type OrbitMetrics = {
  /** Ширина SVG-контейнера орбиты в CSS-пикселях. */
  width: number;
  /** Высота SVG-контейнера орбиты в CSS-пикселях. */
  height: number;
  /** Координата X центра кнопки-стрелочки в координатах SVG-орбиты. */
  restX: number;
  /** Координата Y центра кнопки-стрелочки в координатах SVG-орбиты. */
  restY: number;
  /** Отступ контура орбиты от края SVG. */
  inset: number;
  /** Радиус скругления углов контура орбиты. */
  radius: number;
};

export const ORBIT_LAUNCH_MS = 220;
export const ORBIT_LAP_MS = 1150;
export const ORBIT_VORTEX_SPIRAL_MS = 680;

export function createDefaultOrbitMetrics(
  fieldsWidth = 340,
  fieldsHeight = 122,
  pad = 14,
  buttonCenterOffsetBelowFields = 52,
): OrbitMetrics {
  const width = Math.max(180, Math.round(fieldsWidth) + pad * 2);
  const height = Math.max(96, Math.round(fieldsHeight) + pad * 2);
  const inset = 2;
  const maxR = Math.min((width - inset * 2) / 2 - 4, (height - inset * 2) / 2 - 2);
  const radius = Math.max(12, Math.min(24, maxR));
  return {
    width,
    height,
    restX: width / 2,
    restY: height - pad + buttonCenterOffsetBelowFields,
    inset,
    radius,
  };
}

/**
 * SVG path замкнутого скруглённого прямоугольника вокруг обоих инпутов.
 * Направление — против часовой стрелки, старт снизу-справа перед правым углом (вправо, 0°),
 * чтобы стрелка «→» органично продолжала движение вперёд и огибала поля.
 */
export function buildOrbitPerimeterPath(m: OrbitMetrics): string {
  const l = m.inset;
  const r = m.width - m.inset;
  const t = m.inset;
  const b = m.height - m.inset;
  const rad = m.radius;
  const entryX = getOrbitEntryX(m);

  return [
    `M ${entryX.toFixed(2)} ${b.toFixed(2)}`,
    `L ${(r - rad).toFixed(2)} ${b.toFixed(2)}`,
    `A ${rad.toFixed(2)} ${rad.toFixed(2)} 0 0 0 ${r.toFixed(2)} ${(b - rad).toFixed(2)}`,
    `L ${r.toFixed(2)} ${(t + rad).toFixed(2)}`,
    `A ${rad.toFixed(2)} ${rad.toFixed(2)} 0 0 0 ${(r - rad).toFixed(2)} ${t.toFixed(2)}`,
    `L ${(l + rad).toFixed(2)} ${t.toFixed(2)}`,
    `A ${rad.toFixed(2)} ${rad.toFixed(2)} 0 0 0 ${l.toFixed(2)} ${(t + rad).toFixed(2)}`,
    `L ${l.toFixed(2)} ${(b - rad).toFixed(2)}`,
    `A ${rad.toFixed(2)} ${rad.toFixed(2)} 0 0 0 ${(l + rad).toFixed(2)} ${b.toFixed(2)}`,
    `Z`,
  ].join(" ");
}

export function getOrbitEntryX(m: OrbitMetrics): number {
  const cx = m.width / 2;
  const rightCornerStart = m.width - m.inset - m.radius;
  // Точка касательного входа на нижнюю грань правее центра, но до правого скругления
  return Math.min(rightCornerStart - 6, cx + Math.min(72, (rightCornerStart - cx) * 0.62));
}

export function getOrbitPerimeterLength(m: OrbitMetrics): number {
  const w = m.width - m.inset * 2;
  const h = m.height - m.inset * 2;
  const rad = m.radius;
  const straightH = Math.max(0, w - 2 * rad);
  const straightV = Math.max(0, h - 2 * rad);
  return 2 * straightH + 2 * straightV + 2 * Math.PI * rad;
}

/**
 * Точка и касательная на периметре орбиты при нормализованном параметре u ∈ [0, 1) (циклично).
 * u = 0 соответствует точке входа (getOrbitEntryX(m), bottom), движение против часовой стрелки.
 */
export function sampleOrbitPerimeter(m: OrbitMetrics, uRaw: number): OrbitPoint {
  const u = ((uRaw % 1) + 1) % 1;
  const l = m.inset;
  const r = m.width - m.inset;
  const t = m.inset;
  const b = m.height - m.inset;
  const rad = m.radius;
  const entryX = getOrbitEntryX(m);

  const seg1 = Math.max(0, r - rad - entryX); // bottom right straight (→, 0°)
  const arc = (Math.PI / 2) * rad;
  const segV = Math.max(0, b - t - 2 * rad); // vertical straights
  const segTop = Math.max(0, r - l - 2 * rad); // top straight
  const segLast = Math.max(0, entryX - (l + rad)); // bottom left straight (→, 0°)
  const total = seg1 + arc + segV + arc + segTop + arc + segV + arc + segLast;

  let d = u * total;

  // 1. Нижняя грань вправо до правого скругления
  if (d <= seg1) {
    return { x: entryX + d, y: b, angleDeg: 0 };
  }
  d -= seg1;

  // 2. Правый нижний угол (0° -> -90°)
  if (d <= arc) {
    const f = d / arc;
    const phi = Math.PI / 2 - f * (Math.PI / 2); // от +90° (вниз от центра дуги) к 0° (вправо)
    return {
      x: r - rad + Math.cos(phi) * rad,
      y: b - rad + Math.sin(phi) * rad,
      angleDeg: -f * 90,
    };
  }
  d -= arc;

  // 3. Правая грань вверх (-90°)
  if (d <= segV) {
    return { x: r, y: b - rad - d, angleDeg: -90 };
  }
  d -= segV;

  // 4. Правый верхний угол (-90° -> -180°)
  if (d <= arc) {
    const f = d / arc;
    const phi = -f * (Math.PI / 2);
    return {
      x: r - rad + Math.cos(phi) * rad,
      y: t + rad + Math.sin(phi) * rad,
      angleDeg: -90 - f * 90,
    };
  }
  d -= arc;

  // 5. Верхняя грань влево (-180°)
  if (d <= segTop) {
    return { x: r - rad - d, y: t, angleDeg: -180 };
  }
  d -= segTop;

  // 6. Левый верхний угол (-180° -> -270° = +90°)
  if (d <= arc) {
    const f = d / arc;
    const phi = -Math.PI / 2 - f * (Math.PI / 2);
    return {
      x: l + rad + Math.cos(phi) * rad,
      y: t + rad + Math.sin(phi) * rad,
      angleDeg: -180 - f * 90,
    };
  }
  d -= arc;

  // 7. Левая грань вниз (+90°)
  if (d <= segV) {
    return { x: l, y: t + rad + d, angleDeg: 90 };
  }
  d -= segV;

  // 8. Левый нижний угол (+90° -> 0°)
  if (d <= arc) {
    const f = d / arc;
    const phi = Math.PI - f * (Math.PI / 2);
    return {
      x: l + rad + Math.cos(phi) * rad,
      y: b - rad + Math.sin(phi) * rad,
      angleDeg: 90 - f * 90,
    };
  }
  d -= arc;

  // 9. Нижняя грань вправо до точки входа
  return { x: l + rad + Math.min(d, segLast), y: b, angleDeg: 0 };
}

function evalCubicBezier(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  p3x: number,
  p3y: number,
  t: number,
): OrbitPoint {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const x = mt2 * mt * p0x + 3 * mt2 * t * p1x + 3 * mt * t2 * p2x + t2 * t * p3x;
  const y = mt2 * mt * p0y + 3 * mt2 * t * p1y + 3 * mt * t2 * p2y + t2 * t * p3y;
  const dx = 3 * mt2 * (p1x - p0x) + 6 * mt * t * (p2x - p1x) + 3 * t2 * (p3x - p2x);
  const dy = 3 * mt2 * (p1y - p0y) + 6 * mt * t * (p2y - p1y) + 3 * t2 * (p3y - p2y);
  const angleDeg = dx === 0 && dy === 0 ? 0 : (Math.atan2(dy, dx) * 180) / Math.PI;
  return { x, y, angleDeg };
}

/**
 * Плавная S-кривая взлёта стрелки из исходной позиции под инпутами на нижнюю грань орбиты.
 * В t = 0: (restX, restY), касательная 0° (вправо).
 * В t = 1: (entryX, bottom), касательная 0° (вправо) — C¹-непрерывность с орбитой.
 */
export function sampleLaunchCurve(m: OrbitMetrics, tRaw: number): OrbitPoint {
  const t = Math.max(0, Math.min(1, tRaw));
  const entryX = getOrbitEntryX(m);
  const bottom = m.height - m.inset;
  const spanX = Math.max(24, entryX - m.restX);
  return evalCubicBezier(
    m.restX,
    m.restY,
    m.restX + spanX * 0.55,
    m.restY,
    entryX - spanX * 0.45,
    bottom,
    entryX,
    bottom,
    t,
  );
}

/**
 * Плавное спиральное затягивание стрелки в центр воронки (в том же направлении вращения, без разворота).
 */
export function sampleVortexSpiral(
  m: OrbitMetrics,
  startPoint: OrbitPoint,
  tRaw: number,
): OrbitPoint & { scale: number; opacity: number } {
  const t = Math.max(0, Math.min(1, tRaw));
  const cx = m.width / 2;
  const cy = m.height / 2;
  const dx0 = startPoint.x - cx;
  const dy0 = startPoint.y - cy;
  const r0 = Math.hypot(dx0, dy0);
  const theta0 = Math.atan2(dy0, dx0);

  // Ускоряющееся схождение по спирали против часовой стрелки (в направлении орбиты)
  const easeIn = t * t;
  const radius = r0 * Math.pow(1 - t, 1.45);
  const deltaTheta = -Math.PI * 2.35 * (0.35 * t + 0.65 * easeIn);
  const theta = theta0 + deltaTheta;
  const x = cx + Math.cos(theta) * radius;
  const y = cy + Math.sin(theta) * radius;

  // Касательная к спирали (при t = 0 совпадает с углом startPoint)
  const dt = 0.004;
  const tNext = Math.min(1, t + dt);
  const rNext = r0 * Math.pow(1 - tNext, 1.45);
  const thetaNext = theta0 - Math.PI * 2.35 * (0.35 * tNext + 0.65 * tNext * tNext);
  const vx = cx + Math.cos(thetaNext) * rNext - x;
  const vy = cy + Math.sin(thetaNext) * rNext - y;
  const spiralAngle = vx === 0 && vy === 0 ? startPoint.angleDeg : (Math.atan2(vy, vx) * 180) / Math.PI;
  const blend = Math.min(1, t * 4);
  const angleDeg = lerpAngleDeg(startPoint.angleDeg, spiralAngle, blend);

  const scale = Math.max(0.14, 1 - 0.86 * easeIn);
  const opacity = t >= 1 ? 0 : t < 0.68 ? 1 : Math.max(0, 1 - (t - 0.68) / 0.32);
  return { x, y, angleDeg, scale, opacity };
}

/**
 * Плавный возврат стрелки из любой текущей точки орбиты в исходное положение (restX, restY, 0°).
 */
export function sampleReturnCurve(
  m: OrbitMetrics,
  startPoint: OrbitPoint,
  tRaw: number,
): OrbitPoint {
  const t = Math.max(0, Math.min(1, tRaw));
  // Ease-out cubic для мягкой посадки в исходную точку
  const e = 1 - Math.pow(1 - t, 3);
  const startRad = (startPoint.angleDeg * Math.PI) / 180;
  const dist = Math.hypot(m.restX - startPoint.x, m.restY - startPoint.y);
  const handle = Math.min(64, Math.max(20, dist * 0.32));

  const p1x = startPoint.x + Math.cos(startRad) * handle;
  const p1y = startPoint.y + Math.sin(startRad) * handle;
  const p2x = m.restX - handle * 0.6;
  const p2y = m.restY;

  const pos = evalCubicBezier(
    startPoint.x,
    startPoint.y,
    p1x,
    p1y,
    p2x,
    p2y,
    m.restX,
    m.restY,
    e,
  );
  // Плавно выравниваем стрелку в горизонтальное положение (0° = вправо) к моменту посадки
  const angleDeg = lerpAngleDeg(startPoint.angleDeg, 0, e);
  return { x: pos.x, y: pos.y, angleDeg };
}

function lerpAngleDeg(fromDeg: number, toDeg: number, t: number): number {
  const diff = ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
  const raw = fromDeg + diff * t;
  const norm = ((((raw) % 360) + 540) % 360) - 180;
  return Object.is(norm, -0) ? 0 : norm;
}

export function pointsToSvgPath(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length < 2) return "";
  let d = `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i]!.x.toFixed(1)} ${points[i]!.y.toFixed(1)}`;
  }
  return d;
}
