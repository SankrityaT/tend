import type { Wire } from "../server/feeds.js";

/**
 * A company in QuickBooks that does not exist, answering as Intuit's schema
 * and the clients written against it say QuickBooks answers. It is not
 * QuickBooks: what it gets wrong, the tests that use it get wrong as well.
 */
export type Entry = Record<string, unknown> & {
  Id: string;
  MetaData: { CreateTime: string; LastUpdatedTime: string };
};
const DAY = 86_400_000;
export const daysAgo = (days: number) =>
  new Date(Date.now() - days * DAY).toISOString();

export class Books {
  kinds = new Map<string, Entry[]>();
  deleted: { kind: string; id: string; at: string }[] = [];
  asked: string[] = [];
  /** Something that happens after an answer: somebody else at work in it. */
  after: ((path: string) => void) | null = null;
  /** Some companies can't be asked for what is owed on bills. */
  noBillBalance = false;
  /** Told of in one change list. */
  most = 1000;
  constructor(
    readonly company = "9341455000001",
    readonly name = "Harbour Coffee",
    public home: string | null = "GBP",
  ) {}

  put(kind: string, id: string, days: number, more: Record<string, unknown>) {
    const list = this.kinds.get(kind) ?? [],
      was = list.find((one) => one.Id === id),
      time = daysAgo(days);
    const entry = {
      TxnDate: time.slice(0, 10),
      ...was,
      ...more,
      Id: id,
      MetaData: {
        CreateTime: was?.MetaData.CreateTime ?? time,
        LastUpdatedTime: time,
      },
    };
    this.kinds.set(kind, [...list.filter((one) => one !== was), entry]);
    return entry;
  }
  drop(kind: string, id: string) {
    this.kinds.set(
      kind,
      (this.kinds.get(kind) ?? []).filter((one) => one.Id !== id),
    );
    this.deleted.push({ kind, id, at: new Date().toISOString() });
  }

  answer(url: string): { status: number; body: unknown } {
    const at = new URL(url),
      wrong = (Detail: string, status = 400) => ({
        status,
        body: {
          Fault: { Error: [{ Message: "Error", Detail, code: "4000" }] },
        },
      });
    this.asked.push(at.pathname.split("/").at(-1) + at.search);
    if (at.origin !== "https://quickbooks.api.intuit.com")
      return wrong("Not QuickBooks", 404);
    const [, , , company, what] = at.pathname.split("/");
    if (company !== this.company) return wrong("Another company", 403);
    if (at.searchParams.get("minorversion") !== "75")
      return wrong("Which version?");
    if (what === "companyinfo")
      return {
        status: 200,
        body: {
          CompanyInfo: { Id: "1", CompanyName: this.name, Country: "GB" },
        },
      };
    if (what === "cdc") {
      const since = at.searchParams.get("changedSince")!;
      if (Date.parse(since) < Date.now() - 30 * DAY)
        return wrong("changedSince is more than 30 days ago");
      let left = this.most;
      const blocks = at.searchParams
        .get("entities")!
        .split(",")
        .map((kind) => {
          const all = [
            ...(this.kinds.get(kind) ?? []).filter(
              (one) => one.MetaData.LastUpdatedTime >= since,
            ),
            ...this.deleted
              .filter((one) => one.kind === kind && one.at >= since)
              .map((one) => ({
                domain: "QBO",
                status: "Deleted",
                Id: one.id,
                MetaData: { LastUpdatedTime: one.at },
              })),
          ].slice(0, left);
          left -= all.length;
          return all.length
            ? { [kind]: all, startPosition: 1, maxResults: all.length }
            : {};
        });
      return {
        status: 200,
        body: {
          CDCResponse: [{ QueryResponse: blocks }],
          time: new Date().toISOString(),
        },
      };
    }
    if (what !== "query") return wrong("Unsupported operation", 404);
    const words = at.searchParams.get("query")!;
    if (words === "select * from Preferences")
      return {
        status: 200,
        body: {
          QueryResponse: {
            Preferences: [
              {
                Id: "1",
                CurrencyPrefs: this.home
                  ? { HomeCurrency: { value: this.home } }
                  : {},
              },
            ],
          },
        },
      };
    const said =
      /^select \* from (\w+) where MetaData\.LastUpdatedTime >= '([\dT:Z-]+)'( and Balance > '0')? orderby MetaData\.LastUpdatedTime startposition (\d+) maxresults (\d+)$/.exec(
        words,
      );
    if (!said) return wrong(`QueryParserError: ${words}`);
    const [, kind, since, owed, start, most] = said;
    if (owed && kind === "Bill" && this.noBillBalance)
      return wrong("property 'Balance' is not queryable");
    const found = (this.kinds.get(kind) ?? [])
      .filter(
        (one) =>
          Date.parse(one.MetaData.LastUpdatedTime) >= Date.parse(since) &&
          (!owed || Number(one.Balance) > 0),
      )
      .sort((a, b) =>
        a.MetaData.LastUpdatedTime.localeCompare(b.MetaData.LastUpdatedTime),
      )
      .slice(Number(start) - 1, Number(start) - 1 + Number(most));
    return {
      status: 200,
      body: {
        QueryResponse: found.length
          ? {
              [kind]: found,
              startPosition: Number(start),
              maxResults: found.length,
            }
          : {},
      },
    };
  }

