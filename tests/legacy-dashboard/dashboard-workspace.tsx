"use client";

import { lazy } from "react";

import {
  TradeReviewWorkspace as CoreTradeReviewWorkspace,
  type TradeReviewWorkspaceProps,
} from "../../app/components/trade-review-workspace";

/** Load the legacy dashboard only for tests that exercise its real interaction path. */
export const loadDashboard = () => import("./review-dashboard");

const LazyDashboard = lazy(() =>
  loadDashboard().then(module => ({ default: module.ReviewDashboard })),
);

// Directory entries mount the core workspace directly, as they do in production.
type DashboardTestProps = TradeReviewWorkspaceProps & { homeLibraryEntry?: never };

export function DashboardTestWorkspace(props: DashboardTestProps) {
  return <CoreTradeReviewWorkspace {...props} Dashboard={LazyDashboard} />;
}
