import { useEffect, useRef, type ReactNode } from "react";
import { ArrowUpRight, Check, CircleAlert, FileClock } from "lucide-react";
import type { CostRecord, Metric, Report } from "../../server/domain";
import { month } from "../api";
import "./views.css";
import "./archive.css";

/** Keep a selected view visible without moving the document or modal vertically. */
export function useActiveTabVisibility(active: string) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const reveal = () => {
      const selected = bar.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!selected) return;
      const selectedBox = selected.getBoundingClientRect(),
        barBox = bar.getBoundingClientRect();
      if (selectedBox.left < barBox.left + 4)
        bar.scrollLeft -= barBox.left + 4 - selectedBox.left;
      else if (selectedBox.right > barBox.right - 4)
        bar.scrollLeft += selectedBox.right - barBox.right + 4;
    };
    const frame = requestAnimationFrame(reveal);
    const observer = new ResizeObserver(reveal);
    observer.observe(bar);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [active]);
  return ref;
}

export const metricLabels: Record<
  Exclude<keyof Metric, "project" | "cells">,
  string
> = {
  budget: "Approved budget",
  committed: "Committed",
  invoiced: "Invoiced",
  paid: "Paid",
  forecast: "Forecast at completion",
  variance: "Budget remaining",
  outstanding: "Unpaid invoices",
};

export const recordLabels: Record<CostRecord["kind"], string> = {
  commitment: "Commitment",
  invoice: "Invoice",
  payment: "Payment",
  budget_change: "Budget change",
};

export function timestamp(value?: string | null) {
  if (!value) return "Not recorded";
  return new Date(value).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const amountFormatters = new Map<number, Intl.NumberFormat>();
export function formatAmount(
  value: number,
  decimals = Number.isInteger(value) ? 0 : 2,
) {
  let formatter = amountFormatters.get(decimals);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: decimals,
    });
    amountFormatters.set(decimals, formatter);
  }
  return formatter.format(value);
}

export function priorReport(
  reports: Pick<Report, "id" | "period" | "at" | "metrics">[],
  period: string,
  project: string,
) {
  return reports
    .filter(
      (r) => r.period < period && r.metrics.some((m) => m.project === project),
    )
    .sort(
      (a, b) => b.period.localeCompare(a.period) || b.at.localeCompare(a.at),
    )[0];
}

export function Difference({
  value,
  baseline = false,
}: {
  value?: number;
  baseline?: boolean;
}) {
  if (baseline || value === undefined)
    return <span className="tv-muted">First report</span>;
  if (value === 0) return <span className="tv-muted">No change</span>;
  return (
    <span className="tv-difference">
      {value > 0 ? "+" : "−"}
      {formatAmount(Math.abs(value))}
    </span>
  );
}

export function SourceButton({
  address,
  onInspect,
  children,
  disabled = false,
}: {
  address?: string;
  onInspect: (address: string) => void;
  children?: ReactNode;
  disabled?: boolean;
}) {
  if (!address) return <span className="tv-muted">Source unavailable</span>;
  return (
    <button
      type="button"
      className={`tv-source${children ? " is-words" : ""}`}
      disabled={disabled}
      onClick={() => onInspect(address)}
      title={`Inspect ${address}`}
    >
      {children ?? address}
      <ArrowUpRight size={13} aria-hidden="true" />
    </button>
  );
}

export function Status({
  status,
  children,
}: {
  status: "approved" | "draft" | "attention" | "neutral";
  children: ReactNode;
}) {
  const Icon =
    status === "approved"
      ? Check
      : status === "attention"
        ? CircleAlert
        : FileClock;
  return (
    <span className={`tv-status tv-status--${status}`}>
      <Icon size={12} aria-hidden="true" />
      {children}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="tv-empty">
      <span className="tv-empty-icon" aria-hidden="true">
        {icon}
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function SnapshotLine({
  period,
  revision,
  owner,
  lastImportAt,
  report,
  fictional,
}: {
  period: string;
  revision: number;
  owner: string;
  lastImportAt?: string | null;
  report?: Report | null;
  fictional?: boolean;
}) {
  return (
    <div className="tv-snapshot-line">
      <span>
        {month(period)}
        <i aria-hidden="true" />
        Version {revision}
      </span>
      <span>
        {report ? "Approved by" : "Accountable to"} {owner}
      </span>
      <span title={lastImportAt ? timestamp(lastImportAt) : undefined}>
        {lastImportAt
          ? `Imported ${timestamp(lastImportAt)}`
          : fictional !== false
            ? "Fictional baseline"
            : "Confirmed workbook baseline"}
      </span>
    </div>
  );
}
