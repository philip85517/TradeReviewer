import Decimal from "decimal.js";

type Money = string | Decimal | undefined;

export function amount(value: Money) {
  if (value == null || value === "") return "—";
  const d = new Decimal(value);
  if (!d.isFinite()) return "—";
  const [whole, cents] = d.toFixed(2).split(".");
  return "¥" + whole.replace(/\B(?=(\d{3})+$)/g, ",") + "." + cents;
}

export function compactAmount(value: Money) {
  if (!value) return amount(value);
  const d = new Decimal(value);
  if (!d.isFinite() || d.abs().lt(10000)) return amount(d);
  const large = d.abs().gte(100000000);
  return "¥" + d.div(large ? 100000000 : 10000).toFixed(2) + (large ? "亿" : "万");
}

export function readableAmount(value: Money) {
  const full = amount(value);
  const short = compactAmount(value);
  if (short === full) return full;
  return (
    <span tabIndex={0} className="rp-amount" aria-label={full}>
      <span>{short}</span>
      <span>{full}</span>
    </span>
  );
}
