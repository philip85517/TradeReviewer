// Version keys belong to the execution contract. Management has its own revision.
export const packageLabels = { screen: "标的筛选", entry: "买入信号", exit: "止盈止损" } as const;
export type PackageKind = keyof typeof packageLabels;
export const packageKinds = Object.keys(packageLabels) as PackageKind[];
export type RulePackage = {
  kind: PackageKind;
  id: string;
  version: string;
  name: string;
  description: string;
  source: string;
  publishedAt: string;
  firstDevelopedAt: string;
  importedAt: string | null;
  input: string;
  output: string;
  market: string;
  warmup: string;
  semantics: string;
  compatibility: string;
  parameter: string;
  unit: string;
  min: number;
  max: number;
  presets: Record<string, number>;
};
export type Management = { pinned: boolean; archived: boolean; order: number; tags: string[]; note: string };
export type ManagedPackage = RulePackage &
  Management & {
    versions: RulePackage[];
    references: {
      latest: number | null;
      current: number | null;
      historical: number | null;
      experiments: number | null;
    };
  };
export type Slot = { id: string; version: string; preset: string; value: number };
export type Composition = {
  name: string;
  description: string;
  slots: Record<PackageKind, Slot>;
  quantity: number;
  rebalance: "daily" | "hold";
};
export type Method = Composition & {
  id: string;
  version: number;
  publishedAt: string;
  source: string;
  sourceVersion?: { id: string; version: number };
  packages: Record<PackageKind, RulePackage>;
  experiments: number | null;
};
export type Catalog = { revision: number; packages: ManagedPackage[]; methods: Method[] };
export type ManagementCommand =
  | { type: "manage"; id: string; changes: Partial<Omit<Management, "order">> }
  | { type: "sort"; kind: PackageKind; ids: string[] };
export type SaveMethod = {
  type: "save";
  mode: "create" | "update" | "copy";
  base?: { id: string; version: number };
  draft: Composition;
  keepArchived: boolean;
  key: string;
};
export type CatalogResult = { catalog: Catalog; saved?: Method };
