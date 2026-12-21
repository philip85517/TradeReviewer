import { useCallback, useEffect, useRef, useState } from "react";
import type { DemoReplayFrame, DemoReplayMode } from "../../lib/demo/replay-frame";
import { candleKnowledgeAt, type Candle } from "../../lib/market/types";
import type { InstrumentTradeSummary } from "../../lib/trades/instruments";
import { fetchDemoFrame } from "./demo-session";

type PlaybackOptions = {
  frame: DemoReplayFrame;
  setFrame: (frame: DemoReplayFrame) => void;
  selectedImportedInstrument?: InstrumentTradeSummary;
  importedCanGoForward: boolean;
  importedTimelineCandles: readonly Candle[];
  activeCursor: string;
  setImportedCursor: (cursor: string) => void;
};

export function useWorkspacePlayback({
  frame, setFrame, selectedImportedInstrument, importedCanGoForward,
  importedTimelineCandles, activeCursor, setImportedCursor,
}: PlaybackOptions) {
  const [playing, setPlaying] = useState(false);
  const [stepping, setStepping] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [speed, setSpeed] = useState(700);
  const [demoReveal, setDemoReveal] = useState<{
    frame: DemoReplayFrame;
    request: { id: number; time: string };
  }>();
  // Selection and restore share the generation so leaving the demo invalidates a pending frame.
  const replayRequestSequence = useRef(0);

  function stopDemoPlayback(reason: "leave" | "switch") {
    // Leaving the page can let an existing restore finish. A new instrument
    // invalidates the restore too, so it cannot leave the next demo disabled.
    if (reason === "switch" || !restoring) replayRequestSequence.current += 1;
    if (reason === "switch") setRestoring(false);
    setPlaying(false);
    setStepping(false);
    setDemoReveal(undefined);
  }

  const requestFrame = useCallback(async (mode: DemoReplayMode) => {
    if (stepping || restoring) return;
    const requestId = ++replayRequestSequence.current;
    setStepping(true);
    setReplayError(null);
    try {
      const nextFrame = await fetchDemoFrame(mode, frame.cursor);
      if (requestId !== replayRequestSequence.current) return;
      setFrame(nextFrame);
      if (
        !selectedImportedInstrument &&
        nextFrame.cursor !== frame.cursor &&
        mode !== "restore"
      ) {
        setDemoReveal({ frame: nextFrame, request: { id: requestId, time: nextFrame.cursor } });
      } else {
        setDemoReveal(undefined);
      }
      if (!nextFrame.canGoForward) setPlaying(false);
    } catch {
      if (requestId !== replayRequestSequence.current) return;
      setPlaying(false);
      setReplayError("回放数据暂时无法读取，请重试。");
    } finally {
      if (requestId === replayRequestSequence.current) setStepping(false);
    }
  }, [frame.cursor, restoring, selectedImportedInstrument, setFrame, stepping]);

  useEffect(() => {
    if (!playing) return;
    if (selectedImportedInstrument) {
      if (!importedCanGoForward) {
        const timeout = window.setTimeout(() => setPlaying(false), 0);
        return () => window.clearTimeout(timeout);
      }
      const timeout = window.setTimeout(() => {
        const candle = importedTimelineCandles.find(item => candleKnowledgeAt(item) > activeCursor);
        const next = candle ? candleKnowledgeAt(candle) : activeCursor;
        setImportedCursor(next);
        if (!importedTimelineCandles.some(item => candleKnowledgeAt(item) > next)) {
          setPlaying(false);
        }
      }, speed);
      return () => window.clearTimeout(timeout);
    }
    if (!frame.canGoForward || stepping || restoring) return;
    const timeout = window.setTimeout(() => void requestFrame("next"), speed);
    return () => window.clearTimeout(timeout);
  }, [
    playing, selectedImportedInstrument, importedCanGoForward, importedTimelineCandles,
    activeCursor, setImportedCursor, speed, frame.canGoForward, stepping, restoring, requestFrame,
  ]);

  return {
    playing, setPlaying, stepping, stopDemoPlayback, restoring, setRestoring,
    replayError, setReplayError, speed, setSpeed, replayRequestSequence, requestFrame,
    demoRevealRequest: !selectedImportedInstrument && demoReveal?.frame === frame
      ? demoReveal.request
      : undefined,
  };
}
