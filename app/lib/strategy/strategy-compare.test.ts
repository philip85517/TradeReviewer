import { expect, it } from "vitest";
import { compareGroups } from "./strategy-compare";

function group(first: number, ...assets: (string | null)[]) {
  return {
    selected: true,
    partial: false,
    days: assets.map((netAsset, i) => ({ date: "d" + (first + i), netAsset })),
  };
}

it("rebases G at the first common close and ranks only common-period gains", () => {
  const { dates, rows } = compareGroups([group(1, "150", "102", "105"), group(2, "200", "204", "500")]);
  expect(dates).toEqual(["d2", "d3"]);
  expect(rows[0].nav[0]).toBe("1");
  expect(rows[0].nav[1]).toMatch(/^1\.02941176470588235/);
  expect(rows[0].returnPct).toMatch(/^2\.941176470588235/);
  expect(rows[0].rank).toBe(1);
  expect(rows[1]).toMatchObject({ nav: ["1", "1.02"], returnPct: "2", rank: 2 });
});

it("keeps five rows and lets a partial group constrain dates without competing", () => {
  const { dates, rows } = compareGroups([
    group(1, "99", "100", "99"),
    { ...group(4, "100"), failure: "执行失败" },
    { ...group(2, "100", "200"), partial: true },
    { ...group(5, "101"), selected: false },
    group(1, "70", "200", "200"),
  ]);
  expect(dates).toEqual(["d2", "d3"]);
  expect(rows.map(r => r.rank)).toEqual([2, null, null, null, 1]);
  expect(rows.map(r => r.returnPct)).toEqual(["-1", null, "100", null, "0"]);
  expect(rows[1]).toMatchObject({ reason: "执行失败", nav: [null, null] });
  expect(rows[2].reason).toContain("部分");
  expect(rows[3]).toMatchObject({ reason: "未选择", nav: [null, null] });
});

it("trims unavailable boundary closes and breaks every line at internal gaps", () => {
  const { dates, rows, message } = compareGroups([
    group(1, "3", "4", "5", "6", "8", "9"),
    { ...group(1), days: [
      { date: "d1", netAsset: "6", market: false },
      { date: "d2", netAsset: "8" },
      { date: "d4", netAsset: null },
      { date: "d5", netAsset: "4" },
      { date: "d6", netAsset: "9", execution: false },
    ] },
  ]);
  expect(dates).toEqual(["d2", "d3", "d4", "d5"]);
  expect(message).toContain("缺口");
  expect(rows.map(r => r.nav)).toEqual([["1", null, null, "2"], ["1", null, null, "0.5"]]);
  expect(rows.every(r => r.rank === null && r.returnPct === null)).toBe(true);
});

it("explains a single point, disjoint ranges, zero denominator and insufficient groups", () => {
  const a = group(1, "100", "110");
  for (const [other, expected] of [
    [group(2, "200"), ["d2"]],
    [group(3, "200"), []],
    [group(1, "0", "20"), ["d1", "d2"]],
  ] as const) {
    const { dates, rows, message } = compareGroups([a, other]);
    expect(dates).toEqual(expected);
    expect(message).toBeTruthy();
    expect(rows.every(r => r.rank === null && r.returnPct === null)).toBe(true);
  }
  expect(compareGroups([a]).rows[0]).toMatchObject({ rank: null, returnPct: "10" });
  expect(compareGroups([]).message).toBeTruthy();
});

it("preserves tiny gains and awards tied ranks across more than four eligible groups", () => {
  const { rows } = compareGroups(["1", "1.0000000000000000000001", "1", "0.95", "0"]
    .map(asset => group(1, "1", asset)));
  expect(rows.map(r => r.rank)).toEqual([2, 1, 2, 4, 5]);
  expect(rows[1].returnPct).toBe("0.00000000000000000001");
});
