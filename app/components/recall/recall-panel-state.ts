export type RecallPanelState = {
  episodeId: string;
  planOpen: boolean;
  moreOpen: boolean;
  /** The plan state to restore when More closes on a narrow workspace. */
  rememberedPlanOpen: boolean | null;
};

export type RecallPanelAction =
  | { type: "toggle-more"; contentWidth: number }
  | { type: "toggle-plan"; contentWidth: number }
  | { type: "open-plan"; closeMore?: boolean }
  | { type: "close-plan" }
  | { type: "sync-more-width"; contentWidth: number }
  | { type: "episode-change"; episodeId: string };

const RECALL_PLAN_YIELD_WIDTH = 1105;

/**
 * Keep the More disclosure and plan panel as one explicit layout state.
 * Narrow More mode yields the plan panel while preserving the user's prior
 * open/closed choice for the next explicit More close.
 */
export function transitionRecallPanelState(
  state: RecallPanelState,
  action: RecallPanelAction,
): RecallPanelState {
  if (action.type === "episode-change") {
    if (action.episodeId === state.episodeId) return state;
    return {
      episodeId: action.episodeId,
      planOpen: true,
      moreOpen: false,
      rememberedPlanOpen: null,
    };
  }

  if (action.type === "toggle-more") {
    if (state.moreOpen) {
      return {
        ...state,
        moreOpen: false,
        planOpen: state.rememberedPlanOpen ?? state.planOpen,
        rememberedPlanOpen: null,
      };
    }
    if (action.contentWidth <= RECALL_PLAN_YIELD_WIDTH) {
      return {
        ...state,
        moreOpen: true,
        planOpen: false,
        rememberedPlanOpen: state.planOpen,
      };
    }
    return { ...state, moreOpen: true, rememberedPlanOpen: null };
  }

  if (action.type === "toggle-plan") {
    if (state.planOpen) return { ...state, planOpen: false, rememberedPlanOpen: null };
    if (state.moreOpen && action.contentWidth <= RECALL_PLAN_YIELD_WIDTH) {
      return {
        ...state,
        planOpen: true,
        moreOpen: false,
        rememberedPlanOpen: null,
      };
    }
    return { ...state, planOpen: true, rememberedPlanOpen: null };
  }

  if (action.type === "open-plan") {
    const closeMore = action.closeMore !== false;
    return {
      ...state,
      planOpen: true,
      moreOpen: closeMore ? false : state.moreOpen,
      rememberedPlanOpen: null,
    };
  }

  if (action.type === "close-plan") {
    return { ...state, planOpen: false, rememberedPlanOpen: null };
  }

  if (state.moreOpen && action.contentWidth > RECALL_PLAN_YIELD_WIDTH && state.rememberedPlanOpen !== null) {
    return {
      ...state,
      planOpen: state.rememberedPlanOpen,
      rememberedPlanOpen: null,
    };
  }

  if (state.moreOpen && action.contentWidth <= RECALL_PLAN_YIELD_WIDTH && state.rememberedPlanOpen === null) {
    return {
      ...state,
      planOpen: false,
      rememberedPlanOpen: state.planOpen,
    };
  }
  return state;
}
