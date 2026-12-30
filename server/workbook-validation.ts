/**
 * What a cell is allowed to hold: a list to pick from, a number or date
 * between two ends, a length, or simply not empty. Excel calls it data
 * validation and half the sheets people send have it, usually a dropdown
 * of statuses or categories.
 *
 * The engine has none of its own, so each rule is kept in the workbook the
 * way merges and the typeface are: a sheet-scoped defined name whose
 * formula is the range it covers, with the rule itself written into the
 * name in hexadecimal (`_TendValid1_6c6973743a...` = `list:Paid|Unpaid`).
 * It travels with the saved file and follows sheet renames. A defined
 * name holds at most 255 characters, so a long list of options lives in
 * cells instead and the rule points at them, as Excel's own does.
 *
 * No imports: the grid enforces the same rules with the same helpers.
 */

export const VALID_PREFIX = "_TendValid";
export const isValidationName = (name: string) => name.startsWith(VALID_PREFIX);
/** The rule text a name can carry, beyond which options live in cells. */
export const MAX_RULE_TEXT = 110;

export type Rule =
  /** One of these, which the grid offers as a dropdown. */
  | { kind: "list"; options: string[] }
  /** One of whatever these cells hold, for lists too long to write out. */
  | { kind: "from"; range: string }
  | { kind: "whole" | "decimal"; min: number | null; max: number | null }
  | { kind: "date"; min: string; max: string }
  | { kind: "length"; min: number | null; max: number | null }
  | { kind: "notblank" };

export type Validation = {
  top: number;
  left: number;
  bottom: number;
  right: number;
  rule: Rule;
};

type Names = {
  getDefinedNameList(): {
    name: string;
    scope?: number | null;
    formula: string;
  }[];
  newDefinedName(
    name: string,
    scope: number | null | undefined,
    formula: string,
  ): void;
  deleteDefinedName(name: string, scope?: number | null): void;
  getWorksheetsProperties(): { name: string }[];
};

const letters = (column: number) => {
  let out = "";
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26))
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
};
const columnNumber = (col: string) =>
  [...col.toUpperCase()].reduce(
    (sum, ch) => sum * 26 + ch.charCodeAt(0) - 64,
    0,
  );

const hex = (text: string) =>
  [...new TextEncoder().encode(text)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const unhex = (text: string) => {
  if (!/^(?:[0-9a-f]{2})+$/.test(text)) return "";
  return new TextDecoder().decode(
    new Uint8Array(text.match(/../g)!.map((h) => parseInt(h, 16))),
  );
};

/** An option with the separators it would otherwise break. */
const escaped = (option: string) => option.replace(/[\\|]/g, "\\$&");
const options = (text: string) => {
  const out: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && i + 1 < text.length) current += text[++i];
    else if (text[i] === "|") {
      out.push(current);
      current = "";
    } else current += text[i];
  }
  out.push(current);
  return out.filter((option) => option !== "");
};

