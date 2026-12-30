/**
 * Light, dark, or whatever the computer says.
 *
 * It is kept in this browser and not in the account: a laptop on a bright
 * counter and a desktop in the back office are the same person wanting two
 * different things.
 */
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
const KEY = "tend:theme";

const known = (value: string | null): Theme =>
  THEMES.includes(value as Theme) ? (value as Theme) : "light";

export function savedTheme(): Theme {
  try {
    return known(localStorage.getItem(KEY));
  } catch {
    return "light";
  }
}

export function useTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* It still holds until the page is left. */
  }
}

/** Runs in the head, before the first thing is drawn. Text, so that it needs
 *  nothing loaded; the list is written out for the same reason. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(KEY)});if(t==="dark"||t==="system")document.documentElement.dataset.theme=t}catch(e){}`;
