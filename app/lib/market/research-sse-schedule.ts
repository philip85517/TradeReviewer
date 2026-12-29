import { createHash } from "node:crypto";
import calendarData from "../../data/exchange-holidays-2010-2030.json";
import { expectedTradingDates } from "./calendar";
import { strictInstant } from "./research-calendar";

// SHA-256 of sorted non-weekend closures in each exchange's annual notices, joined by commas.
// Only the published plan is checked here. This does not establish actual trading,
// intraday availability, individual suspensions, or permission to use a quote.
type Market = "CN-SH" | "CN-SZ";
type Notice = { year: string; announcedOn: string; url: string; closedDaysHash: string };

function verified(market: Market, notices: Notice[]) {
  return notices.filter(({ year, closedDaysHash }) => {
    const dates = calendarData.holidays[market].filter((date) => date.startsWith(year + "-")).sort();
    return createHash("sha256").update(dates.join(",")).digest("hex") === closedDaysHash;
  });
}

const notices = {
  "CN-SH": verified("CN-SH", [
    {
      year: "2023",
      announcedOn: "2022-12-27",
      url: "https://www.sse.com.cn/disclosure/announcement/general/c/c_20221227_5714458.shtml",
      closedDaysHash: "e5e98fb98c56c4cf77a08592b5a1409c439b25a96dac6257c072c2b7f9f15ee0",
    },
    {
      year: "2024",
      announcedOn: "2023-12-26",
      url: "https://www.sse.com.cn/disclosure/announcement/general/c/c_20231226_5733939.shtml",
      closedDaysHash: "9f670fb7d2ae65f913b99e62ce8d15c893bbbf6616dbdb8a0bcd5de0d9efc887",
    },
    {
      year: "2025",
      announcedOn: "2024-12-23",
      url: "https://www.sse.com.cn/disclosure/announcement/general/c/c_20241223_10767108.shtml",
      closedDaysHash: "9058ce97a2b66c243c26c17fa4eebef142cf719afae5dc5324772909eb987334",
    },
  ]),
  "CN-SZ": verified("CN-SZ", [
    {
      year: "2023",
      announcedOn: "2022-12-27",
      url: "https://www.szse.cn/disclosure/notice/general/t20221227_598022.html",
      closedDaysHash: "e5e98fb98c56c4cf77a08592b5a1409c439b25a96dac6257c072c2b7f9f15ee0",
    },
    {
      year: "2024",
      announcedOn: "2023-12-26",
      url: "https://www.szse.cn/disclosure/notice/t20231226_605108.html",
      closedDaysHash: "9f670fb7d2ae65f913b99e62ce8d15c893bbbf6616dbdb8a0bcd5de0d9efc887",
    },
    {
      year: "2025",
      announcedOn: "2024-12-23",
      url: "https://www.szse.cn/disclosure/notice/general/t20241223_611283.html",
      closedDaysHash: "9058ce97a2b66c243c26c17fa4eebef142cf719afae5dc5324772909eb987334",
    },
  ]),
};

export function announcedSchedule(market: Market, date: string, cutoff: number) {
  const notice = notices[market].find((item) => item.year === date.slice(0, 4));
  // No exact posting time on these pages. Do not use the plan on the publication date.
  if (!notice || cutoff < strictInstant(notice.announcedOn + "T00:00:00+08:00") + 86_400_000)
    return { date, status: "unverified" } as const;
  const status = expectedTradingDates(market, date, date).length ? "scheduled" : "closed";
  return { date, status, ...notice } as const;
}
