import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

test("ships the focused stock review interface", () => {
  const workspace = source("app/components/trade-review-workspace.tsx");
  const chart = source("app/components/review/review-chart-workspace.tsx");
  const library = source("app/components/library/trade-library.tsx");
  const episodeDetail = source("app/components/library/library-episode-detail.tsx");
  const queue = source("app/components/library/review-queue.tsx");

  const model = source("app/components/workspace/use-demo-chart-model.ts");
  const layout = source("app/components/workspace/use-review-layout.tsx");
  const recall = source("app/components/workspace/workspace-recall-host.tsx");
  assert.match(workspace, /useDemoChartModel\(/);
  assert.match(model, /focusedExecutions: selectedEpisode\?\.executions/);
  assert.match(workspace, /<WorkspaceReviewHeader/);
  assert.match(workspace, /<WorkspaceRecallHost/);
  assert.match(layout, /专注图表/);
  assert.match(recall, /专注图表/);
  assert.match(chart, /focusRange/);
  assert.match(library, /<LibraryEpisodeDetail\b[\s\S]*?\bopenReview=\{[^}]*\bopenFilteredReview\b/);
  assert.match(episodeDetail, /打开统一工作台/);
  assert.match(queue, /回合复盘队列/);
});
