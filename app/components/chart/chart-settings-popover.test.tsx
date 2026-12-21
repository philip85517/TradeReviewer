import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChartSettings } from "../../lib/storage/chart-settings";
import { ChartSettingsPopover } from "./chart-settings-popover";

afterEach(cleanup);

const settings: ChartSettings = {
  version: 1,
  showGrid: true,
  showVolume: true,
  showExecutions: true,
  showAverageCost: true,
  colorScheme: "teal-red",
};

describe("ChartSettingsPopover", () => {
  it("emits a complete settings value when volume is toggled", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(
      <ChartSettingsPopover
        open
        settings={settings}
        onClose={vi.fn()}
        onSettingsChange={onSettingsChange}
      />,
    );

    await user.click(screen.getByRole("checkbox", { name: "显示成交量" }));

    expect(onSettingsChange).toHaveBeenCalledWith(
      expect.objectContaining({ showVolume: false }),
    );
    expect(onSettingsChange).toHaveBeenCalledWith({ ...settings, showVolume: false });
  });

  it("keeps document listeners stable while toggling settings and removes them on close", () => {
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    try {
      const props = { settings, onSettingsChange: vi.fn(), onClose: vi.fn() };
      const { rerender } = render(<ChartSettingsPopover {...props} open />);
      const listeners = add.mock.calls.filter(([type]) => type === "pointerdown" || type === "keydown");
      expect(listeners).toHaveLength(2);
      add.mockClear();
      rerender(<ChartSettingsPopover {...props} open settings={{ ...settings, colorScheme: "red-green" }} />);
      rerender(<ChartSettingsPopover {...props} open={false} />);
      for (const [type, callback] of listeners) {
        expect(add.mock.calls.some(([event]) => event === type)).toBe(false);
        expect(remove).toHaveBeenCalledWith(type, callback);
      }
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it("emits the selected red-green color scheme", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(
      <ChartSettingsPopover
        open
        settings={settings}
        onClose={vi.fn()}
        onSettingsChange={onSettingsChange}
      />,
    );

    await user.click(screen.getByRole("radio", { name: "红涨绿跌（A股习惯）" }));

    expect(onSettingsChange).toHaveBeenCalledWith({ ...settings, colorScheme: "red-green" });
  });
});
