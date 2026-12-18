import "react-dom/client";

if (
  location.pathname === "/trades" &&
  document.visibilityState === "visible" &&
  document.querySelector("main.trade-review-app .review-workspace-loading[aria-busy=true]")
) {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
