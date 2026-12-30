import type { Metadata } from "next";
import { Literata } from "next/font/google";
import { BrandMark } from "../../ui/Brand";
import { ConnectorMark } from "../../ui/ConnectorMark";
import { Stage } from "./Stage";
import { How } from "./How";
import { Together } from "./Together";
import { Accounts } from "./Accounts";
import { Questions } from "./Questions";
import { Get } from "./Get";
import { REPO } from "./repo";
import "./welcome.css";

/* The front page. Written for someone who runs a café or a small shop, takes
   payments on Square and keeps the books in a spreadsheet: no accounting
   words, and the proof is the product itself. Every figure in the picture is
   one sample café's day, labelled as a sample, and the arithmetic adds up:
   31 card payments of $1,240.00 at 2.6% + 15¢ is $36.89 in fees. */
const serif = Literata({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-literata",
});

export const metadata: Metadata = {
  title: "Know where your money went",
  description:
    "Tend keeps the spreadsheet you already use up to date from Square, Stripe and your bank, and answers your money questions in plain words.",
};

export default function Welcome() {
  return (
    <div className={`lp ${serif.variable}`} id="top">
      <div className="lp-frame">
        <header className="lp-nav">
          <a className="lp-brand" href="#top" aria-label="Tend home">
            <BrandMark size={26} />
            <span>Tend</span>
          </a>
          <nav className="lp-links" aria-label="On this page">
            <a href="#how">How it works</a>
            <a href="#together">Working together</a>
            <a href="#connect">Accounts</a>
            <a href="#questions">Questions</a>
          </nav>
          <div className="lp-nav-end">
            <a className="lp-quiet" href={REPO}>
              GitHub
            </a>
            <a className="lp-btn is-small" href="#get">
              Get Tend
            </a>
          </div>
        </header>

        <section className="lp-hero" aria-labelledby="lp-title">
          <a className="lp-pill" href="#connect">
            <span className="lp-pill-marks" aria-hidden="true">
              <ConnectorMark feed="square" size={14} />
              <ConnectorMark feed="stripe" size={14} />
              <ConnectorMark feed="quickbooks" size={14} />
              <ConnectorMark feed="plaid" size={14} />
            </span>
            <span>
              <i>Works with </i>Square, Stripe, QuickBooks and your bank
            </span>
            <Arrow />
          </a>

          <h1 id="lp-title" className="lp-title">
            Know where your money went.
            <span>No accounting needed.</span>
          </h1>
          <p className="lp-sub">
            Tend keeps the spreadsheet you already use up to date from Square,
            Stripe and your bank, and answers your money questions in plain
            words.
          </p>
          <div className="lp-actions">
            <a className="lp-btn" href="#get">
              Get Tend free <Arrow />
            </a>
            <a className="lp-btn is-light" href="#how">
              See a sample café
            </a>
          </div>
          <p className="lp-fine">
            It runs on your own computer, and never moves your money.
          </p>
        </section>

        <Stage />

        <div className="lp-ticker" aria-hidden="true">
          <span>Tend · for cafés and small shops</span>
          <span>
            <i className="lp-dot" /> Sample café · Oct 10–13
          </span>
          <span>Read only · your sheet stays yours</span>
        </div>

        <How />
        <Together />
        <Accounts />
        <Questions />
        <Get />

        <footer className="lp-foot">
          <a className="lp-brand" href="#top" aria-label="Tend home">
            <BrandMark size={22} />
            <span>Tend</span>
          </a>
          <nav aria-label="Foot of the page">
            <a href="#how">How it works</a>
            <a href="#together">Working together</a>
            <a href="#connect">Accounts</a>
            <a href="#questions">Questions</a>
            <a href="/privacy">Privacy</a>
            <a href={REPO}>GitHub</a>
          </nav>
          <p>
            The café, its people and its numbers are made up. Square, Stripe,
            QuickBooks and Plaid belong to their owners, and Tend isn’t part of
            any of them.
          </p>
        </footer>
      </div>
    </div>
  );
}

function Arrow() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M3 8h9m-3.5-3.5L12 8l-3.5 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
