import type { ColorType, IChartApi } from "lightweight-charts";

// Repaint the existing chart without replacing its time scale, drawings or candle scheme.
export function watchReplayPalette(chart: IChartApi, solid: ColorType.Solid, background: string) {
  const root = document.documentElement;
  const update = () => {
    const style = getComputedStyle(root);
    const read = (key: string, fallback: string) => style.getPropertyValue(key).trim() || fallback;
    const grid = read("--lens-grid", "#1c2634");
    const border = read("--lens-grid", "#273345");
    const cross = {
      color: read("--lens-crosshair", "#52657e"),
      labelBackgroundColor: read("--lens-solid", "#2f80ed"),
    };
    chart.applyOptions({
      layout: {
        background: { type: solid, color: read("--lens-plot", background) },
        textColor: read("--lens-axis", "#8392a7"),
      },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      crosshair: { vertLine: cross, horzLine: cross },
      rightPriceScale: { borderColor: border },
      timeScale: { borderColor: border },
    });
  };
  const observer = new MutationObserver(update);
  observer.observe(root, { attributeFilter: ["data-theme"] });
  if (root.dataset.theme === "light") update();
  return () => observer.disconnect();
}
