import { compactAccountLabel } from "./compact-account-label";

export type AccountDisplayRecord = { id: string; label: string };

// The marker is deliberately derived from a stable display hash of
// the identity.  It is not an account-id fragment, so changing the order or
// filtering a directory cannot change an account's marker.
const MARKER_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const MARKER_BASE = MARKER_ALPHABET.length;
// 32⁷ is below Number.MAX_SAFE_INTEGER, so this remains exact without BigInt.
const MARKER_SPACE = MARKER_BASE ** 7;

function digest(value: string, seed: number): number {
  let hash = (2166136261 ^ seed) >>> 0;
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function markerFor(id: string): string {
  let first = digest(id, 0x811c9dc5);
  let second = digest(id, 0x9e3779b9);
  let marker = "";
  // Seven base-32 characters are short enough for a selector and provide a
  // larger space than the old six-character account suffixes.
  for (let index = 0; index < 7; index += 1) {
    const value = (first ^ second) & 31;
    marker = MARKER_ALPHABET[value] + marker;
    first = Math.imul(first ^ (second >>> 1), 16777619) >>> 0;
    second = Math.imul(second ^ (first >>> 3), 2246822519) >>> 0;
  }
  return marker;
}

function alternateMarkerFor(id: string, attempt: number): string {
  const first = digest(id, 0x243f6a88);
  const second = digest(id, 0x85a308d3);
  let value = (first * 8 + (second & 7) + attempt) % MARKER_SPACE;
  let marker = "";
  for (let index = 0; index < 7; index += 1) {
    marker = MARKER_ALPHABET[value % MARKER_BASE] + marker;
    value = Math.floor(value / MARKER_BASE);
  }
  return marker;
}

function compareUtf16(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

function displayForms(label: string): string[] {
  const compact = compactAccountLabel(label);
  return compact === label ? [label] : [label, compact];
}

function addDisplayForms(target: Set<string>, label: string) {
  for (const form of displayForms(label)) target.add(form);
}

/**
 * Build display labels from the complete account directory.
 *
 * IDs remain the map keys and labels remain untouched unless two accounts
 * share the same explicit label.  The caller must pass the complete directory
 * before applying a market or search subset; the returned map can then be
 * safely reused by every view of that subset.
 */
export function stableAccountDisplayLabels(
  accounts: ReadonlyArray<AccountDisplayRecord>,
): Map<string, string> {
  const records = new Map<string, string>();
  for (const account of accounts) {
    if (!records.has(account.id)) records.set(account.id, account.label);
  }

  const idsByLabel = new Map<string, string[]>();
  for (const [id, label] of records) {
    const ids = idsByLabel.get(label) ?? [];
    ids.push(id);
    idsByLabel.set(label, ids);
  }

  const generated = [...records]
    .filter(([, label]) => (idsByLabel.get(label)?.length ?? 0) > 1)
    .sort(([left], [right]) => compareUtf16(left, right));
  const used = new Set<string>();
  for (const [label, ids] of idsByLabel) {
    if (ids.length < 2) addDisplayForms(used, label);
  }

  const preferred = new Map<string, string>();
  const preferredForms = new Map<string, string[]>();
  const idsByForm = new Map<string, string[]>();
  for (const [id, label] of generated) {
    const candidate = `${label}（账户${markerFor(id)}）`;
    const forms = displayForms(candidate);
    preferred.set(id, candidate);
    preferredForms.set(id, forms);
    for (const form of forms) {
      const ids = idsByForm.get(form) ?? [];
      ids.push(id);
      idsByForm.set(form, ids);
    }
  }
  const conflicting = new Set<string>();
  for (const [id, forms] of preferredForms) {
    if (forms.some((form) => used.has(form) || (idsByForm.get(form)?.length ?? 0) > 1)) {
      conflicting.add(id);
    }
  }

  // Reserve every preferred candidate that is independent of the collision
  // set before assigning replacements. This keeps unrelated accounts stable.
  for (const [id, candidate] of preferred) {
    if (!conflicting.has(id)) addDisplayForms(used, candidate);
  }
  const blockedPreferred = new Set<string>();
  for (const id of conflicting) {
    for (const form of preferredForms.get(id) ?? []) blockedPreferred.add(form);
  }

  const generatedLabels = new Map<string, string>();
  for (const [id, label] of generated) {
    if (!conflicting.has(id)) {
      generatedLabels.set(id, preferred.get(id)!);
      continue;
    }
    let attempt = 0;
    let candidate = preferred.get(id)!;
    while (displayForms(candidate).some((form) => used.has(form) || blockedPreferred.has(form))) {
      attempt += 1;
      candidate = `${label}（账户${alternateMarkerFor(id, attempt)}）`;
    }
    generatedLabels.set(id, candidate);
    addDisplayForms(used, candidate);
  }

  const labels = new Map<string, string>();
  for (const [id, label] of records) {
    const ids = idsByLabel.get(label) ?? [];
    labels.set(id, ids.length < 2 ? label : generatedLabels.get(id)!);
  }
  return labels;
}
