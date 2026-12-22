"use client";

import { useEffect, useMemo, useState } from "react";
import type { StrategyDefinition, StrategyRule, StrategyRules } from "../../lib/contracts/strategy";
import type { RecallStrategyBinding, RecallStrategyCheckState, RecallStrategyExitAdherence } from "../../lib/recall/strategy-binding";
import type { RecallDocument, RecallPhase } from "../../lib/recall/types";
import { getRecallExitDecisions } from "../../lib/recall/exit-evaluations";
import type { TradeEpisode } from "../../lib/trades/types";

type RecallKnowledgeCutoff = {
  cursor: string;
  executionCursor: string;
};

export type RecallStrategyBindingPanelProps = {
  phase: RecallPhase;
  document: RecallDocument;
  knowledgeCutoff: RecallKnowledgeCutoff;
  episode: TradeEpisode;
  readOnly?: boolean;
  onChangeDocument: (document: RecallDocument) => void;
};

function isStrategyDefinition(value: unknown): value is StrategyDefinition {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<StrategyDefinition>;
  return typeof candidate.id === "string"
    && typeof candidate.versionId === "string"
    && typeof candidate.version === "number"
    && typeof candidate.name === "string"
    && Boolean(candidate.rules)
    && Array.isArray(candidate.rules?.entry)
    && Array.isArray(candidate.rules?.risk)
    && Array.isArray(candidate.rules?.exit);
}

function snapshotRules(rules: StrategyRules): StrategyRules {
  return {
    entry: rules.entry.map(rule => ({ ...rule, parameters: rule.parameters ? { ...rule.parameters } : undefined })),
    risk: rules.risk.map(rule => ({ ...rule, parameters: rule.parameters ? { ...rule.parameters } : undefined })),
    exit: rules.exit.map(rule => ({ ...rule, parameters: rule.parameters ? { ...rule.parameters } : undefined })),
  };
}

function checkDefaults(rules: readonly StrategyRule[], previous?: Record<string, RecallStrategyCheckState>): Record<string, RecallStrategyCheckState> {
  return Object.fromEntries(rules.map(rule => [rule.id, previous?.[rule.id] ?? (rule.enabled ? "unchecked" : "unknown")]));
}

function strategyOptionKey(strategy: Pick<StrategyDefinition, "id" | "versionId"> | Pick<RecallStrategyBinding, "strategyId" | "strategyVersionId">): string {
  return "strategyId" in strategy
    ? `${strategy.strategyId}:${strategy.strategyVersionId}`
    : `${strategy.id}:${strategy.versionId}`;
}

