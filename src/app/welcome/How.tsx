import { ArrowUp, ChevronDown, Plus, X } from "lucide-react";
import { ConnectorMark } from "../../ui/ConnectorMark";
import { Icon } from "../../ui/Icon";
import { AgentAvatar } from "../../ui/AgentAvatar";

/* How it works, in three steps a café owner would recognise. Each picture is
   a piece of Tend as it really is: the accounts card from the conversation,
   the question it asks when it cannot tell what something is, and the box
   you ask Fin in. Sample café, sample figures. */

export function How() {
  return (
    <section className="lp-how" id="how" aria-labelledby="lp-how-title">
      <header className="lp-sec-head is-split">
        <h2 id="lp-how-title" className="lp-h2">
          Set it up once.
          <span>After that, just ask.</span>
        </h2>
        <p className="lp-sec-sub">
          Tend works on the spreadsheet you already keep. Nothing new to learn,
          nothing to move.
        </p>
      </header>

      <ol className="lp-steps">
        <li className="lp-step">
          <p className="lp-step-n">Step 1</p>
          <h3>Connect Square and your bank</h3>
          <p>
            Sign in to each, the way you would anywhere else. Tend can only
            read, so it can never move money.
          </p>
          <div className="lp-shot" aria-hidden="true">
            <p className="lp-shot-title">
              <Icon name="link" size={14} /> Accounts &amp; files
              <X size={14} />
            </p>
            <p className="lp-shot-sub">
              <b>Connected accounts</b>
              They bring in what happens on their own.
            </p>
            <ul className="lp-accts">
              <li>
                <span className="lp-mark">
                  <ConnectorMark feed="square" size={18} />
                </span>
                <span>
                  <b>Square sales</b>
                  <small>Signed in · last brought in 9:12</small>
                </span>
                <em className="is-ok">On</em>
              </li>
              <li>
                <span className="lp-mark">
                  <ConnectorMark feed="square-payouts" size={18} />
                </span>
                <span>
                  <b>Square deposits</b>
                  <small>Each deposit Square sends to your bank</small>
                </span>
                <em className="is-ok">On</em>
              </li>
              <li>
                <span className="lp-mark">
                  <ConnectorMark feed="plaid" size={18} />
                </span>
                <span>
                  <b>Your bank</b>
                  <small>Every entry, as the bank posts it</small>
                </span>
                <em>Connect</em>
              </li>
            </ul>
          </div>
        </li>

        <li className="lp-step">
          <p className="lp-step-n">Step 2</p>
          <h3>Keep your own spreadsheet</h3>
          <p>
            Bring the sheet you use today. Tend learns what each tab is for, and
            when it can’t tell, it asks you once and remembers.
          </p>
          <div className="lp-shot" aria-hidden="true">
            <p className="lp-shot-title">
              <Icon name="question" size={14} /> Payments I can’t place
              <X size={14} />
            </p>
            <p className="lp-q">
              <b>3 payments</b> went to <b>Hillside Dairy</b>. What are they
              for?
            </p>
            <p className="lp-chips">
              <code>Oct 2 · $86.40</code>
              <code>Oct 9 · $91.20</code>
              <code>Oct 12 · $86.40</code>
            </p>
            <p className="lp-choices">
              <span className="is-on">Supplies</span>
              <span>Rent</span>
              <span>Wages</span>
              <span>My own money</span>
            </p>
            <p className="lp-shot-foot">I’ll remember your answer.</p>
          </div>
        </li>

        <li className="lp-step">
          <p className="lp-step-n">Step 3</p>
          <h3>Ask in plain words</h3>
          <p>
            Ask about any day, supplier or deposit. Fin answers from your own
            numbers, and nothing changes in your sheet until you say yes.
          </p>
          <div className="lp-shot is-ask" aria-hidden="true">
            <p className="lp-asked">What did milk cost me in October?</p>
            <p className="lp-said">
              <AgentAvatar agent="fin" size={18} state="done" />
              <span>
                <b>$264.00</b> over 3 deliveries from Hillside Dairy. That’s
                $17.60 more than September.
              </span>
            </p>
            <div className="lp-compose is-small">
              <p>Ask Fin about Corner Café books…</p>
              <div>
                <AgentAvatar agent="fin" size={16} />
                <b>Fin</b> Workbook review <ChevronDown size={12} />
                <span className="lp-compose-end">
                  <Plus size={16} />
                  <span className="lp-send">
                    <ArrowUp size={14} />
                  </span>
                </span>
              </div>
            </div>
          </div>
        </li>
      </ol>

      <ul className="lp-promises" id="safe" aria-label="What Tend will not do">
        <li>
          <Icon name="guard" size={16} />
          <span>
            <b>Never moves your money.</b> It can read your accounts, nothing
            more.
          </span>
        </li>
        <li>
          <Icon name="done" size={16} />
          <span>
            <b>Never rewrites your sheet behind your back.</b> What an agent
            suggests waits for your yes, and can be undone.
          </span>
        </li>
        <li>
          <Icon name="mail" size={16} />
          <span>
            <b>Never sends anything for you.</b> No emails, no messages, no
            payments.
          </span>
        </li>
      </ul>
    </section>
  );
}
