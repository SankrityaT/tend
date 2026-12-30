import { randomUUID } from "node:crypto";

/**
 * The few emails Tend sends, through Resend. Without a key it sends none, and
 * whatever wanted one says so.
 */
const key = () => process.env.RESEND_API_KEY || "";
/** An address on a domain Resend has checked. The one on the privacy page
 *  does, unless another is named. */
const from = () => process.env.TEND_MAIL_FROM || process.env.TEND_CONTACT || "";
export const canSend = () => !!key() && !!from();

export type Mail = { to: string; subject: string; text: string; html: string };

/** Hands one over, or throws. What it throws never says who it was for. */
export async function sendMail(mail: Mail): Promise<void> {
  // The same for both tries, so that one whose answer was lost on the way
  // back is not sent twice.
  const once = randomUUID();
  for (let attempt = 1; ; attempt++) {
    const answer = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key()}`,
        "Content-Type": "application/json",
        "Idempotency-Key": once,
      },
      body: JSON.stringify({
        from: `Tend <${from()}>`,
        to: [mail.to],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (answer?.ok) return;
    const again = !answer || answer.status === 429 || answer.status >= 500;
    if (attempt === 1 && again) {
      await new Promise((go) => setTimeout(go, 500));
      continue;
    }
    const why = (await answer?.json().catch(() => null)) as {
      name?: string;
    } | null;
    throw new Error(
      answer
        ? `Resend answered ${answer.status}${why?.name ? ` (${why.name})` : ""}.`
        : "Resend couldn't be reached.",
    );
  }
}

const AN_HOUR = 60 * 60_000,
  AN_HOURS_WORTH = 5;
const lately = new Map<string, number[]>();
/** Anybody can ask for a link to somebody else's address. A handful an hour
 *  is enough for whoever has lost theirs. */
function enough(person: string) {
  const since = Date.now() - AN_HOUR;
  for (const [who, times] of lately)
    if (times.at(-1)! < since) lately.delete(who);
  const times = (lately.get(person) ?? []).filter((at) => at > since);
  if (times.length >= AN_HOURS_WORTH) return true;
  lately.set(person, [...times, Date.now()]);
  return false;
}

/** The name they gave is left out: whoever signed up with this address may
 *  not be the one reading it. */
export async function sendReset(
  person: { id: string; email: string },
  url: string,
) {
  if (enough(person.id)) return;
  const link = url.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  await sendMail({
    to: person.email,
    subject: "Choose a new password for Tend",
    text: `Somebody asked to change the password for your Tend account. If it was you, choose a new one here:

${url}

The link works once, for 30 minutes. If it wasn't you, there's nothing to do. Your password is still the same.`,
    html: `<!doctype html>
<html lang="en">
<body style="margin:0;padding:32px 20px;background:#ffffff;color:#1c1b19;font:16px/1.55 system-ui,-apple-system,'Segoe UI',sans-serif">
<div style="max-width:460px;margin:0 auto">
<p style="margin:0 0 28px;font-weight:600">Tend</p>
<p style="margin:0 0 24px">Somebody asked to change the password for your Tend account. If it was you, choose a new one.</p>
<p style="margin:0 0 28px"><a href="${link}" style="display:inline-block;padding:11px 20px;border-radius:999px;background:#1c1b19;color:#ffffff;text-decoration:none;font-weight:500">Choose a new password</a></p>
<p style="margin:0 0 12px;color:#5f5c57;font-size:14px">The link works once, for 30 minutes. If it wasn’t you, there’s nothing to do. Your password is still the same.</p>
</div>
</body>
</html>`,
  });
}
