/**
 * Amounts written out in words, as on an invoice: "Rupees Three Lacs Twenty
 * Five Thousand Eight Hundred Seventy Eight Only". The words are typed, so
 * they go stale when the figures change: a copied bill keeps last month's
 * words under this month's total. Reading them back into a number lets a
 * check compare them with the figures, and writing a number in the same
 * style gives the fix.
 */
const SMALL: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fourty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const SCALES: Record<string, number> = {
  thousand: 1e3,
  lakh: 1e5,
  lakhs: 1e5,
  lac: 1e5,
  lacs: 1e5,
  million: 1e6,
  crore: 1e7,
  crores: 1e7,
  billion: 1e9,
};
/** Words around an amount that say nothing about its size. */
const AROUND = new Set([
  "rupees",
  "rupee",
  "rs",
  "inr",
  "only",
  "and",
  "dollars",
  "dollar",
  "usd",
  "euros",
  "euro",
  "pounds",
  "total",
  "amount",
  "invoice",
  "in",
  "words",
  "word",
  "the",
  "sum",
  "of",
]);
const FRACTION = new Set(["paise", "paisa", "cents", "cent", "pence"]);

const numberWord = (w: string) =>
  w in SMALL || w in TENS || w in SCALES || w === "hundred";

/** A run of number words as a whole number, or null when it is not one. */
function whole(words: string[]) {
  let total = 0,
    current = 0;
  for (const w of words) {
    if (w in SMALL) current += SMALL[w];
    else if (w in TENS) current += TENS[w];
    else if (w === "hundred") current = (current || 1) * 100;
    else if (w in SCALES) {
      total += (current || 1) * SCALES[w];
      current = 0;
    }
  }
  return total + current;
}

/**
 * The amount some words state, or null when they are not an amount in
 * words: every word must be a number word or one of the few around them
 * ("Rupees", "Only"), with a hundred, thousand, lakh or larger among them,
 * so labels like "Three Months" are never read as amounts.
 */
export function wordsValue(text: string): number | null {
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s-]/g, " ")
    .split(/[\s-]+/)
    .filter(Boolean);
  if (!words.some((w) => w in SCALES || w === "hundred")) return null;
  if (words.filter(numberWord).length < 2) return null;
  if (!words.every((w) => numberWord(w) || AROUND.has(w) || FRACTION.has(w)))
    return null;
  // "... and Fifty Paise": the number words just before the fraction word.
  const at = words.findIndex((w) => FRACTION.has(w));
  let fraction = 0,
    main = words;
  if (at >= 0) {
    // Paise are under a hundred: one or two words, as in "Fifty Five".
    let from = at;
    while (from > 0 && at - from < 2 && numberWord(words[from - 1])) from--;
    fraction = whole(words.slice(from, at)) / 100;
    main = words.slice(0, from);
  }
  return whole(main.filter(numberWord)) + fraction;
}

const title = (w: string) => w[0].toUpperCase() + w.slice(1);
const SMALL_NAMES = Object.keys(SMALL);
const TEN_NAMES = [
  "",
  "",
  "twenty",
  "thirty",
  "forty",
  "fifty",
  "sixty",
  "seventy",
  "eighty",
  "ninety",
];

function below100(n: number) {
  if (n < 20) return n ? [SMALL_NAMES[n]] : [];
  return [
    TEN_NAMES[Math.floor(n / 10)],
    ...(n % 10 ? [SMALL_NAMES[n % 10]] : []),
  ];
}
function below1000(n: number) {
  return [
    ...(n >= 100 ? [SMALL_NAMES[Math.floor(n / 100)], "hundred"] : []),
    ...below100(n % 100),
  ];
}

/**
 * A whole amount in words, in the style of the words it replaces: the same
 * lead-in and ending ("Rupees ... Only"), Indian grouping (lakh, crore) when
 * the original is Indian, and the original's own spelling of lakh.
 */
export function inWords(amount: number, like: string) {
  const n = Math.round(Math.abs(amount));
  const lower = like.toLowerCase();
  const lakhWord =
    lower.match(/\b(lakhs|lakh|lacs|lac)\b/)?.[1] ??
    (/\b(rupees?|rs|inr|crores?|paise)\b/.test(lower) ? "lakh" : null);
  const parts: string[] = [];
  if (lakhWord) {
    const crore = Math.floor(n / 1e7),
      lakh = Math.floor((n % 1e7) / 1e5),
      thousand = Math.floor((n % 1e5) / 1e3);
    if (crore) parts.push(...below1000(crore), "crore");
    if (lakh) parts.push(...below100(lakh), lakhWord);
    if (thousand) parts.push(...below100(thousand), "thousand");
    parts.push(...below1000(n % 1000));
  } else {
    const groups: [number, string][] = [
      [1e9, "billion"],
      [1e6, "million"],
      [1e3, "thousand"],
    ];
    let rest = n;
    for (const [size, name] of groups)
      if (rest >= size) {
        parts.push(...below1000(Math.floor(rest / size)), name);
        rest %= size;
      }
    parts.push(...below1000(rest));
  }
  const spoken = (parts.length ? parts : ["zero"]).map(title).join(" ");
  // Keep the original's lead-in and ending around the new amount; any
  // paise or cents part of the original goes, since the fix is whole.
  const tokens = like.split(/(\s+)/);
  const word = (t: string) => t.toLowerCase().replace(/[^a-z]/g, "");
  // "Forty-Five" is one token and one number.
  const isNumber = (t: string) => {
    const parts = t
      .toLowerCase()
      .replace(/[^a-z-]/g, "")
      .split("-")
      .filter(Boolean);
    return parts.length > 0 && parts.every(numberWord);
  };
  const fractionAt = tokens.findIndex((t) => FRACTION.has(word(t)));
  let end = fractionAt >= 0 ? fractionAt : tokens.length;
  if (fractionAt >= 0) {
    // Step back over the paise ("Fifty Five") and the "and" before them.
    for (let taken = 0; end > 0; end--) {
      if (!tokens[end - 1].trim()) continue;
      if (!isNumber(tokens[end - 1]) || taken === 2) break;
      taken++;
    }
    while (end > 0 && !tokens[end - 1].trim()) end--;
    if (end > 0 && word(tokens[end - 1]) === "and") end--;
  }
  const first = tokens.findIndex(isNumber);
  let last = -1;
  for (let i = end - 1; i >= 0; i--)
    if (isNumber(tokens[i])) {
      last = i;
      break;
    }
  if (first < 0 || last < first) return spoken;
  const head = tokens.slice(0, first).join("");
  const tail = tokens
    .slice(fractionAt >= 0 ? fractionAt + 1 : last + 1)
    .join("");
  return `${head}${spoken}${tail}`;
}
