import {
  validateResolvedInstrument,
  validateLocalizedInstrumentName,
  type InstrumentLookup,
  type InstrumentMetadataFailure,
  type ResolvedInstrument,
} from "../metadata-contracts";
import { composeAbortSignals } from "../abort-signal";
import {
  METADATA_DEADLINE_GUARD_MS,
  HKEX_PROVIDER_TIMEOUT_MS,
  METADATA_REQUEST_TIMEOUT_MS,
  OPTIONAL_LOCALIZATION_MAX_TIMEOUT_MS,
} from "../metadata-timeouts";
import { EastmoneyMetadataProvider } from "./eastmoney-metadata";
import { HkexDirectoryProvider } from "./hkex-directory";
import {
  InstrumentMetadataProviderError,
  validateProviderMetadataResult,
  type InstrumentMetadataProvider,
  type InstrumentMetadataProviderErrorCode,
} from "./metadata-errors";
import { NasdaqDirectoryProvider } from "./nasdaq-directory";
import { SecCompanyTickersProvider } from "./sec-company-tickers";
import { SinaMetadataProvider } from "./sina-metadata";
import { TencentMetadataProvider } from "./tencent-metadata";

type SupportedMarket = InstrumentLookup["market"];
type ProviderOverrides = Partial<
  Record<SupportedMarket, InstrumentMetadataProvider[]>
>;

export type InstrumentMetadataRouter = {
  resolve(
    lookup: InstrumentLookup,
    signal?: AbortSignal,
  ): Promise<ResolvedInstrument>;
};

const ERROR_PRIORITY: readonly InstrumentMetadataProviderErrorCode[] = [
  "source-rate-limited",
  "source-forbidden",
  "invalid-response",
  "source-timeout",
  "source-unavailable",
  "no-data",
];

const SAFE_MESSAGES: Record<InstrumentMetadataProviderErrorCode, string> = {
  "source-rate-limited": "请求受限",
  "source-forbidden": "拒绝访问",
  "source-timeout": "请求超时",
  "source-unavailable": "暂时不可用",
  "invalid-response": "响应无效",
  "no-data": "未找到证券",
};

const HAN_CHARACTER = /\p{Script=Han}/u;

export class InstrumentMetadataResolutionError extends Error {
  constructor(
    readonly code: InstrumentMetadataProviderErrorCode,
    readonly failure: InstrumentMetadataFailure,
  ) {
    super(
      code === "no-data" ? "未找到该股票或 ETF" : "证券元数据暂时无法解析",
    );
    this.name = "InstrumentMetadataResolutionError";
  }
}

function defaultProviderOrder(
  fetcher: typeof fetch,
  clock: () => number,
): Record<SupportedMarket, InstrumentMetadataProvider[]> {
  const tencent = new TencentMetadataProvider();
  const eastmoney = new EastmoneyMetadataProvider();
  const sina = new SinaMetadataProvider();
  const nasdaq = new NasdaqDirectoryProvider({ fetcher, now: clock });
  const hkex = new HkexDirectoryProvider({ fetcher, now: clock });
  const sec = new SecCompanyTickersProvider({ fetcher, now: clock });

  return {
    "CN-SH": [tencent, eastmoney, sina],
    "CN-SZ": [tencent, eastmoney, sina],
    HK: [hkex, tencent, eastmoney, sina],
    US: [nasdaq, tencent, sec, sina],
  };
}

function safeAttempt(
  provider: InstrumentMetadataProvider,
  error: unknown,
): InstrumentMetadataFailure["attempts"][number] {
  const code =
    error instanceof InstrumentMetadataProviderError
      ? error.code
      : "source-unavailable";
  return {
    source: provider.id,
    code,
    message: `${provider.id} ${SAFE_MESSAGES[code]}`,
  };
}

function selectedErrorCode(
  attempts: InstrumentMetadataFailure["attempts"],
  deadlineReached: boolean,
): InstrumentMetadataProviderErrorCode {
  return (
    ERROR_PRIORITY.find((code) =>
      (deadlineReached && code === "source-timeout") ||
      attempts.some((attempt) => attempt.code === code),
    ) ?? "no-data"
  );
}

function throwIfChainAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return;
  throw (
    signal.reason ??
    new InstrumentMetadataProviderError(
      "source-timeout",
      "证券元数据请求已终止",
    )
  );
}

function hasChineseName(name: string) {
  return HAN_CHARACTER.test(name);
}

function hkProviderTimeoutMs(
  provider: InstrumentMetadataProvider,
  remainingMs: number,
  isLast: boolean,
) {
  if (provider.id === "hkex") return Math.min(HKEX_PROVIDER_TIMEOUT_MS, remainingMs);
  // Share unused time with later sources. After a full HKEX timeout this
  // leaves about 4s for Tencent, then 2s each for Eastmoney and Sina.
  return isLast ? remainingMs : Math.floor(remainingMs / 2);
}

class HkexProviderDeadlineError extends InstrumentMetadataProviderError {
  constructor() {
    super("source-timeout", "港股证券元数据请求超时");
    this.name = "HkexProviderDeadlineError";
  }
}

