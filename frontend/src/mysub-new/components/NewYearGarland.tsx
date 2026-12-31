type GarlandBulb = {
  id: number;
  tone: "gold" | "ice" | "champagne" | "warm";
  delaySec: number;
  dropPx: number;
};

const GARLAND_BULBS: GarlandBulb[] = [
  { id: 1, tone: "gold", delaySec: 0.0, dropPx: 1 },
  { id: 2, tone: "ice", delaySec: 0.45, dropPx: 2 },
  { id: 3, tone: "champagne", delaySec: 0.9, dropPx: 1 },
  { id: 4, tone: "warm", delaySec: 1.35, dropPx: 0 },
  { id: 5, tone: "ice", delaySec: 0.25, dropPx: 2 },
  { id: 6, tone: "gold", delaySec: 0.7, dropPx: 1 },
  { id: 7, tone: "champagne", delaySec: 1.15, dropPx: 2 },
  { id: 8, tone: "ice", delaySec: 1.6, dropPx: 1 },
  { id: 9, tone: "gold", delaySec: 0.35, dropPx: 0 },
  { id: 10, tone: "warm", delaySec: 0.8, dropPx: 2 },
  { id: 11, tone: "ice", delaySec: 1.25, dropPx: 1 },
  { id: 12, tone: "champagne", delaySec: 1.7, dropPx: 2 },
  { id: 13, tone: "gold", delaySec: 0.15, dropPx: 1 },
  { id: 14, tone: "ice", delaySec: 0.6, dropPx: 0 },
  { id: 15, tone: "warm", delaySec: 1.05, dropPx: 2 },
  { id: 16, tone: "gold", delaySec: 1.5, dropPx: 1 },
  { id: 17, tone: "ice", delaySec: 0.5, dropPx: 2 },
  { id: 18, tone: "champagne", delaySec: 0.95, dropPx: 1 },
];

type Props = {
  active?: boolean;
};

export default function NewYearGarland({ active = true }: Props) {
  if (!active) return null;

  return (
    <div className="mn-ny-garland" aria-hidden="true">
      <span className="mn-ny-garland__wire" />
      <span className="mn-ny-garland__reflection" />
      <div className="mn-ny-garland__bulbs">
        {GARLAND_BULBS.map((bulb) => (
          <span
            key={bulb.id}
            className={`mn-ny-bulb mn-ny-bulb--${bulb.tone}`}
            style={
              {
                "--mn-bulb-delay": `${bulb.delaySec}s`,
                "--mn-bulb-drop": `${bulb.dropPx}px`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
    </div>
  );
}
