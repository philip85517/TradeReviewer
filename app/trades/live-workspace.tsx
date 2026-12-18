"use client";

import type { ComponentProps } from "react";
import { TradeReviewWorkspace } from "../components/trade-review-workspace";

type LiveProps = Pick<ComponentProps<typeof TradeReviewWorkspace>, "initialFrame" | "homeLibraryEntry" | "initialView"> & {
  showDemo: false;
  formalSimulationEntry: true;
};

// Keep the browser import static so the workspace and its styles can preload.
export function LiveWorkspace(props: LiveProps) {
  return <TradeReviewWorkspace {...props} />;
}
