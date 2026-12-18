import type { TradeEpisode } from "../../lib/trades/types";

/** An unresolved inventory leg is not evidence of an actual holding. */
export function episodePositionLabel({ status, directionKnown }: Pick<TradeEpisode, "status" | "directionKnown">) {
  if (status === "closed") return "已平仓";
  return directionKnown === false ? "持仓待核对" : "持仓中";
}