function localCutoff(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function bindingOption(binding: RecallStrategyBinding): StrategyDefinition {
  return {
    id: binding.strategyId,
    name: binding.name,
    market: "",
    currency: "",
    kind: "custom",
    description: "已绑定的规则版本快照",
    rules: binding.rules,
    input: {
      kind: "isolated-demo",
      provider: "recall-snapshot",
      version: binding.strategyVersionId,
      calendar: "",
      universe: [],
      currency: "",
      explicitFixture: true,
    },
    version: binding.strategyVersion,
    versionId: binding.strategyVersionId,
    archived: true,
    createdAt: binding.boundAt,
    updatedAt: binding.boundAt,
  };
}

function buildBinding(strategy: StrategyDefinition, previous: RecallStrategyBinding | undefined, document: RecallDocument, knowledgeCutoff: RecallKnowledgeCutoff): RecallStrategyBinding {
  const rules = snapshotRules(strategy.rules);
  const sameVersion = previous?.strategyVersionId === strategy.versionId;
  return {
    strategyId: strategy.id,
    strategyVersionId: strategy.versionId,
    strategyVersion: strategy.version,
    name: strategy.name,
    rules,
    boundAt: previous?.strategyVersionId === strategy.versionId ? previous.boundAt : new Date().toISOString(),
    boundPhase: "pre-entry",
    entryChecks: checkDefaults(rules.entry, sameVersion ? previous.entryChecks : undefined),
    riskChecks: checkDefaults(rules.risk, sameVersion ? previous.riskChecks : undefined),
    checksCutoff: previous?.strategyVersionId === strategy.versionId
      ? { ...previous.checksCutoff }
      : {
        cursor: knowledgeCutoff.cursor || document.working.cursor,
        executionCursor: knowledgeCutoff.executionCursor || document.working.executionCursor,
        hasSeenFuture: document.working.hasSeenFuture === true,
      },
    ...(previous?.strategyVersionId === strategy.versionId && previous.exitChecks ? { exitChecks: previous.exitChecks.map(check => ({ ...check, executionIds: [...check.executionIds], comparedRuleIds: [...check.comparedRuleIds] })) } : {}),
  };
}

function CheckGroup({
  label,
  readOnly,
  rules,
  checks,
  onChange,
}: {
  label: string;
  readOnly: boolean;
  rules: readonly StrategyRule[];
  checks: Record<string, RecallStrategyCheckState>;
  onChange: (ruleId: string, checked: boolean) => void;
}) {
  const enabledRules = rules.filter(rule => rule.enabled);
  const disabledRules = rules.filter(rule => !rule.enabled);
  return <fieldset disabled={readOnly} className="recall-strategy-binding__group">
    <legend>{label}</legend>
    {enabledRules.length === 0 && <p className="recall-strategy-binding__empty">暂无可勾选规则</p>}
    {enabledRules.map(rule => <label className="recall-strategy-binding__check" key={rule.id}>
      <input
        type="checkbox"
        checked={checks[rule.id] === "checked"}
        onChange={event => onChange(rule.id, event.currentTarget.checked)}
      />
      <span>{rule.label}</span>
      {rule.description && <small>{rule.description}</small>}
    </label>)}
    {disabledRules.map(rule => <label className="recall-strategy-binding__check recall-strategy-binding__check--disabled" key={rule.id}>
      <input type="checkbox" disabled checked={false} readOnly />
      <span>{rule.label}</span><small>已停用</small>
    </label>)}
  </fieldset>;
}

function ExitDisciplineChecks({
  binding,
  document,
  episode,
  readOnly,
  onChangeDocument,
}: {
  binding: RecallStrategyBinding;
  document: RecallDocument;
  episode: TradeEpisode;
  readOnly: boolean;
  onChangeDocument: (document: RecallDocument) => void;
}) {
  const exits = getRecallExitDecisions(document, episode);
  const updateExit = (decisionId: string, patch: {
    adherence?: RecallStrategyExitAdherence;
    comparedRuleIds?: string[];
    comparedPlanVersionId?: string | null;
  }) => {
    const exit = exits.find(candidate => candidate.decisionId === decisionId);
    if (!exit) return;
    const previous = binding.exitChecks?.find(check => check.decisionId === decisionId);
    const nextCheck = {
      decisionId,
      executionIds: [...exit.executionIds],
      adherence: previous?.adherence ?? null,
      recordedPhase: "post-review" as const,
      comparedRuleIds: previous?.comparedRuleIds ? [...previous.comparedRuleIds] : [],
      comparedPlanVersionId: previous?.comparedPlanVersionId ?? null,
      recordedAt: new Date().toISOString(),
      ...patch,
      ...(patch.adherence === "no-plan" ? { comparedRuleIds: [], comparedPlanVersionId: null } : {}),
    };
    const exitChecks = [...(binding.exitChecks ?? []).filter(check => check.decisionId !== decisionId), nextCheck];
    onChangeDocument({ ...document, strategyBinding: { ...binding, exitChecks } });
  };

  if (!exits.length) return <p className="recall-strategy-binding__empty">暂无可核对的退出决策</p>;
  return <div className="recall-strategy-binding__exit-list">
    {exits.map((exit, index) => {
      const current = binding.exitChecks?.find(check => check.decisionId === exit.decisionId);
      const selectedRules = new Set(current?.comparedRuleIds ?? []);
      return <section className="recall-strategy-binding__exit" key={exit.decisionId}>
        <h4>退出 {index + 1} · {exit.executedAt ? localCutoff(exit.executedAt) : "日期未知"}</h4>
        <p>{exit.action === "close" ? "清仓" : exit.action === "reduce" ? "减仓" : "动作未知"} · {exit.executionIds.length} 笔成交</p>
        <label className="recall-strategy-binding__select">
          <span>纪律判断</span>
          <select disabled={readOnly} aria-label={`退出 ${index + 1} 纪律判断`} value={current?.adherence ?? ""} onChange={event => updateExit(exit.decisionId, { adherence: (event.target.value || null) as RecallStrategyExitAdherence })}>
            <option value="">未评价</option>
            <option value="as-planned">严格遵循</option>
            <option value="deviated">计划外偏离</option>
            <option value="no-plan">无原计划</option>
          </select>
        </label>
        <fieldset disabled={readOnly || current?.adherence === "no-plan"} className="recall-strategy-binding__group">
          <legend>涉及的退出规则</legend>
          {binding.rules.exit.length === 0 && <p className="recall-strategy-binding__empty">暂无退出规则</p>}
          {binding.rules.exit.map(rule => <label className="recall-strategy-binding__check" key={rule.id}>
            <input type="checkbox" disabled={readOnly || !rule.enabled} checked={selectedRules.has(rule.id)} onChange={event => {
              const next = new Set(selectedRules);
              if (event.currentTarget.checked) next.add(rule.id); else next.delete(rule.id);
              updateExit(exit.decisionId, { comparedRuleIds: [...next] });
            }} />
            <span>{rule.label}</span>
            {(rule.description || !rule.enabled) && <small>{rule.description ?? "已停用"}</small>}
          </label>)}
        </fieldset>
        <label className="recall-strategy-binding__select">
          <span>比较计划版本</span>
          <select disabled={readOnly || current?.adherence === "no-plan"} aria-label={`退出 ${index + 1} 比较计划版本`} value={current?.comparedPlanVersionId ?? ""} onChange={event => updateExit(exit.decisionId, { comparedPlanVersionId: event.target.value || null })}>
            <option value="">未选择／未记录</option>
            {document.plans?.versions.map(version => <option key={version.id} value={version.id}>{version.id} · {localCutoff(version.retainedAt)}</option>)}
          </select>
        </label>
      </section>;
    })}
  </div>;
}

export function RecallStrategyBindingPanel({ phase, document, knowledgeCutoff, episode, readOnly = false, onChangeDocument }: RecallStrategyBindingPanelProps) {
  const [strategies, setStrategies] = useState<StrategyDefinition[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const binding = document.strategyBinding;

  useEffect(() => {
    if (phase !== "pre-entry") return;
    const controller = new AbortController();
    fetch("/api/strategy", { method: "GET", cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`策略列表加载失败（${response.status}）`);
        const payload: unknown = await response.json();
        if (!Array.isArray(payload)) throw new Error("策略列表格式无效");
        return payload.filter(isStrategyDefinition);
      })
      .then(setStrategies)
      .catch(error => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setLoadError(error instanceof Error ? error.message : "策略列表加载失败");
      })
    return () => controller.abort();
  }, [phase]);

  const options = useMemo(() => {
    if (!binding || strategies.some(strategy => `${strategy.id}:${strategy.versionId}` === `${binding.strategyId}:${binding.strategyVersionId}`)) return strategies;
    return [bindingOption(binding), ...strategies];
  }, [binding, strategies]);

  if (phase !== "pre-entry" && phase !== "post-review") return null;

  if (phase === "post-review") {
    if (!binding) return null;
    return <section data-element-id="RECALL-POST-RULE-CHECKLIST" className="recall-strategy-binding recall-strategy-binding--post" aria-label="策略退出纪律评价">
      <div className="recall-strategy-binding__heading">
        <div><h3>策略退出纪律评价</h3><p>按实际退出逐项核对已绑定的规则版本，不按盈亏自动评价。</p></div>
        <span className="recall-strategy-binding__version">v{binding.strategyVersion}</span>
      </div>
      <p className="recall-strategy-binding__snapshot">{binding.name} · 规则版本快照 · {localCutoff(binding.boundAt)}</p>
      <ExitDisciplineChecks binding={binding} document={document} episode={episode} readOnly={readOnly} onChangeDocument={onChangeDocument} />
    </section>;
  }

  const selectValue = binding ? `${binding.strategyId}:${binding.strategyVersionId}` : "";
  const chooseStrategy = (value: string) => {
    if (!value) {
      const withoutBinding = { ...document };
      delete withoutBinding.strategyBinding;
      onChangeDocument(withoutBinding);
      return;
    }
    const strategy = options.find(option => strategyOptionKey(option) === value);
    if (!strategy) return;
    onChangeDocument({
      ...document,
      strategyBinding: buildBinding(strategy, binding, document, knowledgeCutoff),
    });
  };

  const changeCheck = (group: "entryChecks" | "riskChecks", ruleId: string, checked: boolean) => {
    if (!binding) return;
    onChangeDocument({
      ...document,
      strategyBinding: {
        ...binding,
        checksCutoff: {
          cursor: knowledgeCutoff.cursor || document.working.cursor,
          executionCursor: knowledgeCutoff.executionCursor || document.working.executionCursor,
          hasSeenFuture: binding.checksCutoff.hasSeenFuture || document.working.hasSeenFuture === true,
        },
        [group]: { ...binding[group], [ruleId]: checked ? "checked" : "unchecked" },
      },
    });
  };

  return <section className="recall-strategy-binding" data-element-id="RECALL-PLAN-STRATEGY-SELECT" aria-label="策略规则（买入前）">
    <div className="recall-strategy-binding__heading">
      <div><h3>策略规则（买入前）</h3><p>绑定规则版本并记录入场、风控前置依据；此处不运行策略。</p></div>
      {binding && <span className="recall-strategy-binding__version">v{binding.strategyVersion}</span>}
    </div>
    <label className="recall-strategy-binding__select">
      <span>关联策略</span>
      <select disabled={readOnly} aria-label="关联策略" value={selectValue} onChange={event => chooseStrategy(event.target.value)}>
        <option value="">不关联策略</option>
        {options.map(strategy => <option key={strategyOptionKey(strategy)} value={strategyOptionKey(strategy)}>
          {strategy.name} · v{strategy.version}{strategy.archived && strategy.versionId === binding?.strategyVersionId ? "（已绑定快照）" : ""}
        </option>)}
      </select>
    </label>
    {loadError && <p className="recall-strategy-binding__status" role="alert">{loadError}</p>}
    {binding && <div className="recall-strategy-binding__checks">
      <p className="recall-strategy-binding__snapshot">已固定 {binding.name} v{binding.strategyVersion} · 检查截止 {localCutoff(binding.checksCutoff.cursor)}</p>
      <CheckGroup readOnly={readOnly} label="入场前检查" rules={binding.rules.entry} checks={binding.entryChecks} onChange={(id, checked) => changeCheck("entryChecks", id, checked)} />
      <CheckGroup readOnly={readOnly} label="风险前置检查" rules={binding.rules.risk} checks={binding.riskChecks} onChange={(id, checked) => changeCheck("riskChecks", id, checked)} />
    </div>}
  </section>;
}
