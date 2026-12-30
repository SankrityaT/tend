/**
 * What Tend knows about a business, and when it is worth asking.
 *
 * Four steps, each a plain function: notice things, put them together into
 * facts, see what is still missing, and decide whether to bother anybody.
 * There is no database, no spreadsheet and no screen in this file. What it
 * knows about payments is in payments.ts, where any other subject would go
 * beside it: a Topic notices and names its gaps, and gets the rest from here.
 */

/** Somebody said so, or a file shows it. */
export type Witness = "you" | "file";

export type Noticed = {
  topic: string;
  subject: string;
  value: string;
  by: Witness;
  /** Where. The same place noticed twice is one thing noticed once. */
  from: string;
  at: string;
};

export type Fact = {
  topic: string;
  subject: string;
  /** Every value anybody has given it, and where each was seen. */
  values: { value: string; you: string | null; files: string[] }[];
};

/** Something it would help to know. */
export type Gap = {
  topic: string;
  subject: string;
  /** How much hangs on it, in whatever the topic counts in. */
  weight: number;
};

/** What has been asked before and how it went. */
export type Asked = Record<string, { skips: number; at: string }>;
export type Knowledge = {
  facts: Fact[];
  asked: Asked;
  /** Files already read, so each is only read once. */
  read: string[];
  /** What it was told to forget. Files say it still, and are not listened to
   *  about it: only you can teach it that again. */
  unheard: string[];
};
export const nothingYet = (): Knowledge => ({
  facts: [],
  asked: {},
  read: [],
  unheard: [],
});

/** One subject the engine can learn about. S is whatever it reads. */
export type Topic<S> = {
  name: string;
  notice(source: S): Noticed[];
  gaps(source: S): Gap[];
};

const MOST_FILES = 12;
export const keyOf = (one: { topic: string; subject: string }) =>
  `${one.topic}:${one.subject}`;
const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/** Puts what was noticed together with what was known. Neither is changed. */
export function learn(known: Fact[], noticed: Noticed[]): Fact[] {
  const facts = new Map(
    known.map((fact) => [keyOf(fact), structuredClone(fact)]),
  );
  for (const one of noticed) {
    if (!one.subject || !one.value.trim()) continue;
    let fact = facts.get(keyOf(one));
    if (!fact) {
      fact = { topic: one.topic, subject: one.subject, values: [] };
      facts.set(keyOf(one), fact);
    }
    let value = fact.values.find((v) => same(v.value, one.value));
    if (!value) {
      value = { value: one.value.trim(), you: null, files: [] };
      fact.values.push(value);
    }
    if (one.by === "you") {
      // Changing your mind is not a contradiction: the last word counts.
      if (!value.you || value.you < one.at) value.you = one.at;
    } else if (!value.files.includes(one.from))
      value.files = [...value.files, one.from].slice(-MOST_FILES);
  }
  return [...facts.values()];
}

/** Takes in what was noticed, except from files about what was forgotten. */
export function take(knowledge: Knowledge, noticed: Noticed[]): Knowledge {
  const told = new Set(noticed.filter((one) => one.by === "you").map(keyOf));
  const unheard = knowledge.unheard.filter((key) => !told.has(key));
  return {
    ...knowledge,
    unheard,
    facts: learn(
      knowledge.facts,
      noticed.filter((one) => !unheard.includes(keyOf(one))),
    ),
  };
}

export type Belief = {
  value: string;
  /** sure: no need to ask. likely: worth a guess. */
  how: "sure" | "likely";
  why: string;
};

/** What a fact comes to. Your word beats any number of files, and files that
 *  disagree come to nothing. */
export function believe(fact: Fact | undefined): Belief | null {
  if (!fact) return null;
  const told = fact.values
    .filter((one) => one.you)
    .sort((a, b) => b.you!.localeCompare(a.you!))[0];
  if (told) return { value: told.value, how: "sure", why: "you told me" };
  const seen = fact.values.reduce((sum, one) => sum + one.files.length, 0);
  const best = [...fact.values].sort(
    (a, b) => b.files.length - a.files.length,
  )[0];
  if (!best || best.files.length * 3 < seen * 2) return null;
  const n = best.files.length;
  return {
    value: best.value,
    how: n >= 3 && n === seen ? "sure" : "likely",
    why: n === 1 ? "it was that once before" : `it was that ${n} times before`,
  };
}

/** The most questions anybody is nudged about in a day. */
export const A_DAY = 5;
/** Skipped once, it waits this long. Skipped twice, it is not asked again. */
const REST = 3 * 86_400_000;

export type Question = Gap & { guess: Belief | null };
export type Asking = {
  /** Known already: nothing to ask, only to use. */
  known: (Gap & { belief: Belief })[];
  /** Worth asking, the most useful first. */
  questions: Question[];
  /** How many of those it may bring up by itself today. */
  nudge: number;
};

export function decide(gaps: Gap[], knowledge: Knowledge, now: Date): Asking {
  const facts = new Map(knowledge.facts.map((fact) => [keyOf(fact), fact]));
  const known: Asking["known"] = [],
    questions: Question[] = [];
  for (const gap of gaps) {
    const belief = believe(facts.get(keyOf(gap)));
    if (belief?.how === "sure") {
      known.push({ ...gap, belief });
      continue;
    }
    const before = knowledge.asked[keyOf(gap)];
    if (before && before.skips > 1) continue;
    if (before?.skips && now.getTime() - Date.parse(before.at) < REST) continue;
    questions.push({ ...gap, guess: belief });
  }
  questions.sort((a, b) => b.weight - a.weight);
  const today = now.toISOString().slice(0, 10);
  const spent = Object.values(knowledge.asked).filter((one) =>
    one.at.startsWith(today),
  ).length;
  return {
    known,
    questions,
    nudge: Math.min(questions.length, Math.max(0, A_DAY - spent)),
  };
}

/** What happened to a question, answered or not. */
export function asked(
  knowledge: Knowledge,
  gap: { topic: string; subject: string },
  how: "answered" | "skipped",
  now: Date,
): Knowledge {
  const before = knowledge.asked[keyOf(gap)];
  return {
    ...knowledge,
    asked: {
      ...knowledge.asked,
      [keyOf(gap)]: {
        skips: how === "skipped" ? (before?.skips ?? 0) + 1 : 0,
        at: now.toISOString(),
      },
    },
  };
}

/** Everything it goes by, for somebody to look over. What it is unsure of is
 *  left out: that is a question, not something it knows. */
export const knows = (knowledge: Knowledge) =>
  knowledge.facts.flatMap((fact) => {
    const belief = believe(fact);
    return belief?.how === "sure"
      ? [{ topic: fact.topic, subject: fact.subject, ...belief }]
      : [];
  });

/** Everything known about one thing, gone, so that it can be asked afresh. */
export function forget(
  knowledge: Knowledge,
  gap: { topic: string; subject: string },
): Knowledge {
  const { [keyOf(gap)]: _gone, ...rest } = knowledge.asked;
  return {
    ...knowledge,
    facts: knowledge.facts.filter((fact) => keyOf(fact) !== keyOf(gap)),
    asked: rest,
    unheard: [...new Set([...knowledge.unheard, keyOf(gap)])],
  };
}
