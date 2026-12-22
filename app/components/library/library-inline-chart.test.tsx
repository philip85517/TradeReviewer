import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const loader = vi.hoisted(() => ({ attempts: 0 }));

vi.mock("./library-inline-chart-loader", () => ({
  createReplayChartLoad: () => {
    if (loader.attempts++ === 0) return Promise.reject(new Error("simulated chart chunk failure"));
    return Promise.resolve({ ReplayChart: () => <div data-testid="inline-chart-loaded" /> });
  },
}));

import { LibraryInlineChart, type LibraryInlineChartProps } from "./library-inline-chart";

afterEach(() => cleanup());

describe("LibraryInlineChart", () => {
  it("keeps a rejected chunk retryable", async () => {
    render(<LibraryInlineChart {...({} as LibraryInlineChartProps)} />);

    await waitFor(() => expect(screen.getByText("图表加载失败")).toBeInTheDocument());
    await userEvent.setup().click(screen.getByRole("button", { name: "重试" }));

    await waitFor(() => expect(screen.getByTestId("inline-chart-loaded")).toBeInTheDocument());
  });
});
