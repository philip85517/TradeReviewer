import type { ReactNode } from "react";
import styles from "./workspace-connecting.module.css";

// The temporary first-layout overlay is outside React. Share its decorative
// slots with SSR and hydration without mounting a second React root.
const slots = [
  [styles.rail, 6], [styles.title, 1], [styles.scope, 6], [styles.tools, 6],
  [styles.pagination, 3], [styles.header, 8],
  [styles.row, 8], [styles.row, 8], [styles.row, 8],
  [styles.row, 8], [styles.row, 8], [styles.row, 8],
] as const;
const title = "正在连接交易数据";
const message = "正在从 SQLite 读取交易记录…";
const statusClass = "review-workspace review-workspace-loading";
const statusLabel = "SQLite 存储状态";

export function createLibraryLoadingScreen() {
  const screen = document.createElement("div");
  screen.className = `trade-review-app ${styles.frame}`;
  screen.setAttribute("aria-live", "polite");
  for (const [className, count] of slots) {
    const slot = document.createElement("div");
    slot.className = className;
    slot.setAttribute("aria-hidden", "true");
    for (let i = 0; i < count; i++) slot.appendChild(document.createElement("i"));
    screen.appendChild(slot);
  }
  const status = document.createElement("section");
  status.className = statusClass;
  status.setAttribute("aria-busy", "true");
  status.setAttribute("aria-label", statusLabel);
  const heading = document.createElement("strong");
  heading.textContent = title;
  const detail = document.createElement("span");
  detail.textContent = message;
  status.appendChild(heading);
  status.appendChild(detail);
  const foreground = document.createElement("div");
  foreground.className = styles.foreground;
  foreground.appendChild(status);
  screen.appendChild(foreground);
  return screen;
}

// Return host elements so migration and error transitions keep the live region.
export function renderWorkspaceConnecting(library = false, content?: ReactNode, labelledBy?: string) {
  const status = content ?? (
    <section className={statusClass} aria-busy={true} aria-label={statusLabel}>
      <strong>{title}</strong>
      <span>{message}</span>
    </section>
  );
  return (
    <main className={library ? `trade-review-app ${styles.frame}` : "trade-review-app"} aria-live="polite" aria-labelledby={labelledBy}>
      {library ? <>
        {slots.map(([className, count], index) => (
          <div key={index} className={className} aria-hidden="true">
            {Array.from({ length: count }, (_, i) => <i key={i} />)}
          </div>
        ))}
        <div className={styles.foreground}>{status}</div>
      </> : status}
    </main>
  );
}

// Only the production SSR import in trades/live-workspace uses this component.
export function TradeReviewWorkspace({ formalSimulationEntry, showDemo, initialView }: {
  formalSimulationEntry?: boolean;
  showDemo?: boolean;
  initialView?: string;
}) {
  return renderWorkspaceConnecting(formalSimulationEntry && !showDemo && !initialView);
}
