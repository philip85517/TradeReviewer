import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Contributions } from "./report";

afterEach(cleanup);

function attribution(values: (string | null)[], fees: string, cashContribution: string, pnl: string | null) {
  const contributions = values.map((gross, i) => ({
    instrumentId: String(i), gross, net: gross, fees: "0", pct: null, grossPct: null,
  }));
  const { container } = render(<Contributions r={{ contributions, fees, cashContribution, pnl }} />);
  const rows = Array.from(container.querySelectorAll(".sr-bar"));
  return {
    labels: rows.map(row => row.querySelector("span")?.textContent),
    bars: rows.map(row => row.querySelector("i")?.style),
    total: container.querySelector("p:last-child")?.textContent,
  };
}

it("keeps sub-cent attribution, fees, dividends and total distinct from zero and missing valuations", () => {
  const { labels, bars, total } = attribution(["0.0002", "-0.0001", "-0", null], "0.00004", "0.00001", "0.00007");
  expect(labels).toEqual(["¥0.0002", "¥-0.0001", "¥0.00", "—", "¥-0.00004", "¥0.00001"]);
  expect(bars[0]?.bottom).toBe("50%");
  expect(bars[1]?.top).toBe("50%");
  expect(bars[1]?.height).toBe("17%");
  expect(bars.slice(2, 4)).toEqual([undefined, undefined]);
  expect(total).toContain("合计 ¥0.00007");
});

it("scales beyond binary number range while preserving ordinary yuan rounding", () => {
  const { labels, bars, total } = attribution(["-1e400", "5e399", "1234.565", "-1e-400"], "0", "0", null);
  expect(labels).toEqual(["¥-1e+400", "¥5e+399", "¥1,234.57", "¥-1e-400", "¥0.00", "¥0.00"]);
  expect(bars[0]?.height).toBe("34%");
  expect(bars[1]?.height).toBe("17%");
  expect(bars[3]?.top).toBe("50%");
  expect(total).toContain("合计 —");
});