const ends = (min: unknown, max: unknown) => `${min ?? ""}..${max ?? ""}`;
const between = (text: string) => {
  const [min = "", max = ""] = text.split("..");
  return { min: min.trim(), max: max.trim() };
};
const asNumber = (text: string) => {
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

/** The rule as it is written into the defined name. */
export function ruleTextOf(rule: Rule): string {
  switch (rule.kind) {
    case "list":
      return `list:${rule.options.map(escaped).join("|")}`;
    case "from":
      return `from:${rule.range}`;
    case "whole":
    case "decimal":
    case "length":
      return `${rule.kind}:${ends(rule.min, rule.max)}`;
    case "date":
      return `date:${ends(rule.min, rule.max)}`;
    default:
      return "notblank";
  }
}

/** The rule a defined name carries, or null when it is not one of ours. */
export function ruleFrom(text: string): Rule | null {
  const at = text.indexOf(":");
  const kind = at < 0 ? text : text.slice(0, at);
  const rest = at < 0 ? "" : text.slice(at + 1);
  if (kind === "notblank") return { kind: "notblank" };
  if (kind === "list") {
    const list = options(rest);
    return list.length ? { kind: "list", options: list } : null;
  }
  if (kind === "from")
    return rest.trim() ? { kind: "from", range: rest } : null;
  if (kind === "whole" || kind === "decimal" || kind === "length") {
    const { min, max } = between(rest);
    const rule = {
      kind,
      min: asNumber(min),
      max: asNumber(max),
    } as Rule;
    return (rule as { min: number | null }).min === null &&
      (rule as { max: number | null }).max === null
      ? null
      : rule;
  }
  if (kind === "date") {
    const { min, max } = between(rest);
    return min || max ? { kind: "date", min, max } : null;
  }
  return null;
}

const rangeOf = (formula: string) => {
  const match = /\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/.exec(
    formula.trim(),
  );
  if (!match) return null;
  const [a, b] = [columnNumber(match[1]), columnNumber(match[3] ?? match[1])];
  const [r1, r2] = [Number(match[2]), Number(match[4] ?? match[2])];
  return {
    top: Math.min(r1, r2),
    left: Math.min(a, b),
    bottom: Math.max(r1, r2),
    right: Math.max(a, b),
  };
};

/** Every rule on a sheet, in the order they were set. */
export function readValidations(model: Names, sheet: number): Validation[] {
  return model
    .getDefinedNameList()
    .filter((n) => n.scope === sheet && isValidationName(n.name))
    .map((n) => {
      const at = n.name.indexOf("_", VALID_PREFIX.length);
      const rule = at < 0 ? null : ruleFrom(unhex(n.name.slice(at + 1)));
      const range = rangeOf(n.formula);
      return rule && range ? { ...range, rule } : null;
    })
    .filter((v): v is Validation => !!v);
}

export function writeValidations(
  model: Names,
  sheet: number,
  list: Validation[],
) {
  for (const n of model.getDefinedNameList())
    if (n.scope === sheet && isValidationName(n.name))
      model.deleteDefinedName(n.name, sheet);
  const name = model.getWorksheetsProperties()[sheet]?.name ?? "Sheet1";
  const quoted = `'${name.replace(/'/g, "''")}'`;
  list.forEach((v, i) => {
    const text = ruleTextOf(v.rule);
    if (text.length > MAX_RULE_TEXT)
      throw new Error(
        "That list is too long to keep with the cells. Put the options in cells and point the rule at them.",
      );
    model.newDefinedName(
      `${VALID_PREFIX}${i + 1}_${hex(text)}`,
      sheet,
      `${quoted}!$${letters(v.left)}$${v.top}:$${letters(v.right)}$${v.bottom}`,
    );
  });
}

/** The rule covering a cell, if any. The last one set wins, as in Excel. */
export function ruleAt(list: Validation[], row: number, column: number) {
  let found: Validation | null = null;
  for (const v of list)
    if (
      row >= v.top &&
      row <= v.bottom &&
      column >= v.left &&
      column <= v.right
    )
      found = v;
  return found;
}

/** A rule in the owner's words, for the card, the message and the menu. */
export function saysWhat(rule: Rule, choices?: string[]): string {
  const list = (values: string[]) =>
    values.length > 6
      ? `${values.slice(0, 6).join(", ")} and ${values.length - 6} more`
      : values.length > 1
        ? `${values.slice(0, -1).join(", ")} or ${values[values.length - 1]}`
        : (values[0] ?? "nothing yet");
  switch (rule.kind) {
    case "list":
      return `one of ${list(rule.options)}`;
    case "from":
      return choices?.length
        ? `one of ${list(choices)}`
        : `one of what ${rule.range} holds`;
    case "whole":
    case "decimal": {
      const what = rule.kind === "whole" ? "a whole number" : "a number";
      return rule.min !== null && rule.max !== null
        ? `${what} from ${rule.min} to ${rule.max}`
        : rule.min !== null
          ? `${what} of ${rule.min} or more`
          : `${what} of ${rule.max} or less`;
    }
    case "date":
      return rule.min && rule.max
        ? `a date from ${rule.min} to ${rule.max}`
        : rule.min
          ? `a date on or after ${rule.min}`
          : `a date on or before ${rule.max}`;
    case "length":
      return rule.min !== null && rule.max !== null
        ? `${rule.min} to ${rule.max} characters`
        : rule.min !== null
          ? `${rule.min} characters or more`
          : `${rule.max} characters or fewer`;
    default:
      return "something rather than nothing";
  }
}

const dateValue = (text: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text.trim());
  if (match) return Date.UTC(+match[1], +match[2] - 1, +match[3]);
  const parsed = Date.parse(text.trim());
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * What is wrong with a value under a rule, in a sentence, or null when
 * there is nothing wrong. An empty cell is allowed by every rule but
 * "not blank": clearing a cell is how people correct one.
 */
export function whyNot(
  rule: Rule,
  value: string,
  /** What the cells a "from" rule points at hold. */
  choices?: string[],
): string | null {
  const text = value.trim();
  if (rule.kind === "notblank")
    return text ? null : "This cell has to hold something.";
  if (!text) return null;
  const same = (option: string) =>
    option.trim().toLowerCase() === text.toLowerCase();
  switch (rule.kind) {
    case "list":
      return rule.options.some(same)
        ? null
        : `${text} is not one of ${saysWhat(rule).replace(/^one of /, "")}.`;
    case "from":
      if (!choices) return null;
      return choices.some(same)
        ? null
        : `${text} is not one of what ${rule.range} holds.`;
    case "whole":
    case "decimal": {
      const number = Number(text.replace(/[,\s]/g, ""));
      if (!Number.isFinite(number)) return `${text} is not a number.`;
      if (rule.kind === "whole" && !Number.isInteger(number))
        return `${text} is not a whole number.`;
      if (rule.min !== null && number < rule.min)
        return `${text} is under ${rule.min}.`;
      if (rule.max !== null && number > rule.max)
        return `${text} is over ${rule.max}.`;
      return null;
    }
    case "date": {
      const at = dateValue(text);
      if (at === null) return `${text} is not a date.`;
      const from = rule.min ? dateValue(rule.min) : null;
      const to = rule.max ? dateValue(rule.max) : null;
      if (from !== null && at < from) return `${text} is before ${rule.min}.`;
      if (to !== null && at > to) return `${text} is after ${rule.max}.`;
      return null;
    }
    default:
      if (rule.min !== null && text.length < rule.min)
        return `${text} is shorter than ${rule.min} characters.`;
      if (rule.max !== null && text.length > rule.max)
        return `${text} is longer than ${rule.max} characters.`;
      return null;
  }
}
