import { useDemoChartTools } from "./workspace-demo-host";
import type { ReviewChartLocateRequest } from "../../lib/replay/chart-location";
import { REVIEW_ID } from "./demo-session";
import type { WorkspaceBootstrapInput } from "./workspace-bootstrap";
import type { DemoReplayFrame } from "../../lib/demo/replay-frame";
import { createDrawingHistory, type DrawingHistory } from "../../lib/chart/drawing-commands";
import type { Timeframe } from "../../lib/market/types";
import { DEFAULT_CHART_SETTINGS, type ChartSettings } from "../../lib/storage/chart-settings-contract";
import type { EpisodeReviewState } from "../../lib/storage/review-storage";
import type { PendingImportedReplayRestore } from "./use-workspace-market-reads";
import { replayCursorForEpisode } from "./episode-timeline";
import {
  applyChartSettingsToDocument,
  createChartSettingsSetter,
  hasPendingChartSettingsWrite,
  subscribeToPersistedChartSettings,
} from "../chart/chart-settings-sync";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type WorkspaceChartBootstrapSelection = Pick<
  WorkspaceBootstrapInput["actions"]["selection"],
  "restoreEpisode" | "restoreDemo" | "resetSelection" | "setFrame"
>;

export function useWorkspaceChartSession(
  initialFrame: DemoReplayFrame,
  showDemo: boolean,
) {
  const [timeframe, setTimeframe] = useState<Timeframe>("1D");
  const [legacyTimeframe, setLegacyTimeframe] = useState<"1D" | "1W">("1D");
  const [historyMode, setHistoryMode] = useState<"history" | "replay">("history");
  const [frame, setFrame] = useState(initialFrame);
  const chartTools = useDemoChartTools();
  const [drawingHistory, setDrawingHistory] = useState<DrawingHistory>(
    () => createDrawingHistory(),
  );
  const [activePanelTab, setActivePanelTab] = useState<"stats" | "notes">(
    "stats",
  );
  // Do not paint the temporary default over the confirmed pre-hydration color.
  const [loadedSettings, setSettingsState] = useState<ChartSettings>();
  const settings = loadedSettings ?? DEFAULT_CHART_SETTINGS;
  const setSettings = useMemo(
    () => createChartSettingsSetter(next => setSettingsState(previous =>
      typeof next === "function" ? next(previous ?? DEFAULT_CHART_SETTINGS) : next,
    )),
    [],
  );
  useLayoutEffect(() => {
    if (loadedSettings) applyChartSettingsToDocument(loadedSettings);
  }, [loadedSettings]);
  useEffect(() => {
    const unsubscribe = subscribeToPersistedChartSettings(next => {
      // A cross-tab refresh adopts only the semantic color. Keep local
      // toggles, replay drafts and an in-flight local preview untouched.
      if (hasPendingChartSettingsWrite()) return;
      setSettingsState(previous => ({
        ...(previous ?? DEFAULT_CHART_SETTINGS),
        colorScheme: next.colorScheme,
      }));
    });
    return unsubscribe;
  }, []);

  const [selectedInstrumentId, setSelectedInstrumentId] = useState(
    showDemo ? "demo" : "",
  );
  const [selectedEpisodeId, setSelectedEpisodeId] = useState(REVIEW_ID);
  const currentSelectionRef = useRef({ instrumentId: selectedInstrumentId, episodeId: selectedEpisodeId });
  useLayoutEffect(() => {
    currentSelectionRef.current = { instrumentId: selectedInstrumentId, episodeId: selectedEpisodeId };
  }, [selectedInstrumentId, selectedEpisodeId]);
  const [locateRequest, setLocateRequest] = useState<ReviewChartLocateRequest>();
  const [importedCursor, setImportedCursor] = useState(initialFrame.cursor);

  const [reviewStates, setReviewStates] = useState<
    Record<string, EpisodeReviewState>
  >({});
  const drawingDraftsRef = useRef<Record<string, EpisodeReviewState>>({});
  const drawingSaveErrorsRef = useRef<Record<string, string>>({});
  const drawingEpisodeRef = useRef<string | undefined>(
    showDemo ? REVIEW_ID : undefined,
  );
  const importedReplaySelectionGeneration = useRef(0);
  const importedReplayInteractionGeneration = useRef(0);
  const pendingImportedReplayRestore = useRef<PendingImportedReplayRestore | undefined>(undefined);

  const onReplaySelectionChange = useCallback(() => {
    importedReplaySelectionGeneration.current += 1;
    pendingImportedReplayRestore.current = undefined;
  }, []);
  const invalidatePendingImportedReplayRestore = useCallback(() => {
    importedReplayInteractionGeneration.current += 1;
    pendingImportedReplayRestore.current = undefined;
  }, []);

  const bootstrapSelection: WorkspaceChartBootstrapSelection = {
    restoreEpisode(instrumentId, episodeId, startedAt, stored) {
      setSelectedInstrumentId(instrumentId);
      setSelectedEpisodeId(episodeId);
      setTimeframe(stored?.timeframe ?? "15m");
      setImportedCursor(stored?.replayCursor ?? replayCursorForEpisode([], startedAt));
      setActivePanelTab(stored?.activePanelTab ?? "stats");
      setDrawingHistory(createDrawingHistory(stored?.drawings ?? []));
    },
    restoreDemo(stored) {
      setTimeframe(stored.timeframe);
      setActivePanelTab(stored.activePanelTab);
      setDrawingHistory(createDrawingHistory(stored.drawings));
    },
    resetSelection() {
      setSelectedInstrumentId("");
      setSelectedEpisodeId(REVIEW_ID);
    },
    setFrame,
  };

  return {
    timeframe,
    setTimeframe,
    legacyTimeframe,
    setLegacyTimeframe,
    historyMode,
    setHistoryMode,
    frame,
    setFrame,
    chartTools,
    drawingHistory,
    setDrawingHistory,
    activePanelTab,
    setActivePanelTab,
    settings,
    setSettings,
    selectedInstrumentId,
    setSelectedInstrumentId,
    selectedEpisodeId,
    setSelectedEpisodeId,
    currentSelectionRef,
    locateRequest,
    setLocateRequest,
    importedCursor,
    setImportedCursor,
    reviewStates,
    setReviewStates,
    drawingDraftsRef,
    drawingSaveErrorsRef,
    drawingEpisodeRef,
    importedReplaySelectionGeneration,
    importedReplayInteractionGeneration,
    pendingImportedReplayRestore,
    onReplaySelectionChange,
    invalidatePendingImportedReplayRestore,
    bootstrapSelection,
  };
}
