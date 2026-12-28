import { describe, expect, it } from "vitest";

import { researchWindow, strictInstant, type ResearchCalendar } from "./research-calendar";

const calendar: ResearchCalendar = {
  timeZone: "America/New_York",
  coveredThrough: "2024-04-30",
  sessions: [
    {
      date: "2024-01-31",
      openAt: "2024-01-31T09:30:00-05:00",
      closeAt: "2024-01-31T16:00:00-05:00",
      weekEnd: false,
    },
    {
      date: "2024-02-01",
      openAt: "2024-02-01T09:30:00-05:00",
      closeAt: "2024-02-01T16:00:00-05:00",
      weekEnd: false,
    },
    {
      date: "2024-02-02",
      openAt: "2024-02-02T09:30:00-05:00",
      closeAt: "2024-02-02T16:00:00-05:00",
      weekEnd: true,
    },
    {
      date: "2024-02-05",
      openAt: "2024-02-05T09:30:00-05:00",
      closeAt: "2024-02-05T16:00:00-05:00",
      weekEnd: false,
    },
    {
      date: "2024-02-06",
      openAt: "2024-02-06T09:30:00-05:00",
      closeAt: "2024-02-06T16:00:00-05:00",
      weekEnd: false,
    },
    {
      date: "2024-02-07",
      openAt: "2024-02-07T09:30:00-05:00",
      closeAt: "2024-02-07T16:00:00-05:00",
      weekEnd: false,
    },
    {
      date: "2024-02-08",
      openAt: "2024-02-08T09:30:00-05:00",
      closeAt: "2024-02-08T16:00:00-05:00",
      weekEnd: false,
    },
    {
      date: "2024-02-09",
      openAt: "2024-02-09T09:30:00-05:00",
      closeAt: "2024-02-09T16:00:00-05:00",
      weekEnd: true,
    },
    {
      date: "2024-02-29",
      openAt: "2024-02-29T09:30:00-05:00",
      closeAt: "2024-02-29T16:00:00-05:00",
      weekEnd: true,
    },
    {
      date: "2024-04-30",
      openAt: "2024-04-30T09:30:00-04:00",
      closeAt: "2024-04-30T16:00:00-04:00",
      weekEnd: true,
    },
  ],
};

describe("strictInstant", () => {
  it("returns epoch milliseconds for an offset ISO instant", () => {
    expect(strictInstant("2024-03-11T13:30:00-04:00")).toBe(Date.parse("2024-03-11T17:30:00Z"));
  });

  it("rejects timestamps without an explicit offset", () => {
    expect(() => strictInstant("2024-03-11T13:30:00")).toThrow();
    expect(() => strictInstant("2024-03-11T13:30:00.1234Z")).toThrow();
    expect(() => strictInstant("2024-03-11T13:30:00,0009+08:00")).toThrow();
    expect(() => strictInstant("2024-03-11T13:30:60+08:00")).toThrow();
  });
});

describe("researchWindow", () => {
  it("starts at the last complete session and uses calendar-month clamping", () => {
    expect(researchWindow(calendar, "2024-01-31T17:00:00-05:00", "1m", false)).toEqual({
      nominalEnd: "2024-02-29",
      actualEnd: "2024-02-29",
      start: "2024-01-31",
      dates: [
        "2024-02-01",
        "2024-02-02",
        "2024-02-05",
        "2024-02-06",
        "2024-02-07",
        "2024-02-08",
        "2024-02-09",
        "2024-02-29",
      ],
      partial: false,
    });
  });

  it("keeps the T0 local time when deciding whether a close is complete", () => {
    expect(researchWindow(calendar, "2024-02-02T15:59:59-05:00", "1w", false).start).toBe("2024-02-01");
    expect(researchWindow(calendar, "2024-02-02T16:00:00-05:00", "1w", false).start).toBe("2024-02-02");
  });

  it("requires explicit partial coverage and reports the actual end", () => {
    const short = {
      ...calendar,
      coveredThrough: "2024-02-07",
      sessions: calendar.sessions.filter((session) => session.date <= "2024-02-07"),
    };
    expect(() => researchWindow(short, "2024-01-31T17:00:00-05:00", "1m", false)).toThrow(/coverage|覆盖/i);
    expect(researchWindow(short, "2024-01-31T17:00:00-05:00", "1m", true)).toMatchObject({
      nominalEnd: "2024-02-29",
      actualEnd: "2024-02-07",
      partial: true,
    });
  });

  it("validates dates, real ordering, offsets and explicit week ends", () => {
    expect(() =>
      researchWindow(
        { ...calendar, sessions: [{ ...calendar.sessions[0]!, date: "2024-02-30" }] },
        "2024-01-31T17:00:00-05:00",
        "1w",
        false,
      ),
    ).toThrow();
    expect(() =>
      researchWindow(
        { ...calendar, sessions: [...calendar.sessions].reverse() },
        "2024-01-31T17:00:00-05:00",
        "1w",
        false,
      ),
    ).toThrow();
    expect(() =>
      researchWindow(
        { ...calendar, sessions: calendar.sessions.map((s, i) => (i === 1 ? { ...s, weekEnd: true } : s)) },
        "2024-01-31T17:00:00-05:00",
        "1w",
        false,
      ),
    ).toThrow();
    expect(() =>
      researchWindow({ ...calendar, timeZone: "+08:00" }, "2024-01-31T17:00:00-05:00", "1w", false),
    ).toThrow();
    expect(() =>
      researchWindow({ ...calendar, timeZone: "US/Eastern" }, "2024-01-31T17:00:00-05:00", "1w", false),
    ).toThrow();
  });
});

it("uses all five nominal endpoints and never fills a holiday or an incomplete final session", () => {
  const full = { ...calendar, coveredThrough: "2025-01-31" };
  const t0 = "2024-01-31T17:00:00-05:00";
  expect(
    (["1w", "1m", "3m", "6m", "12m"] as const).map((term) => researchWindow(full, t0, term, false).nominalEnd),
  ).toEqual(["2024-02-07", "2024-02-29", "2024-04-30", "2024-07-31", "2025-01-31"]);
  const holiday = {
    ...full,
    sessions: full.sessions.map((s) =>
      s.date === "2024-02-29"
        ? {
            date: "2024-02-28",
            openAt: "2024-02-28T09:30:00-05:00",
            closeAt: "2024-02-28T13:00:00-05:00",
            weekEnd: true,
          }
        : s,
    ),
  };
  expect(researchWindow(holiday, t0, "1m", false).actualEnd).toBe("2024-02-28");
  expect(researchWindow(holiday, "2024-02-28T17:59:59.999Z", "3m", false).start).toBe("2024-02-09");
  expect(researchWindow(holiday, "2024-02-28T18:00:00Z", "3m", false).start).toBe("2024-02-28");
  expect(researchWindow(holiday, "2024-04-30T20:00:00Z", "1w", false).start).toBe("2024-04-30");
  expect(researchWindow(full, "2024-02-01T15:00:00-05:00", "1w", false).actualEnd).toBe("2024-02-07");
  expect(
    researchWindow({ ...full, coveredThrough: "2024-02-20", sessions: full.sessions.slice(0, 8) }, t0, "1m", true),
  ).toMatchObject({ partial: true, actualEnd: "2024-02-09" });
});
