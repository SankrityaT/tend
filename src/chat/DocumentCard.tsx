"use client";

import { placeHeaders } from "../place";
import { useEffect, useRef, useState } from "react";
import { FileText, Image as Picture, X } from "lucide-react";
import { api } from "../api";
import type { Comparison } from "../../server/documents";
import { placeOf, type Place } from "./refs";
import { pictureType } from "../../server/pictures";

/** How much of a document there is, in words. A screenshot is a picture,
 *  not "1 page". */
function extent(name: string, pages?: number, transcribed?: boolean) {
  const picture = !!pictureType(name);
  const size = picture
    ? "Picture"
    : `${pages} ${pages === 1 ? "page" : "pages"}`;
  if (!transcribed) return size;
  return `${size} · read ${picture ? "" : "from a scan "}by the model`;
}

/**
 * A document beside the workbook: what the reconciliation found, in the
 * owner's terms. Amounts and reference numbers in both, those only in the
 * document, the workbook's that the document leaves out, and what a scanner
 * misread. Every line and cell is one click away: a page opens right here,
 * a cell opens on the sheet.
 */
export type AttachedDocument = {
  id: string;
  name: string;
  pages: number;
  /** Read from pictures of pages by the model. */
  transcribed?: boolean;
  comparison?: Comparison | null;
};

/** Pictures with no text in them: reading them needs the owner's yes. */
export class PicturesOnly extends Error {
  constructor(
    message: string,
    public pages: number,
    public canRead: boolean,
  ) {
    super(message);
  }
}

