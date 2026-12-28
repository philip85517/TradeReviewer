import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { StrategyDefinition } from "../../lib/contracts/strategy";
import { DefinitionEditor } from "./definition-editor";

const originals = (["showModal", "close"] as const).map(key =>
  [key, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, key)] as const,
);

afterEach(() => {
  cleanup();
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, key, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key);
  }
});

it("edits a checklist without turning it into a demo or re-enabling its rules", () => {
  Object.assign(HTMLDialogElement.prototype, { showModal: vi.fn(), close: vi.fn() });
  const save = vi.fn();
  const kept = { id: "a", label: "信号", enabled: false, parameters: { threshold: 1 } };
  const definition: StrategyDefinition = {
    id: "check", versionId: "v1", version: 1, name: "观察", kind: "custom",
    description: "仅复盘", market: "HK", currency: "HKD", archived: false, createdAt: "", updatedAt: "",
    input: { kind: "market-database", provider: "local", version: "1", currency: "HKD",
      calendar: "HK", universe: ["HK:1"], explicitFixture: false },
    rules: { entry: [{ id: "previous", label: "移除", enabled: true }, kept], risk: [], exit: [] },
  };
  const { container } = render(
    <DefinitionEditor definition={definition} busy={false} error="" save={save} cancel={vi.fn()} />,
  );
  fireEvent.change(screen.getByLabelText("策略名称"), { target: { value: "观察新版" } });
  fireEvent.change(screen.getByLabelText("入场"), { target: { value: "信号" } });
  fireEvent.submit(container.querySelector("form")!);
  expect(save).toHaveBeenCalledWith({
    name: "观察新版", kind: "custom", market: "HK", currency: "HKD",
    description: definition.description, input: definition.input, rules: { ...definition.rules, entry: [kept] },
  });
});
