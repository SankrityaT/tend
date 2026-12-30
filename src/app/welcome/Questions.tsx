import { Plus } from "lucide-react";

/* What somebody would want to know before setting it up. Each answer is
   what Tend does today, including where that is less than one would like. */
const QUESTIONS: Array<[question: string, answer: string]> = [
  [
    "Do I need to know accounting?",
    "No. You ask the way you’d ask a person, and Tend answers in plain words with the cells it looked at. If it can’t tell what a payment was for, it asks you once and remembers.",
  ],
  [
    "What happens to the spreadsheet I have now?",
    "The file you bring is kept exactly as it was, and you work on a copy. You can download it as Excel whenever you like. Charts and pivot tables don’t come along yet. When something stays behind, Tend tells you what.",
  ],
  [
    "Can Tend move my money?",
    "No. It only reads your accounts. QuickBooks has no “only look” choice on its sign-in page, so that page asks for more than Tend uses. Tend doesn’t send it anything but questions.",
  ],
  [
    "Does it replace my accountant, or QuickBooks?",
    "No. It keeps your own sheet right and explains it to you. If you already use QuickBooks, Tend reads it. If you have an accountant, send them the Excel file, or let them into the sheet.",
  ],
  [
    "Who gets to see my numbers?",
    "You, and whoever you let in. Tend runs on your computer and we never see your books. To answer a question, Tend sends the parts of your sheet it needs to an AI model made by OpenAI. Signing in to Square, Stripe and QuickBooks goes through a service called Composio, and your bank through Plaid.",
  ],
  [
    "What does it cost?",
    "Tend is free. Agents need a key from OpenAI, which charges you for what they use. To connect Square, Stripe or QuickBooks by signing in, you need a free key from Composio. Checking totals and formulas works without any of them.",
  ],
  [
    "Is it finished?",
    "It’s new. The sheet and everything around it is tested every time it changes. Square, Stripe, QuickBooks and the bank have only been tried with made-up accounts so far, so check the first figures they bring. If something is wrong, tell us on GitHub.",
  ],
  [
    "Can I use it from Claude or Cursor?",
    "Yes. Connect Tend to Claude Code, Cursor, VS Code or Codex and ask about your sheet from there. What they suggest still waits for your yes. Claude’s website and ChatGPT can’t reach a copy that’s only on your computer.",
  ],
  [
    "Can other people work in it with me?",
    "Yes, but they need to be able to reach it. On its own, Tend only opens on the computer it runs on. The setup notes on GitHub say how to put your copy online for your team.",
  ],
  [
    "Can I change it, or sell it?",
    "You can read the code, change it and run your business on it for free. You can’t sell it, or offer something that competes with it.",
  ],
];

export function Questions() {
  return (
    <section
      className="lp-sec lp-questions"
      id="questions"
      aria-labelledby="lp-questions"
    >
      <h2 id="lp-questions" className="lp-h2">
        Good questions.
        <span>Straight answers.</span>
      </h2>
      <div>
        {QUESTIONS.map(([question, answer], i) => (
          <details key={question} open={i === 0}>
            <summary>
              {question}
              <Plus size={18} aria-hidden="true" />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
