/** Fail if a demo journey unexpectedly opens the legacy dashboard. */
export function UnexpectedDashboard(): never {
  throw new Error("Demo review must not mount the dashboard");
}
