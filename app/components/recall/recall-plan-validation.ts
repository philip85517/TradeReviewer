const positiveFields: Record<string, string> = {
  "riskBudget.amount": "预算金额",
  "input.entry": "计划入场价",
  "input.initialStop": "初始止损价",
  "input.sizeInputValue": "计划规模",
  "input.resolvedQuantity": "计划数量",
  "input.capital.amount": "参考资金金额",
};

export function planValidationMessage(message: string): string {
  const field = message.split(":", 1)[0];
  if (message === "riskBudget: effective cutoff exceeds observed cutoff") {
    return "这笔预算依据的是后续行情。请先回放到预算注明的时间，再修改计划。";
  }
  if (message === "input.sizing: invalid sizing step or provenance") {
    return "参考数量步长必须大于 0。不按步长取整时，请清空此项。";
  }
  if (message === "input.capital.currency: unsupported ISO currency") {
    return "请填写有效的参考资金币种，例如 USD 或 HKD。";
  }
  if (field === "riskBudget.sourceDescription") return "请填写预算来源";
  if (field === "input.capital.asOf") return "请填写有效的参考资金时点，例如 2025-01-02";
  if (message.endsWith(": must be a positive decimal string")) {
    const label = /^input\.targets\.\d+\.price$/.test(field) ? "止盈目标价" : positiveFields[field];
    if (label) return label + "必须是大于 0 的数字";
  }
  return message;
}
