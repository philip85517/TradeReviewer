import type { TradeExecution } from "./types";

type Source = TradeExecution["source"];
type Field = "statementPositions" | "positionEvents" | "timeCandidates";
type Block = { [K in Field | "openingPosition"]?: number };
type Line = Omit<TradeExecution, "instrument" | "source"> & {
  instrument: number;
  source: Omit<Source, keyof Block> & Block;
};
export type EffectiveArchive = {
  instruments: TradeExecution["instrument"][];
  values: { [K in Field]: NonNullable<Source[K]>[] };
  lines: Line[];
};

function dictionary<T>(items: T[]) {
  const offsets = new Map<string, number>();
  return (item: T) => {
    const key = JSON.stringify(item);
    const previous = offsets.get(key);
    if (previous !== undefined) return previous;
    const offset = items.push(item) - 1;
    offsets.set(key, offset);
    return offset;
  };
}

// Worker input has already crossed the JSON boundary. Do not reorder the
// source fields: a subsequent import compares each serialized fill.
export function packEffective(rows: TradeExecution[]): EffectiveArchive {
  const archive: EffectiveArchive = {
    instruments: [], lines: [], values: { statementPositions: [], positionEvents: [], timeCandidates: [] },
  };
  const instrument = dictionary(archive.instruments);
  const positions = dictionary(archive.values.statementPositions);
  const events = dictionary(archive.values.positionEvents);
  const times = dictionary(archive.values.timeCandidates);
  for (const row of rows) {
    const s = row.source;
    const source = { ...s } as unknown as Line["source"];
    if (s.statementPositions != null) source.statementPositions = positions(s.statementPositions);
    if (s.openingPosition != null) {
      const offset = s.statementPositions?.indexOf(s.openingPosition);
      if (offset === undefined || offset < 0) throw Error("Unbound opening position");
      source.openingPosition = offset;
    }
    if (s.positionEvents != null) source.positionEvents = events(s.positionEvents);
    if (s.timeCandidates != null) source.timeCandidates = times(s.timeCandidates);
    archive.lines.push({ ...row, instrument: instrument(row.instrument), source });
  }
  return archive;
}

function at<T>(list: T[] | undefined, offset: number, array: boolean): T {
  const item = list?.[offset];
  if (!Array.isArray(list) || !Number.isInteger(offset) || offset < 0 || !item ||
      typeof item !== "object" || Array.isArray(item) !== array) throw Error("Invalid effective reference");
  return item;
}

// The caller owns this single-use, digest-verified response. Shared objects
// stay private until the evidence publication has recursively frozen them.
export function takeEffective(archive: EffectiveArchive): TradeExecution[] {
  const { lines, values, instruments } = archive;
  if (!Array.isArray(lines)) throw Error("Missing effective fills");
  for (const line of lines) {
    const row = line as unknown as TradeExecution;
    row.instrument = at(instruments, line.instrument, false);
    const s = line.source;
    if (s.statementPositions != null) row.source.statementPositions = at(values.statementPositions, s.statementPositions, true);
    if (s.openingPosition != null) row.source.openingPosition = at(row.source.statementPositions, s.openingPosition, false);
    if (s.positionEvents != null) row.source.positionEvents = at(values.positionEvents, s.positionEvents, true);
    if (s.timeCandidates != null) row.source.timeCandidates = at(values.timeCandidates, s.timeCandidates, true);
  }
  return lines as unknown as TradeExecution[];
}
