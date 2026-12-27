import type { Instrument } from "../trades/types";
import type { DateRange } from "./coverage-planner";

export type SessionExclusion = (date: string) => boolean;
type Identity = Pick<Instrument, "id" | "market" | "symbol" | "name">;
type ClosedPeriod = readonly [first: string, last: string];
type VerifiedEvent = {
  name: string;
  periods: readonly ClosedPeriod[];
  /** Old ticker/import. Do not apply to a new issuer, or a mixed history. */
  history?: ClosedPeriod;
};

// Exchange-local dates, inclusive. Only whole regular sessions. End dates for
// suspended/delisted securities are bounded to the period checked, not inferred
// from an empty provider response. OTC quotations are a different instrument.
const events: Readonly<Record<string, VerifiedEvent>> = {
  // https://www.hkexnews.hk/listedco/listconews/sehk/2025/0815/2025081502200_c.pdf
  "CN-SH:601088": { name: "中国神华", periods: [["2025-08-04", "2025-08-15"]] },
  // https://www.sse.com.cn/disclosure/listedinfo/announcement/c/new/2025-07-19/688076_20250719_DVIB.pdf
  "CN-SH:688076": { name: "ST诺泰", periods: [["2025-07-21", "2025-07-21"]] },
  // https://disc.static.szse.cn/disc/disk03/finalpage/2024-04-29/1cca52de-0dc3-4db3-8ad6-347ad3315add.PDF
  // https://static.cninfo.com.cn/finalpage/2024-08-02/1220779758.PDF
  "CN-SZ:002610": { name: "ST爱康", periods: [["2024-04-30", "2024-04-30"], ["2024-06-19", "2024-08-01"]] },
  // https://www.hkexnews.hk/listedco/listconews/sehk/2026/0326/2026032600218_c.htm
  // https://www1.hkexnews.hk/listedco/listconews/sehk/2026/0330/2026033000177.htm
  "HK:1357": { name: "美图公司", periods: [["2026-03-26", "2026-03-27"]] },
  // Former DNJR. Trading halted intraday Nov 4. Preserve that session.
  // https://ir.nasdaq.com/news-releases/news-release-details/nasdaq-scheduled-resumption-golden-bull-limited
  // https://www.sec.gov/Archives/edgar/data/1710350/000121390021018773/f20f2020_bitdigitalinc.htm
  "US:BTBT": { name: "Bit Digital, Inc. - Ordinary Share", periods: [["2019-11-05", "2020-03-24"]] },
  // https://ir.nasdaq.com/news-releases/news-release-details/delisting-securities-core-scientific-inc-very-good-food-company
  "US:VGFC": { name: "The Very Good Food Company Inc", periods: [["2023-01-23", "2023-02-28"]] },
  // https://www.sec.gov/Archives/edgar/data/1764757/000110465926042350/didi-20251231x20f.htm
  "US:DIDI": { name: "滴滴(已退市)", periods: [["2022-06-13", "2025-12-31"]] },
  // First Nasdaq trade Dec 13. Apr 6 traded before the halt. Leave May 24 OTC data intact.
  // https://www.sec.gov/divisions/enforce/claims/longfin-complaint.pdf#page=9
  // https://www.sec.gov/Archives/edgar/data/1699683/000149315218005450/form10-ka.htm
  // https://www.benzinga.com/markets/cryptocurrency/18/05/11773989/longfin-shares-resume-trade-over-the-counter-sec-investigation
  "US:LFIN": {
    name: "名称待行情源补充", history: ["2017-01-01", "2018-12-31"],
    periods: [["2017-01-01", "2017-12-12"], ["2018-04-07", "2018-05-23"]],
  },
  // Historical MF was Missfresh. The import carries a later issuer's name.
  // https://www.globenewswire.com/news-release/2021/06/25/2253387/0/en/Missfresh-Limited-Announces-Pricing-of-Initial-Public-Offering.html
  "US:MF": {
    name: "MindForge Inc. - Class A Ordinary Shares", history: ["2020-01-01", "2022-12-31"],
    periods: [["2020-01-01", "2021-06-24"]],
  },
};

function verifiedPeriods(instrument: Identity, range: DateRange) {
  const { id, market, symbol, name } = instrument;
  if (id !== `${market}:${symbol}`) return;
  const event = events[id];
  if (!event || event.name !== name) return;
  if (event.history && (range.startDate < event.history[0] || range.endDate > event.history[1])) return;
  if (!event.periods.some(([first, last]) => first <= range.endDate && last >= range.startDate)) return;
  return event.periods;
}

export function verifiedSessionExclusion(instrument: Identity, range: DateRange): SessionExclusion | undefined {
  const periods = verifiedPeriods(instrument, range);
  if (!periods) return;
  return date => periods.some(([first, last]) => date >= first && date <= last);
}

// Regular CN, HK and US bars all have their exchange date in the UTC date
// component. Preserve arbitrary boundary instants outside full-day closures.
export function regularSessionRanges(
  instrument: Identity,
  range: { startTime: string; endTime: string },
) {
  const periods = verifiedPeriods(instrument, {
    startDate: range.startTime.slice(0, 10), endDate: range.endTime.slice(0, 10),
  });
  if (!periods) return [range];
  let ranges = [range];
  for (const [first, last] of periods) {
    const start = first + "T00:00:00.000Z";
    const end = last + "T23:59:59.999Z";
    ranges = ranges.flatMap(part => {
      if (part.endTime < start || part.startTime > end) return [part];
      const kept = [];
      if (part.startTime < start) kept.push({ ...part, endTime: new Date(Date.parse(start) - 1).toISOString() });
      if (part.endTime > end) kept.push({ ...part, startTime: new Date(Date.parse(end) + 1).toISOString() });
      return kept;
    });
  }
  return ranges;
}
