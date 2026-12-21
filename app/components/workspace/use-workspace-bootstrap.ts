import { useEffect, useEffectEvent } from "react";
import {
  runWorkspaceBootstrapEffect,
  type WorkspaceBootstrapInput,
} from "./workspace-bootstrap";

export function useWorkspaceBootstrap(input: WorkspaceBootstrapInput): void {
  // Resolve values for this attempt only when a read trigger changes. Publication
  // and scope writes from that read must not start another bootstrap.
  const beginAttempt = useEffectEvent(() => runWorkspaceBootstrapEffect(input));
  const {
    acceptLibraryFx,
    activeAliasLoader,
    aliasRecoveryAttempt,
    bootstrapAttempt,
    initialFrameCursor,
    legacyStateExporter,
    showDemo,
    storageClient,
    libraryDataReloadKey,
    readLibraryData,
    completeLibraryDataScope,
    failLibraryDataScope,
    libraryDataScopeContext,
    libraryDataScopeFullRequested,
    libraryDataScopeRequest,
  } = input.lifecycle;

  useEffect(() => beginAttempt(), [
    acceptLibraryFx,
    activeAliasLoader,
    aliasRecoveryAttempt,
    bootstrapAttempt,
    initialFrameCursor,
    legacyStateExporter,
    showDemo,
    storageClient,
    libraryDataReloadKey,
    readLibraryData,
    completeLibraryDataScope,
    failLibraryDataScope,
    libraryDataScopeContext,
    libraryDataScopeFullRequested,
    libraryDataScopeRequest,
  ]);
}
