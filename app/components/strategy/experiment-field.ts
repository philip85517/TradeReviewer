import type { Allocation, Draft } from "../../lib/contracts/strategy-experiments";

export type FieldTarget = Pick<Allocation, "id" | "version"> & {
  field: "cash" | "fee" | "tax" | "slippage";
};

const storageKey = (draft: Draft) => "tradereview:experiment-field:" + draft.id;

export function fieldIndex(draft: Draft, target: FieldTarget) {
  return draft.groups.findIndex((g) => g.id === target.id && g.version === target.version);
}

export function readField(draft: Draft): FieldTarget | undefined {
  if (!draft.revision) return;
  try {
    const { revision, id, version, field } = JSON.parse(sessionStorage.getItem(storageKey(draft)) ?? "{}");
    if (revision !== draft.revision || !["cash", "fee", "tax", "slippage"].includes(field)) return;
    const target = { id, version, field };
    if (fieldIndex(draft, target) >= 0) return target;
  } catch {
    // Storage may be unavailable or contain a malformed navigation hint.
  }
}

export function rememberField(saved: Draft, target?: FieldTarget) {
  try {
    if (!target || fieldIndex(saved, target) < 0) {
      sessionStorage.removeItem(storageKey(saved));
      return;
    }
    const { id, version, field } = target;
    sessionStorage.setItem(storageKey(saved), JSON.stringify({ revision: saved.revision, id, version, field }));
  } catch {
    // A navigation preference must never turn a confirmed save into a retry.
  }
}
