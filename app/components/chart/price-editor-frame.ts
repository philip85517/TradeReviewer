import type { ProjectedPoint } from "../../lib/chart/drawing-geometry";
import { anchorBounds, fits, placeBox, type PriceBox, type ScreenBox } from "./price-boxes";

/**
 * Resolves the floating price-note editor against the chart's screen-space
 * obstacles. The anchor dot is kept as an obstacle as well as the supplied
 * legend/execution/price boxes, so a wide editor cannot cover its own leader.
 */
export function priceEditorFrame(
  box: PriceBox,
  anchor: ProjectedPoint,
  plot: { width: number; height: number },
  obstacles: readonly ScreenBox[],
): ScreenBox {
  const width = Math.max(0, Math.min(258, plot.width - 12));
  const regularHeight = Math.min(plot.height, plot.width < 360 ? 116 : 152);
  const occupied = [...obstacles, anchorBounds(anchor)];
  const preferred = (height: number): ScreenBox => ({
    x: box.center.x - width / 2,
    y: box.center.y - height / 2,
    w: width,
    h: height,
  });

  const regular = placeBox(preferred(regularHeight), plot, occupied);
  // Leave the lower-left chart attribution visible in the narrow layout.
  if (plot.width >= 256 && plot.width < 360 && regular.x < 52 && regular.y + regular.h > plot.height - 36) {
    const inset = { ...regular, x: 52, w: plot.width - 52 };
    if (fits(inset, occupied)) return inset;
  }
  if (fits(regular, occupied) || regularHeight <= 108) return regular;
  return placeBox(preferred(108), plot, occupied);
}