async function resolveHongKongProvider(
  provider: InstrumentMetadataProvider,
  lookup: InstrumentLookup,
  fetcher: typeof fetch,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ResolvedInstrument> {
  const controller = new AbortController();
  let onAbort: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const interruption = new Promise<never>((_, reject) => {
    onAbort = () => {
      const reason = signal?.reason ?? new DOMException("Aborted", "AbortError");
      controller.abort(reason);
      reject(reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    timeout = setTimeout(() => {
      const error = new HkexProviderDeadlineError();
      reject(error);
      controller.abort(error);
    }, timeoutMs);
  });
  const boundedFetch: typeof fetch = (input, init) => fetcher(input, {
    ...init,
    signal: composeAbortSignals(controller.signal, init?.signal),
  });
  try {
    const resolve = provider instanceof HkexDirectoryProvider
      ? provider.resolve(lookup, boundedFetch, controller.signal)
      : provider.resolve(lookup, boundedFetch);
    try {
      return await Promise.race([resolve, interruption]);
    } catch (error) {
      if (
        error instanceof HkexProviderDeadlineError &&
        provider instanceof HkexDirectoryProvider &&
        !signal?.aborted
      ) {
        const readyEtp = provider.getReadyEtp(lookup);
        if (readyEtp) {
          return validateProviderMetadataResult(
            readyEtp,
            lookup,
            "港交所 ETP 目录",
          );
        }
      }
      throw error;
    }
  } finally {
    if (timeout) clearTimeout(timeout);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
}

function withPrimaryLocalizedName(
  primary: ResolvedInstrument,
  market: InstrumentLookup["market"],
): ResolvedInstrument {
  if (
    primary.localizedName ||
    (market !== "US" && market !== "HK") ||
    !hasChineseName(primary.name)
  ) {
    return primary;
  }
  return {
    ...primary,
    localizedName: validateLocalizedInstrumentName({
      name: primary.name,
      locale: "zh-CN",
      source: primary.source,
      resolvedAt: primary.resolvedAt,
    }),
  };
}

async function resolveOptionalLocalization(
  provider: InstrumentMetadataProvider,
  lookup: InstrumentLookup,
  fetcher: typeof fetch,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<ResolvedInstrument> {
  const optionalController = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      const timeoutError = new InstrumentMetadataProviderError(
        "source-timeout",
        "中文证券名称请求超时",
      );
      optionalController.abort(timeoutError);
      reject(
        timeoutError,
      );
    }, timeoutMs);
  });
  const optionalFetcher: typeof fetch = (input, init) =>
    fetcher(input, {
      ...init,
      signal: composeAbortSignals(
        optionalController.signal,
        signal,
        init?.signal,
      ),
    });
  try {
    return await Promise.race([
      provider.resolve(lookup, optionalFetcher),
      timeoutPromise,
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export function createMetadataRouter(
  fetcher: typeof fetch = fetch,
  clock: () => number = Date.now,
  overrides: ProviderOverrides = {},
): InstrumentMetadataRouter {
  const defaults = defaultProviderOrder(fetcher, clock);
  const providers = {
    ...defaults,
    ...overrides,
  };

  return {
    async resolve(lookup, signal) {
      const attempts: InstrumentMetadataFailure["attempts"] = [];
      const deadlineAt = clock() + METADATA_REQUEST_TIMEOUT_MS;
      const sources = providers[lookup.market];
      let deadlineReached = false;
      for (const [index, provider] of sources.entries()) {
        throwIfChainAborted(signal);
        if (!provider.supports(lookup)) continue;
        let timeoutMs: number | undefined;
        if (lookup.market === "HK") {
          timeoutMs = hkProviderTimeoutMs(
            provider,
            deadlineAt - clock() - METADATA_DEADLINE_GUARD_MS,
            index === sources.length - 1,
          );
          if (timeoutMs <= 0) {
            deadlineReached = true;
            break;
          }
        }
        let resolved: ResolvedInstrument;
        try {
          resolved = timeoutMs !== undefined
            ? await resolveHongKongProvider(provider, lookup, fetcher, timeoutMs, signal)
            : await provider.resolve(lookup, fetcher);
        } catch (error) {
          throwIfChainAborted(signal);
          attempts.push(safeAttempt(provider, error));
          continue;
        }
        throwIfChainAborted(signal);
        try {
          const primary = withPrimaryLocalizedName(
            validateResolvedInstrument(resolved, lookup),
            lookup.market,
          );
          if (
            (lookup.market !== "US" && lookup.market !== "HK") ||
            primary.localizedName
          ) {
            return primary;
          }

          const localizedProvider = providers[lookup.market].find(
            (candidate) => candidate.id === "tencent",
          );
          if (
            !localizedProvider ||
            localizedProvider === provider ||
            !localizedProvider.supports(lookup)
          ) {
            return primary;
          }
          const localizationTimeoutMs = Math.min(
            OPTIONAL_LOCALIZATION_MAX_TIMEOUT_MS,
            deadlineAt - clock() - METADATA_DEADLINE_GUARD_MS,
          );
          if (localizationTimeoutMs <= 0) return primary;
          try {
            const localized = await resolveOptionalLocalization(
              localizedProvider,
              lookup,
              fetcher,
              signal,
              localizationTimeoutMs,
            );
            const verifiedLocalized = validateResolvedInstrument(
              localized,
              lookup,
            );
            if (!hasChineseName(verifiedLocalized.name)) return primary;
            const localizedName = validateLocalizedInstrumentName({
              name: verifiedLocalized.name,
              locale: "zh-CN",
              source: verifiedLocalized.source,
              resolvedAt: verifiedLocalized.resolvedAt,
            });
            return { ...primary, localizedName };
          } catch {
            return primary;
          }
        } catch {
          attempts.push(
            safeAttempt(
              provider,
              new InstrumentMetadataProviderError(
                "invalid-response",
                "证券元数据响应无效",
              ),
            ),
          );
        }
      }

      throw new InstrumentMetadataResolutionError(
        selectedErrorCode(attempts, deadlineReached),
        {
          ...lookup,
          attempts,
        },
      );
    },
  };
}
