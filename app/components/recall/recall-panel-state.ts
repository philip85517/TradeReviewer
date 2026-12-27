export type RecallPanelState = {
  episodeId: string;
  planOpen: boolean;
  moreOpen: boolean;
  ledgerOpen: boolean;
  lastDock: "plan" | "ledger";
};

export type RecallPanelAction =
  | { type: "toggle-more"; contentWidth?: number }
  | { type: "toggle-plan" | "toggle-ledger" | "resize"; contentWidth: number }
  | { type: "open-plan"; closeMore?: boolean; contentWidth?: number }
  | { type: "close-plan" }
  | { type: "episode-change"; episodeId: string };

// Leave 960px of plot after the rail, price axis and both sidebars.
export const DOUBLE_DOCK_WIDTH = 44 + 84 + 240 + 320 + 960;

export function transitionRecallPanelState(state: RecallPanelState, action: RecallPanelAction): RecallPanelState {
  switch (action.type) {
    case "episode-change":
      return action.episodeId === state.episodeId ? state : { ...state, episodeId: action.episodeId, moreOpen: false };
    case "toggle-more":
      return { ...state, moreOpen: !state.moreOpen };
    case "close-plan":
      return { ...state, planOpen: false };
    case "toggle-ledger":
      return state.ledgerOpen ? { ...state, ledgerOpen: false } : {
        ...state, ledgerOpen: true, lastDock: "ledger", moreOpen: false,
        planOpen: state.planOpen && action.contentWidth >= DOUBLE_DOCK_WIDTH,
      };
    case "toggle-plan":
    case "open-plan":
      if (action.type === "toggle-plan" && state.planOpen) return { ...state, planOpen: false };
      return {
        ...state, planOpen: true, lastDock: "plan",
        ledgerOpen: state.ledgerOpen && (action.contentWidth ?? 0) >= DOUBLE_DOCK_WIDTH,
        moreOpen: action.type === "open-plan" && action.closeMore === false && state.moreOpen,
      };
    case "resize":
      if (!state.planOpen || !state.ledgerOpen || action.contentWidth >= DOUBLE_DOCK_WIDTH) return state;
      return { ...state, ledgerOpen: state.lastDock === "ledger", planOpen: state.lastDock === "plan" };
  }
}
