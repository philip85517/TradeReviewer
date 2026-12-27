"use client";

import {
  ChevronDown,
  CloudOff,
  CircleHelp,
  Layers3,
  Maximize2,
  Minimize2,
  Settings,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";

import type { TimeframeAvailability } from "../../lib/market/availability";
import type { Timeframe } from "../../lib/market/types";
import type { ChartSettings } from "../../lib/storage/chart-settings";
import { ChartSettingsPopover } from "./chart-settings-popover";
import {
  InstrumentSearchPopover,
  type SearchableInstrument,
} from "./instrument-search-popover";
import { MarketDataPopover, type MarketDataDetails } from "./market-data-popover";
import type { useFullscreen } from "./use-fullscreen";

const timeframes: Array<{ value: Timeframe; label: string }> = [
  { value: "15m", label: "15m" },
  { value: "1h", label: "1H" },
  { value: "4h", label: "4H" },
  { value: "1D", label: "1D" },
  { value: "1W", label: "1W" },
];

type Props = {
  timeframe: Timeframe;
  timeframeAvailability: TimeframeAvailability;
  onTimeframeChange: (timeframe: Timeframe) => void;
  instruments: SearchableInstrument[];
  onSelectInstrument: (instrumentId: string) => void;
  dataDetails: MarketDataDetails[];
  onRefreshMarketData: (() => void) | undefined;
  refreshDisabledReason: string | undefined;
  layersOpen: boolean;
  layersDisabledReason: string | undefined;
  onToggleLayers: () => void;
  onFitAll?: () => void;
  fullscreen: ReturnType<typeof useFullscreen>;
  settings: ChartSettings;
  onSettingsChange: (settings: ChartSettings) => void;
  symbol: string;
  instrumentName: string;
  market: string;
  onOpenShortcuts?: () => void;
  /** Replay hosts use this to stop playback before a symbol is changed. */
  onPausePlayback?: () => void;
  /** Enables the compact current-instrument card used by the B replay header. */
  recallMode?: boolean;
};

export function ChartToolbar({
  timeframe,
  timeframeAvailability,
  onTimeframeChange,
  instruments,
  onSelectInstrument,
  dataDetails,
  onRefreshMarketData,
  refreshDisabledReason,
  layersOpen,
  layersDisabledReason,
  onToggleLayers,
  onFitAll,
  fullscreen,
  settings,
  onSettingsChange,
  symbol,
  instrumentName,
  market,
  onOpenShortcuts,
  onPausePlayback,
  recallMode = false,
}: Props) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const dataTriggerRef = useRef<HTMLButtonElement>(null);
  const settingsTriggerRef = useRef<HTMLButtonElement>(null);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const closeData = useCallback(() => setDataOpen(false), []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const availability = timeframeAvailability;
  // A disabled button cannot receive Tab. Group equal reasons into one
  // keyboard stop without making an unavailable period actionable.
  const unavailable = new Map<string, string[]>();
  for (const item of timeframes) {
    if (availability[item.value].enabled) continue;
    const reason = availability[item.value].reason || "当前周期不可用";
    unavailable.set(reason, [...(unavailable.get(reason) ?? []), item.label]);
  }
  const periodHelp = Array.from(unavailable, ([why, periods]) => periods.join("、") + " · " + why).join("。");
  const fullscreenDisabledReason = fullscreen.supported
    ? undefined
    : "浏览器不支持全屏";
  const fullscreenLabel = fullscreen.isFullscreen
    ? "退出全屏"
    : "进入全屏";
  const displayedFullscreenError = fullscreen.error ?? fullscreenError;
  const periodHelpId = "chart-toolbar-period-help";
  const disabledPeriodHelpId = "chart-toolbar-disabled-period-help";
  const layersHelpId = "chart-toolbar-layers-help";
  const fullscreenHelpId = "chart-toolbar-fullscreen-help";

  return (
    <div className="chart-toolbar" aria-label="图表工具栏">
      <button
        type="button"
        className="symbol-control"
        style={{ border: 0, background: "transparent", color: "inherit", cursor: "pointer", textAlign: "left" }}
        aria-label="搜索标的"
        title={recallMode ? undefined : `${instrumentName || "未提供全名"} · ${symbol} · ${market}`}
        data-full-name={`${instrumentName || "未提供全名"} · ${symbol} · ${market}`}
        aria-expanded={searchOpen}
        aria-haspopup="dialog"
        ref={searchTriggerRef}
        onClick={() => {
          setDataOpen(false);
          setSettingsOpen(false);
          if (!searchOpen) onPausePlayback?.();
          setSearchOpen(!searchOpen);
        }}
      >
        <div className="symbol-avatar">{symbol.slice(0, 1)}</div>
        {recallMode ? (
          <div className="symbol-control-copy">
            <strong>{symbol}</strong>
            <span className="symbol-control-company">{instrumentName || "未提供全名"}</span>
            <span className="symbol-control-market">{market}</span>
          </div>
        ) : (
          <div>
            <strong>{symbol}</strong>
            <span>{instrumentName} · {market}</span>
          </div>
        )}
        <ChevronDown size={14} />
      </button>
      <div className="toolbar-divider" />
      <div className="timeframe-group" role="group" aria-label="K 线周期"
        tabIndex={periodHelp ? 0 : undefined}
        aria-describedby={periodHelp ? periodHelpId : undefined}
        data-help={periodHelp || undefined}
      >
        {periodHelp && <span id={periodHelpId} className="sr-only">{periodHelp}</span>}
        {timeframes.map((item) => {
          const currentAvailability = availability[item.value];
          const disabledReason = currentAvailability.reason;
          return (
            <button
              key={item.value}
              className={timeframe === item.value ? "active" : ""}
              aria-label={`切换到 ${item.value}`}
              aria-describedby={disabledReason ? disabledPeriodHelpId : undefined}
              title={disabledReason}
              disabled={!currentAvailability.enabled}
              onClick={() => onTimeframeChange(item.value)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {periodHelp && <span id={disabledPeriodHelpId} className="sr-only">{periodHelp}</span>}
      <div className="toolbar-spacer" />
      <button
        className="local-data-badge"
        aria-label="行情数据详情"
        aria-expanded={dataOpen}
        aria-haspopup="dialog"
        ref={dataTriggerRef}
        onClick={() => {
          setSearchOpen(false);
          setSettingsOpen(false);
          setDataOpen((open) => !open);
        }}
      >
        <CloudOff size={14} />
        本地数据
      </button>
      {!recallMode && <button
        className={`icon-button${layersOpen ? " active" : ""}`}
        aria-label="图层"
        aria-expanded={layersOpen}
        aria-pressed={layersOpen}
        disabled={Boolean(layersDisabledReason)}
        title={layersDisabledReason}
        aria-describedby={layersDisabledReason ? layersHelpId : undefined}
        onClick={onToggleLayers}
      >
        <Layers3 size={17} />
      </button>}
      <button
        className={`icon-button${fullscreen.isFullscreen ? " active" : ""}`}
        aria-label={fullscreenLabel}
        aria-pressed={fullscreen.isFullscreen}
        disabled={!fullscreen.supported}
        title={fullscreenDisabledReason ?? fullscreenLabel}
        aria-describedby={fullscreenDisabledReason ? fullscreenHelpId : undefined}
        onClick={() => {
          setFullscreenError(null);
          void fullscreen.toggleFullscreen().catch(() => {
            setFullscreenError("无法切换全屏");
          });
        }}
      >
        {fullscreen.isFullscreen ? (
          <Minimize2 size={17} />
        ) : (
          <Maximize2 size={17} />
        )}
      </button>
      {layersDisabledReason && <span id={layersHelpId} className="sr-only">{layersDisabledReason}</span>}
      {fullscreenDisabledReason && <span id={fullscreenHelpId} className="sr-only">{fullscreenDisabledReason}</span>}
      {onOpenShortcuts && <button type="button" className="icon-button" aria-label="快捷键说明" title="快捷键说明" onClick={onOpenShortcuts}><CircleHelp size={17} /></button>}
      {displayedFullscreenError ? <span className="toolbar-status" role="status">{displayedFullscreenError}</span> : null}
      <button
        className="icon-button"
        aria-label="图表设置"
        aria-expanded={settingsOpen}
        aria-haspopup="dialog"
        ref={settingsTriggerRef}
        onClick={() => {
          setSearchOpen(false);
          setDataOpen(false);
          setSettingsOpen((open) => !open);
        }}
      >
        <Settings size={17} />
      </button>
      {onFitAll && <button type="button" className="recall-fit-all" onClick={onFitAll}>适应全部</button>}
      <InstrumentSearchPopover
        open={searchOpen}
        instruments={instruments}
        onClose={closeSearch}
        onSelectInstrument={onSelectInstrument}
        triggerRef={searchTriggerRef}
        currentInstrument={recallMode ? { id: `${market}:${symbol}`, name: instrumentName, symbol, market } : undefined}
      />
      <MarketDataPopover
        open={dataOpen}
        details={dataDetails}
        onClose={closeData}
        onRefresh={onRefreshMarketData}
        refreshDisabledReason={refreshDisabledReason}
        triggerRef={dataTriggerRef}
      />
      <ChartSettingsPopover
        open={settingsOpen}
        settings={settings}
        onClose={closeSettings}
        onSettingsChange={onSettingsChange}
        triggerRef={settingsTriggerRef}
      />
    </div>
  );
}
