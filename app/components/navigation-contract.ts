/**
 * Shared primary-room availability and order for desktop and narrow-screen
 * navigation. A breakpoint must not present a different capability set.
 */
export const PRIMARY_NAV_ROOMS = ["home", "library", "insights", "strategy", "data"] as const;
export type PrimaryNavRoom = (typeof PRIMARY_NAV_ROOMS)[number];

export const PRIMARY_NAV_LABELS = {
  home: "首页",
  library: "交易库",
  insights: "分析",
  strategy: "策略",
  data: "数据",
} as const satisfies Record<PrimaryNavRoom, string>;

export const PRIMARY_NAV_HREFS: Record<PrimaryNavRoom, string> = {
  home: "/home",
  library: "/trades",
  insights: "/trades?view=insights",
  strategy: "/strategy",
  data: "/trades?view=data",
};
