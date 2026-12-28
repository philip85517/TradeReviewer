"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Catalog, SaveMethod, Method } from "../../lib/contracts/strategy-catalog";
import {
  allocation,
  newDraft,
  type Allocation,
  type Draft,
  type Preview,
  type Experiment,
} from "../../lib/contracts/strategy-experiments";
import { trapDialogTab } from "./dialog-focus";
import { Composer } from "./compose";
import { readObservation, rememberObservation } from "./replay-preferences";
import { draftCodes, Experiments, type OpenExperiment, type SaveReceipt } from "./experiments";
import { readField, rememberField, type FieldTarget } from "./experiment-field";
import { ExperimentSetup } from "./experiment-setup";

class ExperimentRejected extends Error {}
class SaveConflict extends ExperimentRejected {
  constructor(readonly items?: Experiment[]) {
    super("草稿已变更，本次未保存。");
  }
}

async function request<T>(body?: object, suffix = "") {
  const response = await fetch("/api/strategy/experiments" + suffix, {
    cache: "no-store",
    ...(body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
  if (response.status === 409 && body && "action" in body && body.action === "save") throw new SaveConflict();
  const result = (await response.json().catch((error) => {
    if (body && "action" in body && body.action === "save" && response.status >= 400 && response.status < 500) {
      throw new ExperimentRejected("草稿保存请求被拒绝，请检查输入。");
    }
    throw error;
  })) as T & { error?: { message?: string } };
  if (!response.ok) {
    if (response.status < 500) throw new ExperimentRejected(result?.error?.message || "实验请求失败，请重试");
    throw new Error(result?.error?.message || "实验服务暂时不可用，请重试");
  }
  return result as T;
}

function matchesSave(item: Experiment, draft: Draft) {
  return item.status === "草稿" &&
    JSON.stringify(item.draft) === JSON.stringify({ ...draft, revision: draft.revision + 1 });
}

function copyName(draft: Draft, items: Experiment[]) {
  const names = new Set(items.map((item) => item.draft.name));
  names.add(draft.name);
  const title = draft.name.trim() || "未命名实验";
  for (let n = 1; ; n++) {
    const prefix = n === 1 ? "副本 · " : `副本 ${n} · `;
    const name = (prefix + title).slice(0, 80).replace(/[\uD800-\uDBFF]$/, "");
    if (!names.has(name)) return name;
  }
}

async function saveDraft(draft: Draft, retry: boolean) {
  if (retry) {
    // A lost response can follow a committed write. Only replay at the original revision.
    let items: Experiment[];
    let existing: Experiment | undefined;
    try {
      items = await request<Experiment[]>();
      existing = items.find((item) => item.draft.id === draft.id);
    } catch {
      throw new Error("暂时无法核对草稿，输入仍在。请稍后重试。");
    }
    if (existing && matchesSave(existing, draft)) return existing;
    const unchanged = existing
      ? existing.status === "草稿" && existing.draft.revision === draft.revision
      : draft.revision === 0;
    if (!unchanged) {
      throw new SaveConflict(items);
    }
  }
  const saved = await request<Experiment>({ action: "save", draft });
  if (!matchesSave(saved, draft)) throw new Error();
  return saved;
}

type Props = {
  active: boolean;
  catalog: Catalog;
  library: () => void;
  demo: () => void;
  reload: () => Promise<void>;
  compose: (command: SaveMethod) => Promise<Method>;
};
export function ExperimentPanel({ active, catalog, library, demo, reload, compose }: Props) {
  const [items, setItems] = useState<Experiment[]>();
  const restore = useRef(true);
  const conflictCopy = useRef<string | undefined>(undefined);
  const saveReceipt = useRef<SaveReceipt | undefined>(undefined);
  const [inherited, setInherited] = useState<Experiment["seen"]>();
  const [current, setCurrent] = useState<OpenExperiment>();
  const [draft, setDraft] = useState<Draft>();
  const [resumeField, setResumeField] = useState<FieldTarget>();
  const lastEdit = useRef<FieldTarget | undefined>(undefined);
  function openFields(saved: Draft) {
    lastEdit.current = undefined;
    setResumeField(readField(saved));
  }
  const [preview, setPreview] = useState<Preview>();
  const [addedMethod, setAddedMethod] = useState<Pick<Method, "id" | "version">>();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<Draft>();
  const [conflict, setConflict] = useState<{ saved?: Draft; unavailable?: boolean; missing?: boolean }>();
  const [pendingSave, setPendingSave] = useState<{ draft: Draft; visible: boolean }>();
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | { message: string; id: string }>("");
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const inFlight = useRef(false);
  const generation = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const destination = useRef<string>("");
  const position = useRef(0);
  const setup = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLElement | null>(null);
  const load = useCallback(() => {
    const token = ++generation.current;
    setLoadError("");
    setRefreshing(true);
    void request<Experiment[]>()
      .then((data) => {
        if (token !== generation.current) return;
        setItems(data);
        if (restore.current) {
          restore.current = false;
          const id = readObservation();
          setCurrent(data.find((item) => item.draft.id === id && item.status !== "草稿"));
        }
      })
      .catch(() => {
        if (token === generation.current) setLoadError("实验读取失败，请重试。");
      })
      .finally(() => {
        if (token === generation.current) setRefreshing(false);
      });
  }, []);
  useEffect(() => {
    if (!active) return;
    const frame = requestAnimationFrame(load);
    return () => cancelAnimationFrame(frame);
  }, [active, load]);
  useEffect(() => {
    if (!draft) return;
    function unload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    function navigate(e: MouseEvent) {
      const a = e.target instanceof Element ? e.target.closest("a") : null;
      if (
        !a ||
        a.target ||
        e.defaultPrevented ||
        e.button ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      if (!inFlight.current) {
        destination.current = a.href;
        dialog.current?.showModal();
      }
    }
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", navigate, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", navigate, true);
    };
  }, [draft]);
  function finish() {
    conflictCopy.current = undefined;
    setConflict(undefined);
    setUnconfirmed(undefined);
    setPendingSave(undefined);
    setDraft(undefined);
    setPreview(undefined);
    setEditing(false);
    setError("");
    setCurrent(undefined);
    dialog.current?.close();
    const url = destination.current;
    destination.current = "";
    if (url) requestAnimationFrame(() => window.location.assign(url));
  }
  // A confirmation applies only to the revision actually shown in the comparison.
  async function compareSaved(local: Draft, checked?: Experiment[], approved?: Draft) {
    let item: Experiment | undefined;
    try {
      const list = checked ?? await request<Experiment[]>();
      item = list.find((entry) => entry.draft.id === local.id);
      // Discarding local edits and returning to the list must also show the new revision.
      ++generation.current;
      setRefreshing(false);
      setLoadError("");
      setItems(list);
    } catch {
      setConflict({});
      setError("草稿已变更，暂时无法读取已保存版本。本地输入仍在。");
      return;
    }
    if (!item || item.status !== "草稿" || item.draft.revision <= local.revision) {
      setConflict({ unavailable: true, missing: !item });
      setError(!item ? "原草稿已不存在，无法另存。本地输入仍在。" : "原草稿已变更，无法重载。本地输入仍在。");
      return;
    }
    if (!approved || approved.revision !== item.draft.revision) {
      setConflict({ saved: item.draft });
      setError(approved ? "草稿再次变更，已保留本地输入，请重新核对。" : "草稿已变更，本次未保存。本地输入仍在。");
      return;
    }
    setInherited(item.seen);
    setPreview(undefined);
    setUnconfirmed(undefined);
    setAddedMethod(undefined);
    openFields(item.draft);
    setDraft({ ...item.draft, step: local.step });
    setConflict(undefined);
    setError("");
  }
  async function readSaved() {
    if (!draft || !conflict || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await compareSaved(draft, undefined, conflict.saved);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  function saveCopy() {
    if (!draft || !conflict || inFlight.current) return;
    void send("save", {
      ...draft,
      id: crypto.randomUUID(),
      revision: 0,
      copiedFrom: draft.id,
      coverageToken: undefined,
      name: copyName(draft, items ?? []),
    });
  }
  async function send(action: "save" | "preview" | "confirm", d: Draft, selected?: Allocation) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const copying = action === "save" && draft && d.id !== draft.id;
    if (!copying) {
      setError("");
      setConflict(undefined);
    }
    dialog.current?.close();
    try {
      const body = { action, draft: d, fingerprint: action === "confirm" ? preview?.fingerprint : undefined };
      if (action === "preview") {
        const fresh = await request<Preview>(body);
        setPreview(fresh);
        setDraft({ ...d, step: d.step === 4 ? 4 : 3 });
      } else {
        const item = action === "save"
          ? await saveDraft(d, pendingSave?.draft === d)
          : await request<Experiment>(body);
        if (item.draft.id !== d.id || (action === "confirm" && item.status === "草稿")) throw Error();
        if (action === "save") rememberField(item.draft, lastEdit.current ?? (copying ? undefined : resumeField));
        generation.current++;
        setRefreshing(false);
        setLoadError("");
        setItems((old) => [item, ...(old ?? []).filter((x) => x.draft.id !== item.draft.id)]);
        const savedAsCopy = action === "save" && (copying || conflictCopy.current === item.draft.id);
        if (action === "save") {
          saveReceipt.current = { id: item.draft.id, copy: !!savedAsCopy };
        }
        finish();
        if (action === "confirm") {
          const fresh = item.status === "未开始" && !item.lastView;
          const group = fresh && selected
            ? item.draft.groups.findIndex((g) => g.id === selected.id && g.version === selected.version)
            : -1;
          // Only the newly opened workspace gets this hint. List entries retain server state.
          setCurrent(fresh ? { ...item, createdGroup: Math.max(0, group) } : item);
          void reload().catch(() => setNotice("实验已创建，策略引用数暂未刷新。"));
        } else {
          const message = savedAsCopy
            ? `已另存为新草稿「${d.name}」，原实验未修改。`
            : "草稿已保存，可从我的实验继续编辑。";
          setNotice({ message, id: item.draft.id });
        }
      }
    } catch (e) {
      destination.current = "";
      if (action === "save") {
        setPendingSave(e instanceof ExperimentRejected ? undefined : { draft: d, visible: true });
        if (copying) {
          if (e instanceof ExperimentRejected && !(e instanceof SaveConflict)) {
            setError(`另存失败，本地输入仍在。${e.message}`);
            return;
          }
          // A copy may already exist. Retry (including via the exit dialog) with its ID.
          conflictCopy.current = d.id;
          setResumeField(undefined);
          setDraft(d);
          setInherited(items?.find((item) => item.draft.id === d.copiedFrom)?.seen);
          setPreview(undefined);
          setUnconfirmed(undefined);
          setAddedMethod(undefined);
          setConflict(undefined);
          if (!(e instanceof SaveConflict)) {
            setError("未收到另存回执。重试会先核对副本，原草稿未修改。");
            return;
          }
        }
      } else if (pendingSave) {
        setPendingSave({ ...pendingSave, visible: false });
      }
      if (e instanceof SaveConflict) {
        await compareSaved(d, e.items);
        return;
      }
      if (action === "confirm" && !(e instanceof ExperimentRejected)) {
        setUnconfirmed(d);
        setError("未收到创建回执。重试会核对原请求，已创建的实验不会重复创建。也可返回列表核对。");
      } else {
        setUnconfirmed(undefined);
        setError(
          e instanceof Error && /[\u4e00-\u9fff]/.test(e.message)
            ? e.message
            : action === "save"
              ? "未收到保存回执，输入仍在。请核对后重试。"
              : "未收到成功回执，输入仍在。请重试或返回列表核对。",
        );
      }
      if (action !== "save") void reload().catch(() => {});
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function result(id: string) {
    const token = ++generation.current;
    setLoadError("");
    setRefreshing(false);
    try {
      const item = await request<Experiment | null>(undefined, "?result=" + encodeURIComponent(id));
      if (token !== generation.current) return;
      if (!item) throw Error();
      rememberObservation("");
      setCurrent(item);
    } catch {
      if (token === generation.current) setLoadError("读取期末结果失败，请返回列表重试。");
    }
  }
  const resumeSavedField = useRef<() => boolean>(null);
  const restoreTarget = useRef<"source" | "newGroup" | "resumeSelection" | "resumeKeyboard" | null>(null);
  function begin(d: Draft, seen?: Experiment["seen"]) {
    const keyboard = document.activeElement?.matches("[data-experiment] button:focus-visible");
    restoreTarget.current = d.step !== 2 ? null : keyboard ? "resumeKeyboard" : "resumeSelection";
    ++generation.current;
    setRefreshing(false);
    rememberObservation("");
    setInherited(seen);
    openFields(d);
    setDraft(d);
    setCurrent(undefined);
    setPreview(undefined);
    setError("");
    setNotice("");
    setAddedMethod(undefined);
    if (d.step !== 2) window.scrollTo(0, 0);
    if (d.step >= 3) void send("preview", d);
  }
  function returnFromComposer(added = false) {
    restoreTarget.current = added ? "newGroup" : "source";
    setEditing(false);
  }
  useLayoutEffect(() => {
    if (editing || !restoreTarget.current) return;
    const target = restoreTarget.current;
    restoreTarget.current = null;
    if (target === "resumeSelection" || target === "resumeKeyboard") {
      const fields = Array.from(setup.current?.querySelectorAll<HTMLInputElement>(".ew-funds input") ?? []);
      const missing = fields.find((input) => !input.value.trim());
      if (!missing && resumeSavedField.current?.()) return;
      window.scrollTo(0, 0);
      // Only available when every group and the setup have passed validation.
      const shortcut = target === "resumeKeyboard" && fields.length
        ? setup.current?.querySelector<HTMLButtonElement>(".ew-step-action:enabled")
        : null;
      const next = missing ?? shortcut ?? fields[0] ??
        setup.current?.querySelector<HTMLInputElement>(".ew-search input");
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (target === "newGroup") {
      const cards = setup.current?.querySelectorAll<HTMLElement>(".ew-funds");
      const funds = cards?.item(cards.length - 1);
      if (funds) {
        funds.querySelector("input")?.focus({ preventScroll: true });
        funds.scrollIntoView({ block: "center" });
        return;
      }
    }
    source.current?.focus({ preventScroll: true });
    window.scrollTo(0, position.current);
  }, [editing, draft?.id]);
  const original = draft?.copiedFrom && items?.find((item) => item.draft.id === draft.copiedFrom);
  return (
    <>
      <div hidden={!!draft}>
        {notice && (
          <p ref={noticeRef} role="status" className="ex-source">
            {typeof notice === "string" ? notice : <>{notice.message} {draftCodes(items ?? []).get(notice.id)}</>}
          </p>
        )}
        {refreshing && items && (
          <p className="sr-only" role="status">
            正在更新实验…
          </p>
        )}
        {loadError && (
          <p role="alert">
            {loadError} <button onClick={load}>重新读取</button>
          </p>
        )}
        {items ? (
          <Experiments
            compose={compose}
            reload={reload}
            active={active && !draft}
            saveReceiptRef={saveReceipt}
            noticeRef={noticeRef}
            items={items}
            catalog={catalog}
            current={current}
            open={(item) => {
              setNotice("");
              if (item.status === "草稿") begin(item.draft, item.seen);
              else if (item.status === "完成") void result(item.draft.id);
              else {
                ++generation.current;
                setRefreshing(false);
                setCurrent(item);
              }
            }}
            back={() => {
              rememberObservation("");
              setCurrent(undefined);
              load();
            }}
            create={() => begin(newDraft())}
            copy={(item) =>
              begin(
                {
                  ...item.draft,
                  coverageToken: undefined,
                  copiedFrom: item.draft.id,
                  id: crypto.randomUUID(),
                  revision: 0,
                  name: (item.draft.name + " 副本").slice(0, 80),
                  step: 1,
                },
                item.seen,
              )
            }
            library={library}
            demo={demo}
          />
        ) : (
          <div>
            <button onClick={library}>策略库</button>
            {!loadError && <p role="status">正在读取实验…</p>}
          </div>
        )}
      </div>
      {draft && (
        <div hidden={editing} ref={setup}>
          {draft.copiedFrom && (
            <p className="st-hint ex-source">
              复制自 <strong>{original ? original.draft.name : draft.copiedFrom}</strong>
              {inherited && ` · 原实验已查看至 ${inherited.date}。新实验保留已看记录，不能视作首次盲看。`}
            </p>
          )}
          <ExperimentSetup
            resumeField={resumeField}
            resumeSavedField={resumeSavedField}
            onFieldEdit={(target) => { lastEdit.current = target; }}
            addedMethod={addedMethod}
            draft={draft}
            catalog={catalog}
            preview={preview}
            busy={busy}
            error={error}
            retryConfirm={unconfirmed === draft}
            retrySave={pendingSave?.draft === draft && pendingSave.visible}
            conflict={conflict && {
              ...conflict,
              read: readSaved,
              saveCopy: conflict.missing ? undefined : saveCopy,
              keep: () => {
                setConflict(undefined);
                setError("");
              },
            }}
            change={(next) => {
              setConflict(undefined);
              if (addedMethod && (next.step !== 2 ||
                !next.groups.some((g) => g.id === addedMethod.id && g.version === addedMethod.version))) {
                setAddedMethod(undefined);
              }
              setDraft(next);
              setPendingSave(undefined);
              setError("");
              if (next.step < 3) setPreview(undefined);
            }}
            leave={() => {
              if (!inFlight.current) {
                destination.current = "";
                dialog.current?.showModal();
              }
            }}
            save={() => send("save", draft)}
            preflight={() => send("preview", draft)}
            confirm={(selected) => send("confirm", draft, selected)}
            compose={() => {
              source.current = document.activeElement as HTMLElement;
              position.current = window.scrollY;
              setAddedMethod(undefined);
              setEditing(true);
              window.scrollTo(0, 0);
            }}
          />
        </div>
      )}
      {draft && editing && (
        <Composer
          inlineCreate
          catalog={catalog}
          copy={false}
          reload={reload}
          cancel={() => returnFromComposer()}
          save={async (command) => {
            const method = await compose(command);
            setConflict(undefined);
            setDraft({ ...draft, groups: [...draft.groups, allocation(method)] });
            setPreview(undefined);
            setError("");
            setAddedMethod({ id: method.id, version: method.version });
            returnFromComposer(true);
          }}
        />
      )}
      <dialog
        className="sc-exit st-card"
        ref={dialog}
        onKeyDown={trapDialogTab}
        aria-labelledby="sc-exit-title"
        onCancel={() => {
          destination.current = "";
        }}
      >
        <h2 id="sc-exit-title">离开实验编辑？</h2>
        <p>
          保存草稿后可以从当前步骤继续。放弃本次修改会保留上次保存的版本。
          {editing && "尚未保存的策略组装内容不会写入实验草稿。"}
        </p>
        <div className="st-actions">
          <button
            onClick={() => {
              destination.current = "";
              dialog.current?.close();
            }}
          >
            继续编辑
          </button>
          <button onClick={finish}>放弃本次修改</button>
          <button
            className="st-primary"
            onClick={() => {
              if (draft) void send("save", draft);
            }}
          >
            保存草稿
          </button>
        </div>
      </dialog>
    </>
  );
}
