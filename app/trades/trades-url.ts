import type { WorkspaceView } from "../components/workspace/workspace-bootstrap";

export type FormalWorkspaceView = Exclude<WorkspaceView, "dashboard" | "review" | "library">;
export type TradesSearchParams = Record<string, string | string[] | undefined>;

export type TradesRoute =
  | { kind: "workspace"; view: Exclude<WorkspaceView, "dashboard" | "review"> }
  | { kind: "simulation" }
  | { kind: "external" };

const FORMAL_VIEWS = new Set<FormalWorkspaceView>(["insights", "data", "settings"]);

function singleView(value: string | string[] | undefined): string | undefined {
  // A repeated view key was historically not a room selector. Keep that
  // boundary instead of silently choosing the first (or last) value.
  return typeof value === "string" ? value : undefined;
}

export function readFormalWorkspaceView(value: string | string[] | undefined): FormalWorkspaceView | undefined {
  const view = singleView(value);
  return view && FORMAL_VIEWS.has(view as FormalWorkspaceView) ? view as FormalWorkspaceView : undefined;
}

export function serializeTradesSearchParams(params: TradesSearchParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") search.append(key, value);
  }
  return search.toString();
}

function viewFromSearchParams(params: URLSearchParams): string | undefined {
  // The browser-side history reader historically used URLSearchParams.get(),
  // so a repeated key keeps its first-value semantics. The server-side
  // searchParams object is handled separately by singleView below.
  return params.get("view") ?? undefined;
}

export function readTradesRoute(input: URL | TradesSearchParams): TradesRoute {
  if (input instanceof URL) {
    if (input.pathname !== "/trades") return { kind: "external" };
    const view = viewFromSearchParams(input.searchParams);
    if (view === "simulation") return { kind: "simulation" };
    return { kind: "workspace", view: readFormalWorkspaceView(view) ?? "library" };
  }

  const view = singleView(input.view);
  if (view === "simulation") return { kind: "simulation" };
  return { kind: "workspace", view: readFormalWorkspaceView(view) ?? "library" };
}
