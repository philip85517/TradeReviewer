/**
 * Pure identity matching helpers used by the migration dependency guard.
 *
 * Values in the legacy tables can be stored as raw ids, URI encoded ids, or
 * JSON strings containing nested objects and arrays.  Keep this module free
 * of storage and server imports so the matching contract can be checked in
 * isolation from the migration transaction.
 */

function encodedIdentityVariants(value: string): string[] {
  const variants = [value];
  let encoded = value;
  for (let depth = 0; depth < 2; depth += 1) {
    encoded = encodeURIComponent(encoded);
    variants.push(encoded);
  }
  return [...new Set(variants)];
}

/** True when a string contains an identity in raw or at most double-encoded form. */
function containsIdentity(value: string, identities: readonly string[]): boolean {
  return identities.some((identity) => {
    if (encodedIdentityVariants(identity).some((variant) => value.includes(variant))) return true;

    let decoded = value;
    for (let depth = 0; depth < 2; depth += 1) {
      try {
        decoded = decodeURIComponent(decoded);
      } catch {
        // An invalid escape sequence is not a decoded identity.  Raw and
        // encoded variants above remain valid checks for this same value.
        break;
      }
      if (decoded.includes(identity)) return true;
    }
    return false;
  });
}

/** Recursively checks a scalar, JSON string, array, object keys, and values. */
function valueContainsIdentity(value: unknown, identities: readonly string[]): boolean {
  if (typeof value === "string") {
    if (containsIdentity(value, identities)) return true;
    try {
      return value.trim().startsWith("{") || value.trim().startsWith("[")
        ? valueContainsIdentity(JSON.parse(value) as unknown, identities)
        : false;
    } catch {
      return false;
    }
  }
  if (Array.isArray(value)) return value.some((child) => valueContainsIdentity(child, identities));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).some(([key, child]) =>
      containsIdentity(key, identities) || valueContainsIdentity(child, identities),
    );
  }
  return false;
}

/**
 * Checks one complete database row, including JSON encoded columns.
 * Callers should use this narrow predicate instead of reimplementing a
 * key/value scan, so dependency inclusion remains consistent.
 */
export function rowContainsIdentity(
  row: Readonly<Record<string, unknown>>,
  identities: readonly string[],
): boolean {
  return Object.entries(row).some(([key, value]) =>
    containsIdentity(key, identities) || valueContainsIdentity(value, identities),
  );
}
