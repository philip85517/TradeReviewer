import { expect, test } from "vitest";
import { publicActions } from "./research-public-actions";

const at = (cutoff: string) => publicActions("600000", "CN-SH", cutoff);

test("an annual proposal contains no future implementation details", () => {
  const june = at("2024-06-14T16:00:00+08:00");
  expect(june.notices.filter((n) => n.fiscalYear === 2023)).toEqual([
    expect.objectContaining({ stage: "proposal", grossCnyPerShare: 0.321 }),
  ]);
  expect(JSON.stringify(june)).not.toContain("2024-07");
  expect(at("2024-07-11T15:59:59.999Z")).toEqual(june);
  expect(at("2024-07-11T16:00:00Z").notices.at(-1)).toMatchObject({
    stage: "implementation",
    announcedOn: "2024-07-11",
    visibleFrom: "2024-07-12T00:00:00+08:00",
    recordDate: "2024-07-17",
    exDate: "2024-07-18",
    paymentDate: "2024-07-18",
  });
});

test("the two warm-up periods include separate gross ordinary-share dividend schedules", () => {
  const report = at("2025-10-24T16:00:00+08:00");
  const schedules = report.notices.filter((n) => n.stage === "implementation");
  expect(schedules.map((n) => [n.recordDate, n.exDate, n.paymentDate, n.grossCnyPerShare])).toEqual([
    ["2023-07-20", "2023-07-21", "2023-07-21", 0.32],
    ["2024-07-17", "2024-07-18", "2024-07-18", 0.321],
    ["2025-07-15", "2025-07-16", "2025-07-16", 0.41],
  ]);
  expect(report).toMatchObject({
    coverage: "partial",
    eligible: false,
    revisions: "unverified",
    usageRights: "unverified",
  });
  expect(at("2023-04-10T00:00:00Z").notices).toEqual([]);
  expect(publicActions("600000", "CN-SZ", "2025-10-24T08:00:00Z").notices).toEqual([]);
  expect(publicActions("600001", "CN-SH", "2025-10-24T08:00:00Z").notices).toEqual([]);
  expect(() => at("2025-10-24T16:00:00")).toThrow(RangeError);
});
