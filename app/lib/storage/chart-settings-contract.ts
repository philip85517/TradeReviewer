export const CHART_COLOR_SCHEMES = ["teal-red", "green-red", "blue-orange", "red-green"] as const;

export type ChartSettings = {
  version: 1;
  showGrid: boolean;
  showVolume: boolean;
  showExecutions: boolean;
  showAverageCost: boolean;
  colorScheme: typeof CHART_COLOR_SCHEMES[number];
};

export const DEFAULT_CHART_SETTINGS: ChartSettings = {
  version: 1,
  showGrid: true,
  showVolume: true,
  showExecutions: true,
  showAverageCost: true,
  colorScheme: "teal-red",
};

export function isChartSettings(value: unknown): value is ChartSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.version === 1 &&
    typeof candidate.showGrid === "boolean" &&
    typeof candidate.showVolume === "boolean" &&
    typeof candidate.showExecutions === "boolean" &&
    typeof candidate.showAverageCost === "boolean" &&
    CHART_COLOR_SCHEMES.some(scheme => candidate.colorScheme === scheme)
  );
}
