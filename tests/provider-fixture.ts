/**
 * What a provider says about itself.
 *
 * Every pull asks this before it asks about money: Square where its
 * tills are, Stripe where the account keeps its days. Both stamp
 * everything in UTC, and a sale belongs to the day the shop was open,
 * so without the answer a whole evening lands on tomorrow and the last
 * evening of a month lands in the next one.
 *
 * It lives here because four test files stand in for these providers,
 * and a fixture that only some of them know about is a fixture that
 * stops modelling the provider.
 */
export const aboutItself = (url: string): object | null =>
  url.includes("/locations")
    ? {
        locations: [
          {
            id: "L1",
            name: "Alder Court",
            currency: "GBP",
            status: "ACTIVE",
            timezone: "Europe/London",
          },
        ],
      }
    : /\/account$/.test(url)
      ? {
          // Stripe answers the same endpoint whether it is being asked
          // who this account is or where it keeps its days, so this
          // says both at once, as Stripe does.
          id: "acct_1",
          business_profile: { name: "Alder Court" },
          default_currency: "gbp",
          country: "GB",
          settings: { dashboard: { timezone: "Europe/London" } },
        }
      : null;