const PAGE = /^doc p\.(\d+)(?: line (\d+))?$/;
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function DocumentCard({
  doc,
  sheets,
  onOpen,
}: {
  doc: AttachedDocument;
  sheets: string[];
  onOpen: (place: Place | null) => void;
}) {
  const [page, setPage] = useState<{ page: number; line?: number } | null>(
    null,
  );
  const c = doc.comparison;
  if (!c) return null;
  const at = (ref: string) => {
    const m = PAGE.exec(ref);
    if (!m) return null;
    const target = {
      page: Number(m[1]),
      line: m[2] ? Number(m[2]) : undefined,
    };
    return (
      <button
        type="button"
        className="chat-chip is-page"
        title={`Show ${ref.replace("doc ", "")} of ${doc.name}`}
        onClick={() =>
          setPage((open) =>
            open?.page === target.page && open.line === target.line
              ? null
              : target,
          )
        }
      >
        {m[2] ? `p.${m[1]} · ${m[2]}` : `p.${m[1]}`}
      </button>
    );
  };
  const cell = (ref: string) => {
    const place = placeOf(ref, sheets);
    return place ? (
      <button
        key={ref}
        type="button"
        className="chat-chip"
        title={`Open ${ref}`}
        onClick={() => onOpen(place)}
      >
        {ref}
      </button>
    ) : null;
  };
  const missing =
    c.referencesNotInDocument.length + c.totalsNotInDocument.length;
  const misread = c.matchedReferences.filter((r) => r.readAs);
  return (
    <section
      className="chat-doc"
      aria-label={`${doc.name} beside the workbook`}
    >
      <header>
        {pictureType(doc.name) ? (
          <Picture size={16} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <FileText size={16} strokeWidth={1.75} aria-hidden="true" />
        )}
        <strong>{doc.name}</strong>
        <span>{extent(doc.name, doc.pages, doc.transcribed)}</span>
      </header>
      <p className="chat-doc-tally">
        <b>{c.matched.length}</b>{" "}
        {c.matched.length === 1 ? "amount" : "amounts"} and{" "}
        <b>{c.matchedReferences.length}</b>{" "}
        {c.matchedReferences.length === 1 ? "reference" : "references"} are in
        both.
        {!c.onlyInDocument.length && !missing && !(c.differences ?? []).length
          ? " Nothing in one is missing from the other."
          : ""}
        {(c.sharedFindings ?? []).length > 0
          ? " But the document repeats a mistake the workbook has."
          : ""}
      </p>
      {(c.sharedFindings ?? []).length > 0 && (
        <div className="chat-doc-group is-shared">
          <h4>The same problem is in both</h4>
          {c.sharedFindings.map((f) => (
            <div key={f.detail} className="chat-doc-shared">
              <p>{f.detail}</p>
              <span className="chat-doc-where">
                {f.cells.slice(0, 4).map(cell)}
                {f.at.slice(0, 4).map((ref) => (
                  <span key={ref}>{at(ref)}</span>
                ))}
              </span>
            </div>
          ))}
        </div>
      )}
      {(c.differences ?? []).length > 0 && (
        <div className="chat-doc-group is-diff">
          <h4>Different on the document</h4>
          <ul>
            {c.differences.map((d) => (
              <li key={`${d.at}${d.text}`}>
                <span className="chat-doc-value">{d.text}</span>
                <span className="chat-doc-what">
                  {d.statedText} on the document, {number.format(d.value)} in
                  the workbook ({number.format(Math.abs(d.value - d.stated))}{" "}
                  {d.stated < d.value ? "less" : "more"})
                </span>
                <span className="chat-doc-where">
                  {at(d.at)}
                  {cell(d.cell)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {c.onlyInDocument.length + c.referencesOnlyInDocument.length > 0 && (
        <div className="chat-doc-group is-doc">
          <h4>Only in the document</h4>
          <ul>
            {c.onlyInDocument.map((f) => (
              <li key={`${f.at}${f.text}`}>
                <span className="chat-doc-value">{f.text}</span>
                <span className="chat-doc-where">{at(f.at)}</span>
              </li>
            ))}
            {c.referencesOnlyInDocument.slice(0, 6).map((r) => (
              <li key={`${r.at}${r.text}`} className="is-faint">
                <span className="chat-doc-value">{r.text}</span>
                <span className="chat-doc-where">{at(r.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {missing > 0 && (
        <div className="chat-doc-group is-book">
          <h4>In the workbook, not in the document</h4>
          <ul>
            {c.totalsNotInDocument.map((t) => (
              <li key={t.cell}>
                <span className="chat-doc-value">{number.format(t.value)}</span>
                <span className="chat-doc-what">{t.label || "Total"}</span>
                <span className="chat-doc-where">{cell(t.cell)}</span>
              </li>
            ))}
            {c.referencesNotInDocument.map((r) => (
              <li key={r.cell}>
                <span className="chat-doc-value">{r.text}</span>
                <span className="chat-doc-what">
                  {r.amountsAt
                    ? "Its amounts are there; the number is unreadable"
                    : ""}
                </span>
                <span className="chat-doc-where">
                  {cell(r.cell)}
                  {r.amountsAt && at(r.amountsAt)}
                </span>
              </li>
            ))}
          </ul>
          {c.moreNotInDocument > 0 && (
            <p className="chat-doc-more">
              and {c.moreNotInDocument.toLocaleString()} more in the same{" "}
              {c.moreNotInDocument === 1 ? "column" : "columns"}
            </p>
          )}
        </div>
      )}
      {misread.length > 0 && (
        <div className="chat-doc-group">
          <h4>Read differently by the scanner</h4>
          <ul>
            {misread.map((r) => (
              <li key={r.text}>
                <span className="chat-doc-value">
                  <s>{r.readAs}</s> {r.text}
                </span>
                <span className="chat-doc-where">
                  {at(r.at)}
                  {cell(r.cells[0])}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {c.matched.length > 0 && (
        <details className="chat-doc-both">
          <summary>In both</summary>
          <ul>
            {c.matched.map((f) => (
              <li key={`${f.at}${f.value}`}>
                <span className="chat-doc-value">{f.text}</span>
                <span className="chat-doc-where">
                  {at(f.at)}
                  {f.cells.slice(0, 2).map(cell)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {page && (
        <PageView
          id={doc.id}
          name={doc.name}
          page={page.page}
          line={page.line}
          onClose={() => setPage(null)}
        />
      )}
    </section>
  );
}

/** One page of a document's text, the cited line marked, in place. */
function PageView({
  id,
  name,
  page,
  line,
  onClose,
}: {
  id: string;
  name: string;
  page: number;
  line?: number;
  onClose: () => void;
}) {
  const [pages, setPages] = useState<
    { number: number; lines: string[] }[] | null
  >(null);
  const [error, setError] = useState("");
  const marked = useRef<HTMLLIElement>(null);
  useEffect(() => {
    let live = true;
    api<{ pages: { number: number; lines: string[] }[] }>(`/documents/${id}`)
      .then((doc) => live && setPages(doc.pages))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [id]);
  useEffect(() => {
    marked.current?.scrollIntoView({ block: "nearest" });
  }, [pages, line]);
  const lines = pages?.find((p) => p.number === page)?.lines ?? [];
  return (
    <div className="chat-doc-page" aria-label={`Page ${page} of ${name}`}>
      <header>
        <span>
          Page {page}
          {line ? `, line ${line}` : ""}
        </span>
        <button
          type="button"
          className="chat-icon-button"
          aria-label="Close the page"
          onClick={onClose}
        >
          <X size={14} strokeWidth={1.75} />
        </button>
      </header>
      {error ? (
        <p className="chat-note">{error}</p>
      ) : !pages ? (
        <p className="chat-note">Opening the page…</p>
      ) : (
        <ol>
          {lines.map((text, index) => (
            <li
              key={index}
              ref={index + 1 === line ? marked : undefined}
              className={index + 1 === line ? "is-marked" : undefined}
              value={index + 1}
            >
              {text}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** The document riding with the next message, or on its way in. */
export function AttachedChip({
  name,
  pages,
  reading,
  onRemove,
}: {
  name: string;
  pages?: number;
  reading?: boolean;
  onRemove?: () => void;
}) {
  return (
    <div className={`chat-attached${reading ? " is-reading" : ""}`}>
      {pictureType(name) ? (
        <Picture size={15} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <FileText size={15} strokeWidth={1.75} aria-hidden="true" />
      )}
      <span className="chat-attached-name">{name}</span>
      <small>{reading ? "Reading…" : extent(name, pages)}</small>
      {onRemove && (
        <button
          type="button"
          className="chat-icon-button"
          aria-label={`Remove ${name}`}
          onClick={onRemove}
        >
          <X size={14} strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}

/** Sends a PDF or a picture to be read; resolves with the document as
 *  stored. Pictures only go to the model when `read` says the owner
 *  agreed. */
export async function uploadDocument(
  file: File,
  read = false,
): Promise<AttachedDocument> {
  const response = await fetch("/api/documents", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Tend-Client": "local-ui",
      ...placeHeaders(),
      "x-file-name": encodeURIComponent(file.name),
      ...(read ? { "x-tend-transcribe": "yes" } : {}),
    },
    body: file,
  });
  const body = await response.json().catch(() => ({}));
  if (body.code === "NO_TEXT_LAYER")
    throw new PicturesOnly(
      String(body.error),
      Number(body.pages) || 1,
      !!body.canRead,
    );
  if (!response.ok)
    throw new Error(
      String(
        body.error ?? "The document could not be read. Nothing was added.",
      ),
    );
  return body as AttachedDocument;
}
