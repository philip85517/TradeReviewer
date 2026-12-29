import { createHash } from 'node:crypto';

// Module hashes retain the existing localeCompare key order. Cache only the
// repeated JSON key layout, never a value or a validation result.
const canonicalKeyLayouts = new Map<string, string[]>();

export function fullCanonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(fullCanonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object).filter(key => object[key] !== undefined);
    const layout = JSON.stringify(keys);
    let ordered = canonicalKeyLayouts.get(layout);
    if (!ordered) {
      ordered = keys.sort((a, b) => a.localeCompare(b));
      if (canonicalKeyLayouts.size >= 512) canonicalKeyLayouts.clear();
      canonicalKeyLayouts.set(layout, ordered);
    }
    // Keep the established native JSON order for execution content references.
    if (ordered.length === 4 && ordered[0] === 'effectiveVersion' && ordered[1] === 'executionId' && ordered[2] === 'rawVersion' && ordered[3] === 'schemaVersion' && typeof object.effectiveVersion === 'string' && typeof object.executionId === 'string' && typeof object.rawVersion === 'string' && object.schemaVersion === 1) {
      return JSON.stringify({ effectiveVersion: object.effectiveVersion, executionId: object.executionId, rawVersion: object.rawVersion, schemaVersion: 1 });
    }
    return '{' + ordered.map(key => JSON.stringify(key) + ':' + fullCanonical(object[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export const fullHash = (value: unknown) => createHash('sha256').update(fullCanonical(value)).digest('hex');
