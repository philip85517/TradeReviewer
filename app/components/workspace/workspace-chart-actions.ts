import type { Dispatch, SetStateAction } from "react";

import {
  applyDrawingCommand,
  redoDrawingAtCursor,
  setAllDrawingsLockedAtCursor,
  undoDrawingAtCursor,
  type DrawingCommand,
  type DrawingHistory,
} from "../../lib/chart/drawing-commands";
import type { DrawingTool } from "../../lib/chart/drawings";
import type { Timeframe } from "../../lib/market/types";
import type { ChartSettings } from "../../lib/storage/chart-settings-contract";
import type { SqliteHttpClient } from "../../lib/storage/sqlite-http-client";
import { persistChartSettings } from "../chart/chart-settings-sync";

type WorkspaceChartActionsOptions = {
  activeCursor: string;
  timeframe: Timeframe;
  storageClient: Pick<SqliteHttpClient, "putSettings">;
  setActiveTool: Dispatch<SetStateAction<DrawingTool>>;
  setDrawingHistory: Dispatch<SetStateAction<DrawingHistory>>;
  setImportError: Dispatch<SetStateAction<string | null>>;
  setChartSettingsError?: Dispatch<SetStateAction<string | null>>;
  setLayersOpen: Dispatch<SetStateAction<boolean>>;
  setSettings: Dispatch<SetStateAction<ChartSettings>>;
  setSelectedDrawingId: Dispatch<SetStateAction<string | null>>;
};

export function createWorkspaceChartActions({
  activeCursor,
  timeframe,
  storageClient,
  setActiveTool,
  setDrawingHistory,
  setImportError,
  setChartSettingsError,
  setLayersOpen,
  setSettings,
  setSelectedDrawingId,
}: WorkspaceChartActionsOptions) {
  function applyCommand(command: DrawingCommand) {
    setDrawingHistory((history) =>
      applyDrawingCommand(history, command, activeCursor),
    );
    if (command.type === "add") setActiveTool("cursor");
  }

  return {
    onToggleLayers: () => setLayersOpen((open) => !open),
    onSettingsChange: (next: ChartSettings) => {
      persistChartSettings({ next, setSettings, storageClient, setImportError, setChartSettingsError });
    },
    onToolChange: setActiveTool,
    onDrawingCommand: applyCommand,
    onSelectDrawing: setSelectedDrawingId,
    onUndoDrawing: () =>
      setDrawingHistory((history) =>
        undoDrawingAtCursor(
          history,
          activeCursor,
          timeframe,
        ),
      ),
    onRedoDrawing: () =>
      setDrawingHistory((history) =>
        redoDrawingAtCursor(
          history,
          activeCursor,
          timeframe,
        ),
      ),
    onClearDrawings: () =>
      setDrawingHistory((history) =>
        history.present
          .filter(
            (drawing) =>
              drawing.createdAtCursor <= activeCursor &&
              !drawing.locked,
          )
          .reduce(
            (next, drawing) =>
              applyDrawingCommand(next, {
                type: "delete",
                id: drawing.id,
              }),
            history,
          ),
      ),
    onToggleAllDrawings: () =>
      setDrawingHistory((history) =>
        setAllDrawingsLockedAtCursor(
          history,
          activeCursor,
          timeframe,
        ),
      ),
  };
}

export type WorkspaceChartActions = ReturnType<typeof createWorkspaceChartActions>;
