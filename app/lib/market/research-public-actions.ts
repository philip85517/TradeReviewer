import { Temporal } from "@js-temporal/polyfill";
import { strictInstant } from "./research-calendar";

// 600000 ordinary-share cash dividends. Each row is one document, not one
// entitlement. Never copy a later implementation schedule onto a proposal.
const notices = [
  {
    fiscalYear: 2022,
    stage: "proposal",
    noticeId: "临2023-022",
    announcedOn: "2023-04-19",
    grossCnyPerShare: 0.32,
    url: "https://static.cninfo.com.cn/finalpage/2023-04-19/1216456205.PDF",
    sha256: "3304f19cd12fc66b019017756c4da6c5e12b04de5750ce2d422cb93d048d3a9d",
  },
  {
    fiscalYear: 2022,
    stage: "implementation",
    noticeId: "临2023-042",
    announcedOn: "2023-07-13",
    dateBasis: "disclosureArchive",
    grossCnyPerShare: 0.32,
    recordDate: "2023-07-20",
    exDate: "2023-07-21",
    paymentDate: "2023-07-21",
    issuerUrl: "https://news.spdb.com.cn/investor_relation/company_report/202307/P020230712640521382645.pdf",
    url: "https://static.cninfo.com.cn/finalpage/2023-07-13/1217283294.PDF",
    sha256: "f9574c1574e2ba5cc18f189515d07afbeeb7a8b942755b058af6ea123b0ac28d",
  },
  {
    fiscalYear: 2023,
    stage: "proposal",
    noticeId: "临2024-021",
    announcedOn: "2024-04-30",
    grossCnyPerShare: 0.321,
    url: "https://static.cninfo.com.cn/finalpage/2024-04-30/1219910198.PDF",
    sha256: "9c6ab7a6c13143de3fe9f1a8a6483a62539e012725b6e7a108b87390bd45b8a9",
  },
  {
    fiscalYear: 2023,
    stage: "implementation",
    noticeId: "临2024-036",
    announcedOn: "2024-07-11",
    dateBasis: "disclosureArchive",
    grossCnyPerShare: 0.321,
    recordDate: "2024-07-17",
    exDate: "2024-07-18",
    paymentDate: "2024-07-18",
    issuerUrl: "https://news.spdb.com.cn/investor_relation/company_report/202407/P020240710607607691605.pdf",
    url: "https://static.cninfo.com.cn/finalpage/2024-07-11/1220602662.PDF",
    sha256: "fcfafbdbda3c3ce60238a07296d48659f82971afb1f9b65536120ca84bbc3adf",
  },
  {
    fiscalYear: 2024,
    stage: "proposal",
    noticeId: "临2025-014",
    announcedOn: "2025-03-29",
    grossCnyPerShare: 0.41,
    url: "https://static.cninfo.com.cn/finalpage/2025-03-29/1222948221.PDF",
    sha256: "50fd57466d7992bdae031caaa43fbf1bbf11687288a8267c5ffd05863dc513c7",
  },
  {
    fiscalYear: 2024,
    stage: "implementation",
    noticeId: "临2025-041",
    announcedOn: "2025-07-10",
    dateBasis: "disclosureArchive",
    grossCnyPerShare: 0.41,
    recordDate: "2025-07-15",
    exDate: "2025-07-16",
    paymentDate: "2025-07-16",
    issuerUrl: "https://news.spdb.com.cn/investor_relation/company_report/202507/P020250709652132836194.pdf",
    url: "https://static.cninfo.com.cn/finalpage/2025-07-10/1224119803.PDF",
    sha256: "f2e8e0e2be70848a65debac6b4858c13cfd8da10031129ec9dc72d80bf8f8b5d",
  },
] as const;

export function publicActions(symbol: string, market: string, asOf: string) {
  const cutoff = strictInstant(asOf);
  const supported = market === "CN-SH" && symbol === "600000";
  return {
    coverage: supported ? "partial" : "unsupported",
    exactPublicationTime: "unverified",
    revisions: "unverified",
    usageRights: "unverified",
    eligible: false,
    notices: (supported ? notices : []).flatMap((notice) => {
      const nextDay = Temporal.PlainDate.from(notice.announcedOn).add({ days: 1 });
      const visibleFrom = nextDay.toString() + "T00:00:00+08:00";
      if (cutoff < strictInstant(visibleFrom)) return [];
      return [{ ...notice, visibleFrom }];
    }),
  } as const;
}
