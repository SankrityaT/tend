import type { Metadata } from "next";
import { Literata } from "next/font/google";
import { BrandMark } from "../../ui/Brand";
import "../welcome/welcome.css";

/* What Tend keeps and who sees it. Each line is what the code does today, so
   a change to where anything goes is a change to this page too. */
const serif = Literata({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-literata",
});

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Tend keeps, who sees it, and how to take it back.",
};

const PARTS: Array<[title: string, lines: Array<[what: string, how: string]>]> =
  [
    [
      "What Tend keeps",
      [
        [
          "If you make an account",
          "Your name, your email address and your password, scrambled so that nobody can read it back. Each time you sign in, Tend also notes the internet address and the browser you used.",
        ],
        [
          "Your work",
          "The files you bring, your sheets and their older versions, what you and the agents said, and what Tend has learned about your business.",
        ],
        [
          "Accounts you connect",
          "Your payments, payouts, invoices and bills, copied into your sheet. The key that lets Tend look is kept locked, and Tend never sees the password to your bank, Square, Stripe or QuickBooks.",
        ],
      ],
    ],
    [
      "Who else sees it",
      [
        [
          "People you let in",
          "Whoever you share a workspace with sees what you chose to share, until you take them off.",
        ],
        [
          "OpenAI",
          "When an agent works for you, the parts of your sheet it needs go to an AI model made by OpenAI. OpenAI says it doesn’t train on them, and keeps them for up to 30 days to check for misuse.",
        ],
        [
          "Composio",
          "Signing in to Square, Stripe and QuickBooks goes through Composio, and so does what those accounts send back. Composio says it deletes its copy one year later.",
        ],
        [
          "Plaid",
          "Connects your bank and passes on its payments, under Plaid’s own rules.",
        ],
        [
          "Resend",
          "Sends the email when you forget your password, so it gets your email address and that email. Resend says it keeps emails for 30 days.",
        ],
        [
          "Your own AI, if you connect one",
          "If you use Tend inside Claude or another AI, the company behind it sees whatever that AI looks up. Their rules cover it from there.",
        ],
        [
          "Whoever runs this copy",
          "Tend and its database are on a computer somebody runs, and they can reach what’s on it. The people who make Tend never get any of it.",
        ],
        ["Nobody else", "There are no ads and no trackers here."],
      ],
    ],
    [
      "Taking it back",
      [
        [
          "Get a copy",
          "Settings gives you everything in one file: your sheets as Excel, the files you brought, and your conversations.",
        ],
        [
          "Disconnect an account",
          "Tend stops looking at it straight away. What it already brought in stays in your sheet until you delete it.",
        ],
        [
          "Delete it all",
          "Settings can empty your workspace or delete your account. Safety copies made before then can still have it until they’re replaced.",
        ],
      ],
    ],
    [
      "Cookies",
      [
        [
          "Only what’s needed",
          "Cookies keep you signed in. Your browser also remembers small choices, like the dark theme. Neither is used to follow you around.",
        ],
      ],
    ],
  ];

export default function Privacy() {
  const contact = process.env.TEND_CONTACT;
  return (
    <div className={`lp ${serif.variable}`}>
      <div className="lp-frame">
        <header className="lp-nav is-plain">
          <a className="lp-brand" href="/welcome" aria-label="Tend home">
            <BrandMark size={26} />
            <span>Tend</span>
          </a>
          <div className="lp-nav-end">
            <a className="lp-quiet" href="/sign-in">
              Sign in
            </a>
          </div>
        </header>
        <main>
          <div className="lp-privacy-head">
            <h1 className="lp-h2">What Tend keeps, and who sees it.</h1>
            <p className="lp-sec-sub">Last changed December 29, 2026.</p>
          </div>
          {PARTS.map(([title, lines]) => (
            <section key={title} className="lp-privacy">
              <h2>{title}</h2>
              <dl>
                {lines.map(([what, how]) => (
                  <div key={what}>
                    <dt>{what}</dt>
                    <dd>{how}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <section className="lp-privacy">
            <h2>Questions</h2>
            <dl>
              <div>
                <dt>Ask whoever runs this copy</dt>
                <dd>
                  {contact ? (
                    <>
                      Write to <a href={`mailto:${contact}`}>{contact}</a>.
                    </>
                  ) : (
                    "This copy of Tend is only on this computer. Whoever started it can tell you more."
                  )}
                </dd>
              </div>
            </dl>
          </section>
        </main>
        <footer className="lp-foot">
          <a className="lp-brand" href="/welcome" aria-label="Tend home">
            <BrandMark size={22} />
            <span>Tend</span>
          </a>
          <nav aria-label="Foot of the page">
            <a href="/welcome">Front page</a>
            <a href="/sign-in">Sign in</a>
          </nav>
        </footer>
      </div>
    </div>
  );
}
