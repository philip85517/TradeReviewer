// Only shorten the two known display formats. Never use display text as an identity.
export function accountLabelParts(label: string): { prefix: string; suffix?: string } {
  const match = /（账户([A-HJ-NP-Z2-9]{7})）$/u.exec(label) ?? /\s·\s尾号(\d+)$/u.exec(label);
  return match ? { prefix: label.slice(0, match.index).trimEnd(), suffix: match[1] } : { prefix: label };
}

// Native selects cannot shrink the two parts independently. For long aliases
// put the identifying portion first so it survives clipping.
export function compactAccountLabel(label: string): string {
  const { prefix, suffix } = accountLabelParts(label);
  if (!suffix) return label;
  return Array.from(prefix).length > 4 ? `${suffix} · ${prefix}` : `${prefix} ${suffix}`;
}
