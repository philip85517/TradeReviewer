import type { ComponentType } from "react";

import type { RecallWorkspaceProps } from "../recall/recall-workspace-types";

export type RecallWorkspaceComponent = ComponentType<RecallWorkspaceProps>;

let loadedRecallWorkspace: RecallWorkspaceComponent | null = null;
let recallWorkspaceLoad: Promise<RecallWorkspaceComponent> | null = null;

/** Share one parsed RecallWorkspace module between explicit prewarm and host mount. */
export function loadRecallWorkspace() {
  if (loadedRecallWorkspace) return Promise.resolve(loadedRecallWorkspace);
  if (recallWorkspaceLoad) return recallWorkspaceLoad;

  const pending = import("../recall/recall-workspace").then(module => {
    loadedRecallWorkspace = module.RecallWorkspace;
    return loadedRecallWorkspace;
  });
  recallWorkspaceLoad = pending;
  pending.catch(() => {
    if (recallWorkspaceLoad === pending) recallWorkspaceLoad = null;
  });
  return pending;
}

export function getLoadedRecallWorkspace() {
  return loadedRecallWorkspace;
}
