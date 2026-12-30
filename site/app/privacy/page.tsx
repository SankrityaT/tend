import type { Metadata } from "next";
import { Literata } from "next/font/google";
import { BrandMark } from "../../../src/ui/Brand";
import { REPO } from "../../../src/app/welcome/repo";
import "../../../src/app/welcome/welcome.css";

/* About this website, and about a copy somebody runs. A copy has a page of its
   own at the same address, with all of what it keeps. */
const serif = Literata({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-literata",
});

export const metadata: Metadata = {
  title: "Privacy",
  description: "We don’t have your books. Here is who sees what.",
};

const PARTS: Array<[title: string, lines: Array<[what: string, how: string]>]> =
  [
    [
      "This website",
      [
        [
          "It keeps nothing about you",
          "There’s no account to make, nothing to fill in, no cookies and no trackers.",
        ],
        [
          "The company that serves it",
          "Vercel sends you this page, so it sees your internet address, as with any website.",
        ],
      ],
    ],
    [
      "Tend on your computer",
      [
        [
          "Your books stay with you",
          "Your sheets, your files and what you asked are kept on the computer Tend runs on. The people who make Tend never get any of it.",
        ],
        [
          "OpenAI, if you add a key",
          "When an agent works for you, the parts of your sheet it needs go to an AI model made by OpenAI, under your own account there. Without a key, nothing is sent.",
        ],
        [
          "Composio and Plaid, if you connect accounts",
          "Signing in to Square, Stripe and QuickBooks goes through Composio, and your bank through Plaid. So does what those accounts send back. Their own rules cover it from there.",
        ],
        [
          "Your own AI, if you connect one",
          "If you use Tend inside Claude or another AI, the company behind it sees whatever that AI looks up.",
        ],
      ],
    ],
  ];

export default function Privacy() {
  return (
    <div className={`lp ${serif.variable}`}>
      <div className="lp-frame">
        <header className="lp-nav is-plain">
          <a className="lp-brand" href="/" aria-label="Tend home">
            <BrandMark size={26} />
            <span>Tend</span>
          </a>
          <div className="lp-nav-end">
            <a className="lp-quiet" href={REPO}>
              GitHub
            </a>
          </div>
        </header>
        <main>
          <div className="lp-privacy-head">
            <h1 className="lp-h2">We don’t have your books.</h1>
            <p className="lp-sec-sub">
              Tend runs on your computer, not ours. Last changed December 29,
              2026.
            </p>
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
                <dt>Ask us</dt>
                <dd>
                  Write to{" "}
                  <a href="mailto:hello@joinnavia.com">hello@joinnavia.com</a>.
                </dd>
              </div>
            </dl>
          </section>
        </main>
        <footer className="lp-foot">
          <a className="lp-brand" href="/" aria-label="Tend home">
            <BrandMark size={22} />
            <span>Tend</span>
          </a>
          <nav aria-label="Foot of the page">
            <a href="/">Front page</a>
            <a href={REPO}>GitHub</a>
          </nav>
        </footer>
      </div>
    </div>
  );
}
