import Decimal from "decimal.js";

export function reportPercent(
  value: string | Decimal | null,
  unit = "%",
  digits = 2,
  signed = false,
) {
  if (value === null) return "—";
  const n = new Decimal(value);
  if (!n.isZero() && n.abs().lt("0.000001")) return (n.lt(0) ? ">-0.000001" : "<0.000001") + unit;
  const precision = !n.isZero() && n.abs().lt("0.005") ? 6 : digits;
  return (signed && n.gt(0) ? "+" : "") + n.toFixed(precision) + unit;
}
