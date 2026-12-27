"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";

type RecallShortcuts = {
  modalOpen: boolean;
  toggleLedger?: () => void;
  selectLine?: (tool: "horizontal-line" | "parallel-channel") => void;
  toggleRecord?: () => void;
  closePanel?: () => void;
  replayReady: boolean;
  historyMode: boolean;
  navigationLocked: boolean;
  canPlay: boolean;
  changeDrawingHistory: (redo: boolean) => void;
  selectText: () => void;
  deleteDrawing?: () => void;
  nextBar: () => void;
  previousBar: () => void;
  nextDecision: () => void;
  previousDecision: () => void;
  togglePlaying: () => void;
  pause: () => void;
};

export function useRecallShortcuts(actions: RecallShortcuts) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutCloseRef = useRef<HTMLButtonElement>(null);
  const shortcutTriggerRef = useRef<HTMLElement | null>(null);

  function closeShortcuts() {
    setShortcutsOpen(false);
    window.requestAnimationFrame(() => shortcutTriggerRef.current?.focus());
  }

  function openShortcuts(trigger?: HTMLElement | null) {
    shortcutTriggerRef.current = trigger ?? (document.activeElement as HTMLElement | null);
    setShortcutsOpen(true);
  }

  useEffect(() => {
    if (!shortcutsOpen) return;
    const frame = window.requestAnimationFrame(() => shortcutCloseRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [shortcutsOpen]);

  function handleWorkspaceKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || actions.modalOpen || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const target = event.target as HTMLElement;
    if (target.matches(".timeframe-group, input, textarea, select") || target.isContentEditable) return;
    if (shortcutsOpen) {
      if (event.key === "Escape" || event.key === "?") {
        event.preventDefault();
        closeShortcuts();
      }
      return;
    }
    if (target.closest('[role="dialog"], [role="menu"]')) return;
    if (event.key === "?") {
      event.preventDefault();
      actions.pause();
      openShortcuts(target);
      return;
    }

    if (event.key === "Escape" && actions.closePanel) {
      event.preventDefault();
      actions.closePanel();
      return;
    }
    if (!actions.replayReady) return;
    if (event.key.toLowerCase() === "l" && actions.toggleLedger && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
      event.preventDefault();
      actions.toggleLedger();
      return;
    }
    if (event.key.toLowerCase() === "r" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
      event.preventDefault();
      actions.toggleRecord?.();
      return;
    }
    if (actions.historyMode) return;
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && !event.altKey && key === "z") {
      event.preventDefault();
      actions.pause();
      actions.changeDrawingHistory(event.shiftKey);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if ((key === "delete" || key === "backspace") && actions.deleteDrawing &&
      !event.repeat && !target.closest(".recall-plan-sidebar, #recall-ledger, .recall-replay-bar")) {
      event.preventDefault();
      actions.pause();
      actions.deleteDrawing();
      return;
    }
    if ((key === "h" || key === "p") && actions.selectLine) {
      event.preventDefault();
      actions.selectLine(key === "h" ? "horizontal-line" : "parallel-channel");
      return;
    }
    // An editable snapshot owns its annotations, but its replay boundary is fixed.
    if (key === "t" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      actions.selectText();
      return;
    }
    // Keep help and drawing shortcuts available without advancing replay from the tool menu.
    if (actions.navigationLocked || target.closest(".drawing-toolbar")) return;
    if (key === " " && (!actions.canPlay || target.closest("button, summary, [role=button]"))) return;
    const command = key === "arrowright" ? actions.nextBar
      : key === "arrowleft" ? actions.previousBar
      : key === "j" ? actions.previousDecision
      : key === "k" ? actions.nextDecision
      : key === " " ? actions.togglePlaying
      : null;
    if (!command) return;
    event.preventDefault();
    if (key !== " ") actions.pause();
    command();
  }

  return { handleWorkspaceKeyDown, openShortcuts, closeShortcuts, shortcutsOpen, shortcutCloseRef };
}
