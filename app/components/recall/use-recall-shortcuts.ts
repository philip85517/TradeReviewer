"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";

type RecallShortcuts = {
  modalOpen: boolean;
  replayReady: boolean;
  historyMode: boolean;
  navigationLocked: boolean;
  canPlay: boolean;
  changeDrawingHistory: (redo: boolean) => void;
  selectText: () => void;
  nextBar: () => void;
  previousBar: () => void;
  nextDecision: () => void;
  previousDecision: () => void;
  togglePlaying: () => void;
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
    if (actions.modalOpen || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const target = event.target as HTMLElement;
    if (target.matches(".timeframe-group, input, textarea, select") || target.isContentEditable) return;
    if (shortcutsOpen) {
      if (event.key === "Escape" || event.key === "?") {
        event.preventDefault();
        closeShortcuts();
      }
      return;
    }
    if (event.key === "?") {
      event.preventDefault();
      openShortcuts(target);
      return;
    }
    if (!actions.replayReady || actions.historyMode) return;
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && !event.altKey && key === "z") {
      event.preventDefault();
      actions.changeDrawingHistory(event.shiftKey);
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
    command();
  }

  return { handleWorkspaceKeyDown, openShortcuts, closeShortcuts, shortcutsOpen, shortcutCloseRef };
}
