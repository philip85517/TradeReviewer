import { useCallback, useState } from "react";
import { useModalFocus } from "../import/use-modal-focus";
import type { RecallConfirmRequest, RecallLeaveDestination } from "./recall-workspace-types";

export function useRecallConfirmation(
  loading: boolean,
  localEditIssue: string | null,
  setPlaying: (playing: boolean) => void,
) {
  const [confirmRequest, setConfirmRequest] = useState<RecallConfirmRequest | null>(null);
  const dismissConfirm = useCallback(() => {
    const request = confirmRequest;
    setConfirmRequest(null);
    request?.onCancel?.();
  }, [confirmRequest]);
  const acceptConfirm = useCallback(() => {
    const request = confirmRequest;
    setConfirmRequest(null);
    void request?.onConfirm?.();
  }, [confirmRequest]);
  const openConfirm = useCallback((request: RecallConfirmRequest) => {
    setConfirmRequest(request);
  }, []);
  const confirmRoomLeave = useCallback((destination: RecallLeaveDestination, blocked: boolean) => {
    if (confirmRequest || loading) return Promise.resolve(false);
    setPlaying(false);
    return new Promise<boolean>(resolve => {
      openConfirm({
        title: "复盘尚未保存",
        message: blocked
          ? `${localEditIssue ?? "请先处理顶部的保存问题"}，再前往${destination}。当前编辑和回放位置会保留。`
          : `保存成功后将前往${destination}。取消可留在当前复盘继续编辑。`,
        confirmLabel: "保存后离开",
        onConfirm: blocked ? undefined : () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  }, [confirmRequest, loading, localEditIssue, openConfirm, setPlaying]);
  const confirmDialogRef = useModalFocus(dismissConfirm, Boolean(confirmRequest));

  const dialog = confirmRequest && (
    <div className="recall-confirm-backdrop" role="presentation">
      <section
        ref={confirmDialogRef}
        className="recall-confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recall-confirm-title"
        aria-describedby="recall-confirm-message"
      >
        <h2 id="recall-confirm-title">{confirmRequest.title ?? "确认操作"}</h2>
        <p id="recall-confirm-message">{confirmRequest.message}</p>
        <footer>
          <button type="button" onClick={dismissConfirm}>取消</button>
          {confirmRequest.onConfirm && <button type="button" className="primary" onClick={acceptConfirm}>{confirmRequest.confirmLabel ?? "确认"}</button>}
        </footer>
      </section>
    </div>
  );
  return { openConfirm, confirmRoomLeave, dialog };
}
