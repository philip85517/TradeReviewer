"use client";

import { TradeReviewWorkspace, type TradeReviewWorkspaceProps } from "../components/trade-review-workspace";

type LiveProps = Pick<TradeReviewWorkspaceProps, "initialFrame" | "initialView"> & {
  homeLibraryEntry: NonNullable<TradeReviewWorkspaceProps["homeLibraryEntry"]>;
  showDemo: false;
  formalSimulationEntry: true;
};

// Keep the browser import static so the workspace and its styles can preload.
export function LiveWorkspace(props: LiveProps) {
  return <TradeReviewWorkspace {...props} />;
}
