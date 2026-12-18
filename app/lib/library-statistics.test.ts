import { describe, expect, it } from "vitest";
import { buildStatistics, type StatisticsSample } from "./library-statistics";

const row = (net: string | null, id: number): StatisticsSample => ({
  id: String(id), symbol: "600330", name: "天通股份", currency: "CNY",
  date: "2026-09-0" + (id + 1), net, fee: "1", rate: net,
});
const amount = { metric: "amount", bucket: 4, page: 1 } as const;
const range = { from: "", to: "" };

describe("library statistics", () => {
  it("separates whole exercises, gaps, fees, rates and missing capital", () => {
    const samples = ["90", "190", null, "-100", "-82", "290"].map(row);
    samples[1].rate = null;
    const got = buildStatistics(samples,"simulation", amount, range);
    expect(got).toMatchObject({ total: 6, computed: 5, rated: 4, net: "388", wins: 3, fees: "6",
      averageWin: "190", averageLoss: "-91", counts: [0,2,0,1,2] });
    expect(got.trend.map(p => p.value)).toEqual(["90","280",null,"180","98","388"]);
    expect(got.members.map(m => m.id)).toEqual(["1","5"]);
    expect(buildStatistics(["2","1","0","-1",null].map(row),"simulation",amount,range)).toMatchObject({wins:2,computed:4});
  });
  it("keeps exact boundaries, the denominator and member order with paging", () => {
    for (const metric of ["rate","amount"] as const) {
      const lim = metric === "rate" ? 5 : 100;
      const samples = [-lim-1,-lim,0,lim,...Array(7).fill(lim+1)].map(String).map(row);
      const got = buildStatistics(samples,"live",{metric,bucket:4,page:2},range,1);
      expect(got).toMatchObject({total:11,open:1,computed:11,counts:[1,1,1,1,7],pageCount:2});
      expect(got.members.map(m=>m.id)).toEqual(["10"]);
    }
  });
  it("does not combine currencies or infer a path from profits", () => {
    const a = {...row("10",0), equity:["100","120","90"]};
    const b = {...row("12",1), equity:["100","110","99"]};
    expect(buildStatistics([a,b],"simulation",amount,range).drawdown).toBe("25");
    expect(buildStatistics([a,{...b,currency:"HKD",equity:undefined}],"simulation",amount,range))
      .toMatchObject({net:null,fees:null,trend:[],counts:[0,0,0,0,0],drawdown:null,riskCount:1});
    expect(buildStatistics([row(null,0)],"simulation",amount,range)).toMatchObject({computed:0,net:null,trend:[]});
    expect(buildStatistics([row("0",0)],"simulation",amount,range).trend).toHaveLength(1);
  });
  it.each([["2024-01-31","日"],["2024-02-01","月"],["2025-12-31","月"],["2026-01-01","年"]])(
    "uses the inclusive selected range through %s", (to, grain) => {
      expect(buildStatistics([row("1",0)],"live",amount,{from:"2024-01-01",to}).grain).toBe(grain);
    });
});
