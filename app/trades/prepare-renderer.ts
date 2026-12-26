import "react-dom/client";

if (
  location.pathname === "/trades" &&
  document.visibilityState === "visible" &&
  document.querySelector("main.trade-review-app .review-workspace-loading[aria-busy=true]")
) {
  if (location.search === "") {
    void import("../components/workspace/workspace-library-page").catch(() => undefined);
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
