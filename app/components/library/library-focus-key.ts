export function libraryFocusKey(element: Element): string | null {
  const explicit = element.getAttribute("data-library-focus");
  if (explicit) return `control:${explicit}`;
  const tab = element.getAttribute("data-mode");
  if (tab) return `tab:${tab}`;
  const label = element.getAttribute("aria-label") ?? "";
  if (element.matches(".review-queue-row") || element.closest(".review-queue-row-shell") || label.startsWith("打开") && label.includes("次交易")) return null;
  if (element.closest('[aria-label="股票列表排序"]')) {
    const column = label.split("，")[0];
    return ["最近成交", "净盈亏", "收益率"].includes(column) ? `stock-sort:${column}` : null;
  }
  if (element.closest('[aria-label="回合列表排序"]')) {
    const column = label.startsWith("按成交时间排序") ? "date" : label.startsWith("按加权收益率排序") ? "return" : /^按 .+ 净盈亏排序/.test(label) ? "pnl" : null;
    return column ? `round-sort:${column}` : null;
  }
  const pagination = element.closest('nav[aria-label="股票列表分页"], nav[aria-label="回合列表分页"]');
  if (pagination && element.matches("button")) {
    const direction = label || element.textContent?.trim();
    return direction === "上一页" || direction === "下一页" ? `page:${pagination.getAttribute("aria-label")}:${direction}` : null;
  }
  if (element.matches("summary")) {
    const text = element.textContent?.trim() ?? "";
    const name = ["绩效摘要", "原币绩效汇总", "统计详情", "原币金额", "折算用途与快照", "列设置"].find(value => text.startsWith(value));
    return name ? `summary:${name}` : null;
  }
  return label ? `label:${label}` : null;
}
