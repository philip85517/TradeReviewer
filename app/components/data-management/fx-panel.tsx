"use client";

import { useRef } from "react";

import type { FxState } from "../../lib/fx/room-contracts";

export type FxPanelProps = {
  state: FxState | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRefresh: () => void | Promise<void>;
};

const CURRENCIES = [
  { code: "USD", label: "美元" },
  { code: "HKD", label: "港币" },
] as const;

type CurrencyCode = (typeof CURRENCIES)[number]["code"];

function formatTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(parsed));
}

export function FxPanel({ state, loading, refreshing, error, onRefresh }: FxPanelProps) {
  const refreshLockRef = useRef(false);
  const sourceTime = state?.publishedAt ? formatTime(state.publishedAt) : null;
  const fetchedTime = state?.fetchedAt ? formatTime(state.fetchedAt) : null;
  const staleError = state?.error;
  const refreshFailed = Boolean(error) || staleError?.startsWith("更新失败：");
  const availableCurrencies = CURRENCIES
    .filter(({ code }) => typeof state?.rates[code] === "string" && state.rates[code].trim())
    .map(({ code }) => code as CurrencyCode);
  const missingCurrencies = CURRENCIES
    .filter(({ code }) => !availableCurrencies.includes(code))
    .map(({ code }) => code as CurrencyCode);
  const hasCompleteQuote = availableCurrencies.length === CURRENCIES.length;
  const hasPartialQuote = availableCurrencies.length > 0 && missingCurrencies.length > 0;
  const unavailable = !state || availableCurrencies.length === 0;

  async function handleRefresh() {
    if (loading || refreshing || refreshLockRef.current) return;
    refreshLockRef.current = true;
    try {
      await onRefresh();
    } finally {
      refreshLockRef.current = false;
    }
  }

  return (
    <div className="data-management-fx" aria-label="当前估值参考汇率（中行）">
      <div className="data-management-fx-source">
        <strong>当前估值参考汇率（中行）</strong>
        <span>中国银行 · 中行折算价（源报价每100单位外币，以下换算为1外币）</span>
        <small>用于当前估值参考；不代表历史绩效折算快照。</small>
      </div>

      {loading && !state ? (
        <p className="data-management-fx-status">正在读取汇率…</p>
      ) : (
        <div className="data-management-fx-rates">
          {CURRENCIES.map(({ code, label }) => {
            const rate = state?.rates[code];
            return (
              <div className="data-management-fx-rate" key={code}>
                <div>
                  <strong>{code}/CNY</strong>
                  <span>{label}</span>
                </div>
                <div className="data-management-fx-rate-value">
                  <strong>
                    <span>1 {code} = </span>
                    <span>{rate ?? "暂无"}</span>
                    <span> CNY</span>
                  </strong>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="data-management-fx-feedback">
        {!loading && hasCompleteQuote && refreshFailed && (
          <p className="data-management-fx-status">
            未能获取新汇率，{fetchedTime ? `仍用 ${fetchedTime} 的汇率` : "仍保留当前汇率"}。原币金额不变，请稍后重试。
          </p>
        )}
        {!loading && hasPartialQuote && (
          <p className="data-management-fx-status">
            {refreshFailed && (fetchedTime ? `未能获取新汇率，仍显示 ${fetchedTime} 的报价。` : "未能获取新汇率。")}
            已有 {availableCurrencies.join("、")} 汇率，缺少 {missingCurrencies.join("、")} 汇率。
            {refreshFailed && "原币金额不变，请稍后重试。"}
          </p>
        )}
        {!loading && unavailable && !refreshFailed && (
          <p className="data-management-fx-status">暂无可用汇率，原币金额会继续保留。</p>
        )}
        {!loading && unavailable && refreshFailed && (
          <p className="data-management-fx-status">未能获取新汇率，暂无可用汇率。原币金额会继续保留，请稍后重试。</p>
        )}
      </div>

      {(sourceTime || fetchedTime || CURRENCIES.some(({ code }) => state?.publishedAtByCurrency[code]) || staleError || error) && (
        <details className="data-management-fx-details">
          <summary>查看来源与技术详情</summary>
          <div className="data-management-fx-details-content">
            {sourceTime && <p>最近源数据：{sourceTime}</p>}
            {fetchedTime && <p>最近获取：{fetchedTime}</p>}
            {CURRENCIES.map(({ code }) => {
              const publishedAt = formatTime(state?.publishedAtByCurrency[code]);
              return publishedAt ? <p key={code}>{code} 源发布时间：{publishedAt}</p> : null;
            })}
            {staleError && <p className="data-management-fx-error">{staleError}</p>}
            {error && <p className="data-management-fx-error">{error}</p>}
          </div>
        </details>
      )}

      <button
        type="button"
        className="data-management-fx-refresh"
        aria-disabled={loading || refreshing || undefined}
        aria-busy={refreshing || undefined}
        onKeyDown={event => {
          if ((event.key === "Enter" || event.key === " ") && (loading || refreshing || event.repeat)) {
            event.preventDefault();
          }
        }}
        onClick={handleRefresh}
        disabled={loading}
      >
        {refreshing ? "刷新中…" : "刷新汇率"}
      </button>
    </div>
  );
}
