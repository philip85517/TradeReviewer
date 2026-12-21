import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "TradeReview — 历史交易复盘",
  description:
    "在不泄露未来行情的前提下，逐根回放历史交易，复盘当时的判断、执行与风险。",
};

export default async function Home({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = (await searchParams) ?? {};
  const prototype = params.prototype;
  const variantParam = params.variant;
  const variant = Array.isArray(variantParam) ? variantParam[0] : variantParam;

  if (process.env.NODE_ENV !== "production" && prototype === "strategy" && (variant === "A" || variant === "B")) {
    const { StrategyPrototype } = await import("./components/strategy-prototype/strategy-prototype");
    return <StrategyPrototype variant={variant} />;
  }

  if (process.env.NODE_ENV !== "production" && prototype === "strategy-create" && variant === "A") {
    const { CreationPrototype } = await import("./components/strategy-prototype/creation-prototype");
    return <CreationPrototype />;
  }

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined) query.append(key, item);
      }
    } else if (value !== undefined) {
      query.set(key, value);
    }
  }

  redirect(query.toString() ? `/home?${query.toString()}` : "/home");
}
