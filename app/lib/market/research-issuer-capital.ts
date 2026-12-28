import type { preflightDaily } from "./research-preflight";

// The archive supplies a disclosure day only. Use the following Shanghai midnight.
const dayMs = 86_400_000;
function disclosure(name: string, page: number, reportedOn: string, id: string, sha256: string) {
  const nextDay = new Date(Date.parse(reportedOn) + dayMs).toISOString().slice(0, 10);
  return {
    notice: `浦发银行 ${name} 第${page}页`,
    url: `https://static.cninfo.com.cn/finalpage/${reportedOn}/${id}.PDF`,
    sha256,
    reportedOn,
    visibleFrom: nextDay + "T00:00:00+08:00",
  };
}

const notice2024_015 = disclosure(
  "临2024-015",
  2,
  "2024-04-03",
  "1219502694",
  "1cbe9743d704d8bcb65b0035d4fa1224eae8464a94f05e138450cd7e35ea6529",
);
const q1Report = disclosure(
  "2024年第一季度报告",
  11,
  "2024-04-30",
  "1219910201",
  "e463334925ef3abc2cae39758180777f875e22fa073d5fa34cdab9eb022ab358",
);
const notice2024_034 = disclosure(
  "临2024-034",
  2,
  "2024-07-02",
  "1220510716",
  "fc1dbe91a4c2203b05afa4921c869b2fc07d7a836cc8950acfffa238ae3e49ac",
);
const notice2025_059 = disclosure(
  "临2025-059",
  2,
  "2025-10-10",
  "1224703126",
  "5090a879e34a745e4456f987d185c3e15bc9fbb4d40b637b6fc9eaf5a558dc9c",
);
const notice2025_060 = disclosure(
  "临2025-060",
  2,
  "2025-10-14",
  "1224709779",
  "fac9b62fbff557c966ce8b48a971df1125d5a7ab2384dc0de4e8ee63fa1b1528",
);
const notice2025_061 = disclosure(
  "临2025-061",
  2,
  "2025-10-17",
  "1224716343",
  "eb4b4a02d74b93f0630b202a1bd2ef5142dc741408c949543150849bc8c38323",
);
const notice2025_063 = disclosure(
  "临2025-063",
  2,
  "2025-10-18",
  "1224719400",
  "ec007bd69aecee8e98a81fe42ac6b745769ca717d462505c8f6f8134fffb1b3b",
);
const notice2025_064 = disclosure(
  "临2025-064",
  2,
  "2025-10-25",
  "1224736177",
  "da49582111905f8f9d2f3cddc677720759268c206f2cb32368cece2c2c689472",
);

const notice2025_065 = disclosure(
  "临2025-065",
  2,
  "2025-10-29",
  "1224754276",
  "7d030c22168446f76ee8906af62ebb50c207dd8ecb1b46a22dc5b2c962e27c60",
);

// Newest basis first. Each point lists the earliest verified disclosure first.
const points = [
  { basisDate: "2025-10-27", shares: "33305838300", sources: [notice2025_065] },
  { basisDate: "2025-10-24", shares: "33305769783", sources: [notice2025_064] },
  { basisDate: "2025-10-23", shares: "33187026772", sources: [notice2025_064] },
  { basisDate: "2025-10-17", shares: "32693020951", sources: [notice2025_063, notice2025_064] },
  { basisDate: "2025-10-16", shares: "32503243105", sources: [notice2025_063] },
  { basisDate: "2025-10-15", shares: "32379678541", sources: [notice2025_061] },
  { basisDate: "2025-10-13", shares: "31828841478", sources: [notice2025_060, notice2025_063] },
  { basisDate: "2025-10-10", shares: "31378674186", sources: [notice2025_060] },
  { basisDate: "2025-09-30", shares: "31354686988", sources: [notice2025_059, notice2025_065] },
  { basisDate: "2024-06-30", shares: "29352177375", sources: [notice2024_034] },
  { basisDate: "2024-03-31", shares: "29352177224", sources: [notice2024_015, q1Report] },
];

function evidence(point: (typeof points)[number], through: number) {
  const [first, ...others] = point.sources;
  return {
    shares: point.shares,
    ...first,
    corroboration: others
      .filter((source) => Date.parse(source.visibleFrom) <= through)
      .map((source) => ({ ...source })),
    eligible: false as const,
    issues: ["authorization", "exactPublicAt", "revisionEvidence", "registryFinality"],
  };
}

export function issuerDiagnostics(report: ReturnType<typeof preflightDaily>, cutoff: number) {
  if (report.market !== "CN-SH" || report.symbol !== "600000")
    return { issuerCapital: [], latestKnownCapital: [] };

  const issuerCapital = report.rows.flatMap(({ tradingDate: date, historicalShareBasis }) => {
    const exact = points.find((p) => p.basisDate === date);
    if (!exact || Date.parse(exact.sources[0].visibleFrom) > cutoff) return [];
    return [
      {
        date,
        ...evidence(exact, cutoff),
        comparison: !historicalShareBasis
          ? "missing"
          : historicalShareBasis === exact.shares
            ? "match"
            : "mismatch",
      },
    ];
  });

  // Context only. A later audit may corroborate an exact date, never rewrite what was known then.
  const latestKnownCapital = report.rows.flatMap(({ tradingDate: date }) => {
    const through = Math.min(cutoff, Date.parse(date + "T00:00:00+08:00"));
    const point = points.find((p) => p.basisDate < date && Date.parse(p.sources[0].visibleFrom) <= through);
    if (!point) return [];
    return [
      {
        date,
        basisDate: point.basisDate,
        ageDays: (Date.parse(date) - Date.parse(point.basisDate)) / dayMs,
        ...evidence(point, through),
      },
    ];
  });
  return { issuerCapital, latestKnownCapital };
}
