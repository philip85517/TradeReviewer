/** First tradable session for exact imported identities. SNDK includes when-issued trading. */
export const VERIFIED_US_CN_LISTINGS = [
  // https://etf.sse.com.cn/fundtrends/c/5468440.shtml
  { market: "CN-SH", symbol: "513010", name: "恒生科技ETF易方达", listingDate: "2021-05-25", listingStartUtc: "2021-05-25T01:30:00.000Z" },
  // https://etf.sse.com.cn/disclosure/ssenotice/c/5738322.shtml
  { market: "CN-SH", symbol: "513170", name: "恒生央企ETF鹏华", listingDate: "2024-04-19", listingStartUtc: "2024-04-19T01:30:00.000Z" },
  // https://www.sse.com.cn/disclosure/fund/announcement/c/2020-11-11/588000_20201111_4.pdf
  { market: "CN-SH", symbol: "588000", name: "科创50ETF华夏", listingDate: "2020-11-16", listingStartUtc: "2020-11-16T01:30:00.000Z" },
  // https://disc.static.szse.cn/download/disc/disk02/finalpage/2020-07-24/b5bdd83a-e84e-49be-8902-cf7a6035ee8f.PDF
  { market: "CN-SZ", symbol: "300857", name: "协创数据", listingDate: "2020-07-27", listingStartUtc: "2020-07-27T01:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1818838/000110465926038612/adag-20251231x20f.htm
  { market: "US", symbol: "ADAG", name: "Adagene Inc. - ADS, each representing 1.25 ordinary shares", listingDate: "2021-02-09", listingStartUtc: "2021-02-09T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1577552/000119312526231755/baba-20260331.htm
  { market: "US", symbol: "BABA", name: "Alibaba Group Holding Limited American Depositary Shares each representing eight Ordinary share", listingDate: "2014-09-19", listingStartUtc: "2014-09-19T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1723690/000119312522116261/d648072d20f.htm
  { market: "US", symbol: "BILI", name: "Bilibili Inc. - American Depositary Shares", listingDate: "2018-03-28", listingStartUtc: "2018-03-28T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1740604/000174060426000020/btgo-form10xk.htm
  { market: "US", symbol: "BTGO", name: "BitGo Holdings, Inc. Class A Common Stock", listingDate: "2026-01-22", listingStartUtc: "2026-01-22T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/2021728/000162828026044981/cbrs-20260331.htm
  { market: "US", symbol: "CBRS", name: "Cerebras Systems Inc. - Class A Common Stock", listingDate: "2026-05-14", listingStartUtc: "2026-05-14T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1854545/000119312526174971/ddl-20251231.htm
  { market: "US", symbol: "DDL", name: "Dingdong (Cayman) Limited American Depositary Shares (each two representing three Ordinary Shares)", listingDate: "2021-06-29", listingStartUtc: "2021-06-29T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1764757/000110465926042350/didi-20251231x20f.htm
  { market: "US", symbol: "DIDI", name: "滴滴(已退市)", listingDate: "2021-06-30", listingStartUtc: "2021-06-30T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1783032/000155837024005920/elev-20231231xars.pdf#page=84
  { market: "US", symbol: "ELEV", name: "Elevation Oncology Inc", listingDate: "2021-06-25", listingStartUtc: "2021-06-25T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1728190/000110465926048944/huya-20251231x20f.htm
  { market: "US", symbol: "HUYA", name: "HUYA Inc. American depositary shares, each  representing one Class A ordinary share", listingDate: "2018-05-11", listingStartUtc: "2018-05-11T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1722608/000119312526107079/iq-20251231.htm
  { market: "US", symbol: "IQ", name: "iQIYI, Inc. - American Depositary Shares", listingDate: "2018-03-29", listingStartUtc: "2018-03-29T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1791706/000110465921099193/tm2121015d13_exh99x1.htm
  { market: "US", symbol: "LI", name: "Li Auto Inc. - American Depositary Shares", listingDate: "2020-07-30", listingStartUtc: "2020-07-30T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1816007/000119312526053042/d936217d20f.htm
  { market: "US", symbol: "LU", name: "Lufax Holding Ltd American Depositary Shares, each representing two (2) Ordinary Shares", listingDate: "2020-10-30", listingStartUtc: "2020-10-30T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1692705/000119312518111507/d530470d20f.htm
  { market: "US", symbol: "QD", name: "趣店", listingDate: "2017-10-18", listingStartUtc: "2017-10-18T13:30:00.000Z" },
  // Exclude predecessor KCAC. https://www.quantumscape.com/press-release/quantumscape-corporation-and-kensington-capital-acquisition-corp-announce-closing-of-business-combination-quantumscape-to-trade-on-nyse-under-ticker-qs-beginning-on-november-27/
  { market: "US", symbol: "QS", name: "QuantumScape Corporation - Common Stock", listingDate: "2020-11-27", listingStartUtc: "2020-11-27T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1804583/000110465921042044/a21-10959_1ex99d1.htm
  { market: "US", symbol: "RAAS", name: "容联云", listingDate: "2021-02-09", listingStartUtc: "2021-02-09T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1315098/000131509826000024/rblx-20251231.htm
  { market: "US", symbol: "RBLX", name: "Roblox Corporation Class A Common Stock", listingDate: "2021-03-10", listingStartUtc: "2021-03-10T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1874178/000187417826000026/a2026arsrivianautomotiveina.pdf#page=57
  { market: "US", symbol: "RIVN", name: "Rivian Automotive, Inc. - Class A Common Stock", listingDate: "2021-11-10", listingStartUtc: "2021-11-10T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1828365/000110465921054146/a21-11046_120f.htm
  { market: "US", symbol: "RLX", name: "RLX Technology Inc. American Depositary Shares, each representing the right to receive one (1) Class A ordinary share", listingDate: "2021-01-22", listingStartUtc: "2021-01-22T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1428439/000156459018004134/roku-10k_20171231.htm
  { market: "US", symbol: "ROKU", name: "Roku, Inc. - Class A Common Stock", listingDate: "2017-09-28", listingStartUtc: "2017-09-28T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1564408/000156440826000013/snap-20251231.htm
  { market: "US", symbol: "SNAP", name: "Snap Inc. Class A Common Stock", listingDate: "2017-03-02", listingStartUtc: "2017-03-02T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/2023554/000119312525027285/d229754d8k.htm
  { market: "US", symbol: "SNDK", name: "Sandisk Corporation - Common Stock When-Issued", listingDate: "2025-02-13", listingStartUtc: "2025-02-13T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1744676/000156459019012066/tme-20f_20181231.htm
  { market: "US", symbol: "TME", name: "Tencent Music Entertainment Group American Depositary Shares, each representing two Class A Ordinary Shares", listingDate: "2018-12-12", listingStartUtc: "2018-12-12T14:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1597095/000114420416096767/v436298_20f.htm
  { market: "US", symbol: "TOUR", name: "Tuniu Corporation - American Depositary Shares", listingDate: "2014-05-09", listingStartUtc: "2014-05-09T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1543151/000155278126000148/e26089_uber-ars.pdf#page=50
  { market: "US", symbol: "UBER", name: "Uber Technologies, Inc. Common Stock", listingDate: "2019-05-10", listingStartUtc: "2019-05-10T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1878835/000119312521297858/d172172dex991.htm
  { market: "US", symbol: "VGFC", name: "The Very Good Food Company Inc", listingDate: "2021-10-13", listingStartUtc: "2021-10-13T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1823986/000110465926049772/wdh-20251231x20f.htm
  { market: "US", symbol: "WDH", name: "Waterdrop Inc. American Depositary Shares (each representing the right to receive 10 Class A Ordinary Shares)", listingDate: "2021-05-07", listingStartUtc: "2021-05-07T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1810997/000119312522125161/d281767d20f.htm
  { market: "US", symbol: "XPEV", name: "XPeng Inc. American depositary shares, each representing two Class A ordinary shares", listingDate: "2020-08-27", listingStartUtc: "2020-08-27T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/9631/000114036123041157/brhc20057881_424b2.htm
  { market: "US", symbol: "YMM", name: "Full Truck Alliance Co. Ltd. American Depositary Shares (each representing 20 Class A Ordinary Shares)", listingDate: "2021-06-22", listingStartUtc: "2021-06-22T13:30:00.000Z" },
  // https://www.sec.gov/Archives/edgar/data/1821468/000119312526191472/yq-20251231.htm
  { market: "US", symbol: "YQ", name: "17 Education & Technology Group Inc. - American Depositary Shares", listingDate: "2020-12-04", listingStartUtc: "2020-12-04T14:30:00.000Z" },
] as const;
