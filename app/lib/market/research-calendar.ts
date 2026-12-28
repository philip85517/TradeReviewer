import { Temporal } from "@js-temporal/polyfill";

export interface ResearchSession {
  date: string;
  openAt: string;
  closeAt: string;
  weekEnd: boolean;
}

export interface ResearchCalendar {
  timeZone: string;
  sessions: ResearchSession[];
  coveredThrough: string;
}

export type ResearchTerm = "1w" | "1m" | "3m" | "6m" | "12m";

export interface ResearchWindow {
  nominalEnd: string;
  actualEnd: string;
  start: string;
  dates: string[];
  partial: boolean;
}

/** Parse only an ISO timestamp carrying an explicit UTC offset or Z. */
export function strictInstant(value: string): number {
  if (
    typeof value !== "string" ||
    !/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ||
    /[.,]\d{4,}(?:Z|[+-])/.test(value) ||
    /T\d{2}:\d{2}:60(?:[.,]|Z|[+-])/.test(value)
  ) {
    throw new RangeError("Timestamp must include an explicit offset");
  }
  try {
    return Temporal.Instant.from(value).epochMilliseconds;
  } catch {
    throw new RangeError(`Invalid instant: ${value}`);
  }
}

function date(value: string): Temporal.PlainDate {
  try {
    const result = Temporal.PlainDate.from(value);
    if (result.toString() !== value) throw new RangeError("non-canonical date");
    return result;
  } catch {
    throw new RangeError(`Invalid calendar date: ${value}`);
  }
}

function localDate(timestamp: string, timeZone: string): Temporal.PlainDate {
  return Temporal.Instant.from(timestamp).toZonedDateTimeISO(timeZone).toPlainDate();
}

function weekStart(value: Temporal.PlainDate): string {
  return value.subtract({ days: value.dayOfWeek - 1 }).toString();
}

function assertCalendar(calendar: ResearchCalendar) {
  if (!calendar || typeof calendar.timeZone !== "string") throw new TypeError("Invalid research calendar");
  try {
    const canonical = new Intl.DateTimeFormat("en-US", { timeZone: calendar.timeZone }).resolvedOptions().timeZone;
    if (!canonical || canonical !== calendar.timeZone || /^[+-]|\d{2}:\d{2}$/.test(calendar.timeZone))
      throw new RangeError("non-canonical time zone");
    Temporal.Now.instant().toZonedDateTimeISO(calendar.timeZone);
  } catch {
    throw new RangeError(`Invalid time zone: ${calendar.timeZone}`);
  }
  const through = date(calendar.coveredThrough);
  let previousDate = "";
  let previousOpen = -Infinity;
  let previousClose = -Infinity;
  for (let i = 0; i < calendar.sessions.length; i++) {
    const session = calendar.sessions[i]!;
    const sessionDate = date(session.date);
    const open = strictInstant(session.openAt);
    const close = strictInstant(session.closeAt);
    if (session.date !== sessionDate.toString() || session.date > through.toString())
      throw new RangeError("Session is outside calendar coverage");
    if (session.date <= previousDate || open <= previousOpen || close <= previousClose || close <= open)
      throw new RangeError("Sessions must be ordered real sessions");
    if (
      localDate(session.openAt, calendar.timeZone).toString() !== session.date ||
      localDate(session.closeAt, calendar.timeZone).toString() !== session.date
    )
      throw new RangeError("Session timestamps do not match local date");
    const next = calendar.sessions[i + 1];
    // A coverage slice may end mid-week, so its final session has no inferable
    // week-end flag. Every boundary with a following session is checkable.
    if (typeof session.weekEnd !== "boolean") throw new Error("Missing week boundary");
    if (next) {
      const expectedWeekEnd = weekStart(date(next.date)) !== weekStart(sessionDate);
      if (session.weekEnd !== expectedWeekEnd) throw new RangeError("Inconsistent weekEnd flag");
    }
    previousDate = session.date;
    previousOpen = open;
    previousClose = close;
  }
  return through;
}

export function researchWindow(
  calendar: ResearchCalendar,
  t0: string,
  term: ResearchTerm,
  allowPartial: boolean,
): ResearchWindow {
  const coveredThrough = assertCalendar(calendar);
  const t0Ms = strictInstant(t0);
  if (!["1w", "1m", "3m", "6m", "12m"].includes(term) || typeof allowPartial !== "boolean")
    throw new Error("Invalid research term");
  const t0Date = Temporal.Instant.from(t0).toZonedDateTimeISO(calendar.timeZone);
  const nominalEnd = t0Date.add(term === "1w" ? { days: 7 } : { months: Number(term.slice(0, -1)) }, {
    overflow: "constrain",
  });
  const candidates = calendar.sessions.filter(
    (session) =>
      strictInstant(session.openAt) > t0Ms &&
      strictInstant(session.closeAt) <= nominalEnd.epochMilliseconds &&
      session.date <= coveredThrough.toString(),
  );
  const coverageShort = coveredThrough.toString() < nominalEnd.toPlainDate().toString();
  if (coverageShort && !allowPartial)
    throw new RangeError(`Calendar coverage ends at ${coveredThrough}, before ${nominalEnd}`);
  const complete = calendar.sessions.filter((session) => strictInstant(session.closeAt) <= t0Ms);
  if (!complete.length) throw new RangeError("No complete session at or before t0");
  const dates = candidates.map((session) => session.date);
  const actualEnd = dates.at(-1) ?? complete.at(-1)!.date;
  return {
    nominalEnd: nominalEnd.toPlainDate().toString(),
    actualEnd,
    start: complete.at(-1)!.date,
    dates,
    partial: coverageShort,
  };
}
