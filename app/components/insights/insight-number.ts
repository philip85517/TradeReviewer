// Evidence, distribution and market rows share this display precision.
// Callers handle missing and non-finite values according to their metric.
export const formatInsightNumber = new Intl.NumberFormat("zh-CN", {
  maximumFractionDigits: 2,
  useGrouping: false,
}).format;
