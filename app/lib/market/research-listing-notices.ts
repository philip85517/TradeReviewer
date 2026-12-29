import { Temporal } from "@js-temporal/polyfill";
import { strictInstant } from "./research-calendar";

// Issuer documents are partial corroboration. A warning is not an exit, and a
// published delisting date does not establish execution or settlement status.
const filings = [
  {
    symbol: "600220",
    kind: "riskWarning",
    announcedOn: "2024-06-12",
    through: "2024-06-11",
    document: "1220324146",
    sha256: "a02be68387d90353f16e2a88761b6105b4d9ca5abbab4bad69f23af0d1e4190c",
  },
  {
    symbol: "600220",
    kind: "riskWarning",
    announcedOn: "2024-06-13",
    through: "2024-06-12",
    document: "1220338270",
    sha256: "dfb5fd0dabea77de02cd42ae89b3f02def1b409b76bd3ed1ea265859f7005d95",
  },
  {
    symbol: "600220",
    kind: "suspension",
    announcedOn: "2024-06-14",
    startsOn: "2024-06-14",
    document: "1220348438",
    sha256: "6049aed02a11ed3bce249a9c96881f2ae977ff326ad4fcf652380cc9e085a8d4",
  },
  {
    symbol: "600220",
    kind: "delistingNotice",
    announcedOn: "2024-07-04",
    delistingOn: "2024-07-10",
    document: "1220527036",
    sha256: "70b5ae76a2e93b0845b95c33e8d1737f7192c6d25ca11375c9ff817e7a2decff",
  },
  {
    symbol: "600836",
    kind: "riskWarning",
    announcedOn: "2024-06-12",
    document: "1220324153",
    sha256: "672a5cd299b4194be328e58934d99c21ea83a62bc92630e36221d6369b545e2c",
  },
  {
    symbol: "600836",
    kind: "delistingNotice",
    announcedOn: "2024-07-05",
    delistingOn: "2024-07-11",
    document: "1220534953",
    sha256: "7700d77bf6cbb4af3772e9081a311d7d7b77b46a9164301e9a9386a103246ece",
  },
  // Do not project the final suspension interval back into the earlier
  // filings. Only the resumption notice confirms its end and planned restart.
  {
    symbol: "603042",
    kind: "suspension",
    announcedOn: "2025-10-20",
    startsOn: "2025-10-20",
    document: "1224720109",
    sha256: "20f427875acf5b50ce9697880c49667d994090f7a0624680211ccd72a0f1b46b",
  },
  {
    symbol: "603042",
    kind: "continuedSuspension",
    announcedOn: "2025-10-22",
    startsOn: "2025-10-22",
    document: "1224723556",
    sha256: "8a8dd4900b521ac341d50520f14ce16df4aded6b9c02184b4fc58710f133254b",
  },
  {
    symbol: "603042",
    kind: "resumptionNotice",
    announcedOn: "2025-10-25",
    suspensionThrough: "2025-10-24",
    resumesOn: "2025-10-27",
    document: "1224735417",
    sha256: "cc9dc683fb24cd30f679e4a048231f7b29a21176fc5f76633de8b1fa7d1c50f4",
  },
] as const;

export function listingDiagnostics(
  identity: { market: string; symbol: string; instrumentId: string },
  cutoff: number,
) {
  if (identity.market !== "CN-SH" || identity.instrumentId !== `CN-SH:${identity.symbol}`)
    return {};
  const notices = filings.flatMap((filing) => {
    if (filing.symbol !== identity.symbol) return [];
    // Archive timestamps are date labels, not verified first-publication instants.
    const visibleFrom = Temporal.PlainDate.from(filing.announcedOn).add({ days: 1 }).toString() + "T00:00:00+08:00";
    if (cutoff < strictInstant(visibleFrom)) return [];
    const url = `https://static.cninfo.com.cn/finalpage/${filing.announcedOn}/${filing.document}.PDF`;
    return [{ ...filing, url, visibleFrom }];
  });
  if (!notices.length) return {};
  return {
    listingNotices: {
      coverage: "partial",
      exactPublicationTime: "unverified",
      revisions: "unverified",
      usageRights: "unverified",
      eligible: false,
      notices,
    },
  } as const;
}
