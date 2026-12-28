export function readObservation() {
  try {
    return sessionStorage.getItem("strategy:observation");
  } catch {
    return null;
  }
}
export function rememberObservation(id: string) {
  try {
    if (id) sessionStorage.setItem("strategy:observation", id);
    else sessionStorage.removeItem("strategy:observation");
  } catch {
    /* The server retains the committed view even with storage disabled. */
  }
}
export function chartPreference(key: string) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return {
      symbol: typeof saved?.symbol === "string" ? (saved.symbol as string) : "",
      weekly: saved?.weekly === true,
    };
  } catch {
    return { symbol: "", weekly: false };
  }
}
