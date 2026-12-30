/** Long enough for any check to finish, and then it is somebody else's turn. */
const PATIENCE = 60_000;

/**
 * Focus goes back to what opened a dialog when the dialog closes.
 *
 * While something is being worked on that may be a button nobody can press,
 * and what can't be pressed can't be focused: the keyboard would be left at
 * the top of the page. So then it waits for the button, unless somebody has
 * gone somewhere else in the meantime.
 */
export function giveBackFocus(to: HTMLElement | null) {
  if (!to?.isConnected) return;
  to.focus();
  if (!to.matches(":disabled")) return;
  const freed = new MutationObserver(() => {
    if (to.matches(":disabled")) return;
    stop();
    if (to.isConnected && document.activeElement === document.body) to.focus();
  });
  const timer = setTimeout(() => stop(), PATIENCE);
  const stop = () => {
    clearTimeout(timer);
    freed.disconnect();
  };
  freed.observe(to, { attributes: true, attributeFilter: ["disabled"] });
}
