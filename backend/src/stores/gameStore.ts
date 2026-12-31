export type RouletteUiMode = "wheel" | "case";

export function normalizeRouletteUiMode(raw: unknown): RouletteUiMode {
  return raw === "case" ? "case" : "wheel";
}

export type RoulettePrizeRow = {
  id: string;
  title: string;
  type: string;
  value: number;
  chance_percent: number;
  active: boolean;
  color: string;
  icon: string;
  win_text: string;
  sort_order: number;
  archived: boolean;
  created_at: string;
  updated_at: string;
};
