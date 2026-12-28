// Browsers fire both visibilitychange and focus when a tab returns. Answering
// each would start every request twice and cancel the first copy midway.
const SAME_RETURN_MS = 250;

export function onTabReturn(
  refresh,
  { win = window, doc = document, now = () => performance.now() } = {},
) {
  let last = -Infinity;
  const returned = () => {
    if (now() - last < SAME_RETURN_MS) return;
    last = now();
    refresh();
  };
  const visible = () => {
    if (doc.visibilityState === "visible") returned();
  };
  win.addEventListener("focus", returned);
  doc.addEventListener("visibilitychange", visible);
  return () => {
    win.removeEventListener("focus", returned);
    doc.removeEventListener("visibilitychange", visible);
  };
}
