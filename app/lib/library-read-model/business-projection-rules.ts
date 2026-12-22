/**
 * Runtime contract for the simulation-library business projection.
 *
 * This is deliberately kept outside the SQLite schema modules. The schema
 * stores the version as data, while this module is the runtime authority for
 * the version that this reader/writer can consume. Other projection families
 * must keep their own rule identity.
 */

export const BUSINESS_PROJECTION_RULE_VERSION = 3 as const;

export type BusinessProjectionHead = {
  instance: string;
  rule_version: number;
  generation: number;
};

export type BusinessProjectionCaptureFence = {
  instance: string;
  ruleVersion: number;
  generation: number;
};

export type BusinessProjectionVersion = {
  run_id: string;
  account: string;
  instrument_id: string;
  version: number;
};

export function isSupportedBusinessProjectionRuleVersion(
  version: unknown,
): version is typeof BUSINESS_PROJECTION_RULE_VERSION {
  return version === BUSINESS_PROJECTION_RULE_VERSION;
}

export function requireBusinessProjectionRuleVersion(
  version: unknown,
): asserts version is typeof BUSINESS_PROJECTION_RULE_VERSION {
  if (!isSupportedBusinessProjectionRuleVersion(version)) {
    throw new Error("Unsupported library projection rule version");
  }
}

export function businessProjectionSnapshotVersion(
  head: Pick<BusinessProjectionHead, "instance" | "generation">,
): string {
  return `${head.instance}:${head.generation}`;
}

/** The identity portion of a capture fence, excluding its generation. */
export function matchesBusinessProjectionIdentity(
  capture: BusinessProjectionCaptureFence,
  head: Pick<BusinessProjectionHead, "instance" | "rule_version">,
): boolean {
  return capture.instance === head.instance && capture.ruleVersion === head.rule_version;
}

/** A capture can only publish against the exact head generation it observed. */
export function matchesBusinessProjectionFence(
  capture: BusinessProjectionCaptureFence,
  head: BusinessProjectionHead,
): boolean {
  return matchesBusinessProjectionIdentity(capture, head) && capture.generation === head.generation;
}

/**
 * Pending scopes are ordered by the store before they reach this comparison.
 * Keeping this as a pure rule makes the capture/publish fence testable without
 * importing historical DDL or opening a database.
 */
export function sameBusinessProjectionVersions(
  left: readonly BusinessProjectionVersion[],
  right: readonly BusinessProjectionVersion[],
): boolean {
  return left.length === right.length && left.every((value, index) => {
    const other = right[index];
    return other?.run_id === value.run_id &&
      other.account === value.account &&
      other.instrument_id === value.instrument_id &&
      other.version === value.version;
  });
}