  wire: Wire = async (url, init) => {
    if ((init?.method ?? "GET") !== "GET" || init?.body)
      throw new Error("Only questions.");
    const { status, body } = this.answer(url);
    this.after?.(url);
    return {
      ok: status < 300,
      status,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    };
  };
}

const customer = (name: string) => ({ CustomerRef: { value: "7", name } });
const vendor = (name: string) => ({ VendorRef: { value: "9", name } });
/** A few weeks of a coffee roaster's books. */
export function harbour(books = new Books()) {
  books.put("Invoice", "101", 20, {
    ...customer("Whitmore Hotel"),
    DocNumber: "1001",
    TotalAmt: 480,
    Balance: 180,
    DueDate: daysAgo(-10).slice(0, 10),
    Line: [
      { Description: "Espresso blend, 12 kg" },
      { Description: "Delivery" },
      { DetailType: "SubTotalLineDetail" },
    ],
  });
  books.put("Invoice", "102", 6, {
    ...customer("The Old Mill"),
    DocNumber: "1002",
    TotalAmt: 96.5,
    Balance: 96.5,
    DueDate: daysAgo(-24).slice(0, 10),
    Line: [{ Description: "Filter coffee, 4 kg" }],
  });
  // Written long before, and still not paid.
  books.put("Invoice", "40", 400, {
    ...customer("Quay Street Deli"),
    DocNumber: "0940",
    TotalAmt: 75,
    Balance: 75,
    DueDate: daysAgo(370).slice(0, 10),
  });
  // And one from then that was.
  books.put("Invoice", "41", 390, {
    ...customer("Quay Street Deli"),
    DocNumber: "0941",
    TotalAmt: 60,
    Balance: 0,
  });
  books.put("Payment", "201", 12, {
    ...customer("Whitmore Hotel"),
    TotalAmt: 300,
    PaymentRefNum: "BACS 77",
    DepositToAccountRef: { value: "35", name: "Business current" },
  });
  books.put("Bill", "301", 9, {
    ...vendor("Santos Beans"),
    DocNumber: "SB-88",
    TotalAmt: 1200,
    Balance: 1200,
    DueDate: daysAgo(-21).slice(0, 10),
    Line: [
      {
        Description: "Green coffee",
        AccountBasedExpenseLineDetail: { AccountRef: { name: "Stock" } },
      },
    ],
  });
  books.put("Purchase", "401", 3, {
    EntityRef: { value: "12", name: "=Fuel & Go" },
    AccountRef: { value: "35", name: "Business card" },
    PaymentType: "CreditCard",
    TotalAmt: 42.75,
    Line: [
      {
        Description: "Diesel",
        AccountBasedExpenseLineDetail: { AccountRef: { name: "Van" } },
      },
    ],
  });
  books.put("Purchase", "402", 2, {
    EntityRef: { value: "13", name: "Cup Company" },
    PaymentType: "CreditCard",
    Credit: true,
    TotalAmt: 15,
  });
  books.put("SalesReceipt", "501", 4, {
    ...customer("Walk-in"),
    DocNumber: "S-9",
    TotalAmt: 0,
    PrivateNote: "Voided",
  });
  books.put("Deposit", "601", 11, {
    TotalAmt: 300,
    DepositToAccountRef: { value: "35", name: "Business current" },
  });
  return books;
}
