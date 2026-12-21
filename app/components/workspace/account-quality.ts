import type { TradeExecution } from "../../lib/trades/types";

/** Select an existing account before opening a quality check for an instrument.
 * Quality actions currently carry instrument ids only, so use the first
 * concrete imported account as the dialog's starting scope instead of the
 * empty id which would hide that account's executions and repair actions.
 */
export function defaultAccountIdForInstrument(
  instrumentId: string,
  executions: ReadonlyArray<TradeExecution>,
): string {
  return executions.find(
    execution =>
      execution.instrument.id === instrumentId &&
      execution.accountId.trim().length > 0,
  )?.accountId ?? "";
}

export function accountIdForQualityCheck(
  instrumentId: string,
  executions: ReadonlyArray<TradeExecution>,
  episodeAccountId?: string,
): string {
  const accountId = episodeAccountId?.trim();
  return accountId || defaultAccountIdForInstrument(instrumentId, executions);
}
