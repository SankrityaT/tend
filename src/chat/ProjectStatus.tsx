"use client";

import { ArrowRight, BookMarked } from "lucide-react";
import { voiceOf } from "../../server/memory";
import { money } from "../api";
import { deskBrief, type BriefInput } from "../views/desk-brief";

/**
 * A cost report's standing in the conversation: this month in a sentence,
 * the cost position, what the owner asked the agents to watch and what they
 * find in today's numbers, and the next steps. The whole card on the
 * welcome; one line above the composer once there is a conversation.
 */
export function ProjectStatus({
  variant,
  onOpenMemory,
  ...input
}: BriefInput & { variant: "card" | "strip"; onOpenMemory?: () => void }) {
  const brief = deskBrief(input);
  const [next, ...also] = brief.steps;
  if (variant === "strip")
    return (
      <div className="chat-status is-strip" aria-label="This month">
        <span className="chat-status-line">{brief.headline}</span>
        {next && (
          <button
            type="button"
            className="chat-status-next"
            data-card={next.id}
            onClick={next.onClick}
          >
            {next.title}
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  const figures = brief.metric
    ? ([
        ["Approved", brief.metric.budget],
        ["Committed", brief.metric.committed],
        ["Forecast", brief.metric.forecast],
        ["Budget remaining", brief.metric.variance],
        ["Unpaid invoices", brief.metric.outstanding],
      ] as const)
    : [];
  return (
    <section className="chat-status" aria-label="This month">
      <span className="chat-proposal-kicker">{brief.eyebrow}</span>
      <strong className="chat-status-headline">{brief.headline}</strong>
      <p className="chat-status-summary">{brief.summary}</p>
      {brief.recalled && (
        <p
          className="chat-status-recall"
          data-memory-recall={brief.recalled.id}
        >
          <BookMarked size={14} aria-hidden="true" />
          <span>
            {voiceOf(brief.recalled) === "owner"
              ? "You told me: "
              : voiceOf(brief.recalled) === "suggested"
                ? "I noticed: "
                : "I remember: "}
            {brief.recalled.text}
          </span>
        </p>
      )}
      {brief.findings.length > 0 && (
        <ul className="chat-status-findings" aria-label="Because you asked">
          {brief.findings.map((finding) => (
            <li key={`${finding.memoryId}:${finding.text}`}>{finding.text}</li>
          ))}
        </ul>
      )}
      {!input.independent && figures.length > 0 && (
        <dl className="chat-status-position" aria-label="Cost position">
          {figures.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd className={value < 0 ? "is-negative" : undefined}>
                {money(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {onOpenMemory && (
        <section
          className="chat-status-memory"
          aria-label={`What ${brief.finName} knows`}
        >
          <BookMarked size={14} aria-hidden="true" />
          <span>
            {brief.memoryOff
              ? "Memory is off for this workspace. Nothing is used or saved."
              : brief.suggestions.length
                ? `${brief.suggestions.length} ${brief.suggestions.length === 1 ? "thing" : "things"} ${brief.finName} noticed wait for you.`
                : `${brief.finName} remembers ${brief.memory.length} ${brief.memory.length === 1 ? "thing" : "things"} about this work.`}
          </span>
          <button
            type="button"
            className="chat-text-button"
            onClick={onOpenMemory}
          >
            {brief.memoryOff
              ? "Turn memory on"
              : brief.memory.length > 3
                ? `See all ${brief.memory.length} things ${brief.finName} remembers`
                : `See everything ${brief.finName} remembers`}
          </button>
        </section>
      )}
      {next && (
        <div className="chat-status-steps" aria-label="Next">
          <button
            type="button"
            className="chat-approve"
            data-card={next.id}
            onClick={next.onClick}
          >
            {next.title}
          </button>
          {also.map((step) => (
            <button
              key={step.id}
              type="button"
              className="chat-text-button"
              data-card={step.id}
              onClick={step.onClick}
            >
              {step.title}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
