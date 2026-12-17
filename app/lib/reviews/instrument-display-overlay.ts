import type { ResolvedInstrument } from "../instruments/metadata-contracts";
import type { InstrumentTradeSummary } from "../trades/instruments";
import type { StoredInstrument } from "../storage/sqlite-contracts";

function localizedNameOf(instrument: StoredInstrument) {
  return instrument.localizedName ?? instrument.metadata?.localizedName;
}

/**
 * Projects canonical and localized names onto library summaries without changing
 * the execution objects or their canonical/original names.
 */
export function overlayStoredInstrumentMetadata<T extends Pick<InstrumentTradeSummary, "instrument">>(
  summaries: T[],
  storedInstruments: StoredInstrument[],
) {
  const storedById = new Map(storedInstruments.map((instrument) => [instrument.id, instrument]));
  return summaries.map((summary) => {
    const stored = storedById.get(summary.instrument.id);
    if (!stored || stored.market !== summary.instrument.market) return summary;
    const localizedName = localizedNameOf(stored);
    const name = stored.name?.trim() || summary.instrument.name;
    return localizedName || name !== summary.instrument.name
      ? {
          ...summary,
          instrument: {
            ...summary.instrument,
            name,
            ...(localizedName && { localizedName }),
          },
        }
      : summary;
  });
}

export function localizedInstrumentOverlay(
  instrument: StoredInstrument,
  metadata: Pick<ResolvedInstrument, "localizedName">,
): StoredInstrument {
  return metadata.localizedName
    ? { ...instrument, localizedName: metadata.localizedName }
    : instrument;
}
