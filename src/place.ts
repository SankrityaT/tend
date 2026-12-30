/**
 * Which workspace this tab is in: somebody's own, or one they were let into.
 *
 * It belongs to the tab, never to a cookie, so two tabs on two workspaces
 * each say which one they mean and neither can write into the other's. It is
 * settled before anything is opened and does not change under a page that is
 * open: going somewhere else is a new page.
 */
const HERE = "tend:place",
  OWN = "own";

/** Taken from the tab, and in a new tab from the one used last. */
function kept(): string | null {
  try {
    const said = sessionStorage.getItem(HERE) ?? localStorage.getItem(HERE);
    return said && said !== OWN ? said : null;
  } catch {
    return null;
  }
}
let here: string | null | undefined;

/** Null in one's own. */
export function place(): string | null {
  if (here === undefined) here = typeof window === "undefined" ? null : kept();
  return here;
}
function keep(id: string | null) {
  here = id;
  try {
    sessionStorage.setItem(HERE, id ?? OWN);
    localStorage.setItem(HERE, id ?? OWN);
  } catch {
    /* Then it is one's own again after a reload. */
  }
}
/** Back to one's own if the place is not one this person can be in. */
export function settle(places: { id: string | null }[]) {
  const at = place();
  if (at && !places.some((one) => one.id === at)) keep(null);
}
export function goTo(id: string | null) {
  keep(id);
  location.assign("/");
}

/** Said with every request. */
export const placeHeaders = (): Record<string, string> => {
  const at = place();
  return at ? { "X-Tend-Workspace": at } : {};
};
/** The same for an address, because a plain link can't say anything else. */
export function placed(path: string): string {
  const at = place();
  return at
    ? `${path}${path.includes("?") ? "&" : "?"}workspace=${encodeURIComponent(at)}`
    : path;
}

/** They were taken out of it while it was open. */
export const PUT_OUT = "tend:put-out";
export function putOut() {
  if (place()) window.dispatchEvent(new Event(PUT_OUT));
}
