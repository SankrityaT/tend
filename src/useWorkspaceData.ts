import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type {
  WorkspaceData,
  OriginalFile,
  WorkbookArchive,
  AgentProposal,
  AgentRun,
  IngestionReceipt,
} from "./types";
/** What the books need, in one answer. */
export type BooksNow = {
  /** There is a bank sheet, so there are months to close. */
  bank: boolean;
  needing: number;
  next: string | null;
  nextAt: string | null;
};
const QUIET: BooksNow = { bank: false, needing: 0, next: null, nextAt: null };

export function useWorkspaceData() {
  const [data, setData] = useState<WorkspaceData | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [originals, setOriginals] = useState<OriginalFile[]>([]),
    [archives, setArchives] = useState<WorkbookArchive[]>([]),
    [proposals, setProposals] = useState<AgentProposal[]>([]),
    [latestRun, setLatestRun] = useState<AgentRun | null>(null);
  const [receipts, setReceipts] = useState<IngestionReceipt[]>([]);
  /** What the books need, if anything. */
  const [books, setBooks] = useState<BooksNow>(QUIET);
  const current = useRef<WorkspaceData | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  const accept = useCallback((value: WorkspaceData) => {
    if (current.current && value.revision < current.current.revision) return;
    current.current = value;
    setData(value);
  }, []);
  const refreshResources = useCallback(async () => {
    const values = await Promise.all([
      api<OriginalFile[]>("/originals"),
      api<WorkbookArchive[]>("/archives"),
      api<AgentProposal[]>("/proposals"),
      api<AgentRun | null>("/agent/runs/latest"),
      api<IngestionReceipt[]>("/ingestion/receipts"),
      api<BooksNow>("/books").catch(() => QUIET),
    ]);
    setOriginals(values[0]);
    setArchives(values[1]);
    setProposals(values[2]);
    setLatestRun(values[3]);
    setReceipts(values[4]);
    setBooks(values[5]);
  }, []);
  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      accept(await api<WorkspaceData>("/state"));
      await refreshResources();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setLoading(false);
    }
  }, [accept, refreshResources]);
  useEffect(() => {
    void reload();
  }, [reload]);
  /** Whether somebody is in the middle of something, for the page to say. */
  const occupied = useRef<() => boolean>(() => false);
  /** There are edits on the page that are not saved. */
  const unsaved = useRef<() => boolean>(() => false);
  /** What was typed together has to be there before anything is asked of it. */
  const settled = useRef<() => Promise<void>>(() => Promise.resolve());
  const working = useRef(false);
  working.current = busy || loading;
  // Accounts bring things in while the page is open. It looks now and then,
  // or when it is told that something happened, and never while somebody is
  // typing: what they save has it added anyway.
  const told = useRef(0),
    looking = useRef(false),
    later = useRef(false),
    whatever = useRef(false);
  const lookOnce = useCallback(async () => {
    if (document.hidden || !current.current) return;
    if (working.current) {
      later.current = true;
      return;
    }
    // Something is there, and it is not the moment for it.
    const held = () => {
      if (!working.current && !occupied.current()) return false;
      later.current = true;
      return true;
    };
    const now = await api<{
      revision: number;
      last: string;
      role?: string;
      money?: boolean;
    }>("/pulse").catch(() => null);
    if (!now || !current.current) return;
    const { access } = current.current;
    const sameHere = now.role === access?.role && now.money === access?.money;
    if (
      now.revision <= current.current.revision &&
      sameHere &&
      !whatever.current
    )
      return;
    if (now.revision > told.current && now.last.includes(" new")) {
      told.current = now.revision;
      // The sheet is mostly called what the account is.
      setNotice(`${now.last.replace(/^(.+): (.+) on \1$/, "$1: $2")}.`);
    }
    if (held()) return;
    try {
      const next = await api<WorkspaceData>("/state");
      if (held()) return;
      whatever.current = false;
      accept(next);
      await refreshResources();
    } catch {
      // It will look again. Nobody asked for this, so nobody is told.
    }
  }, [accept, refreshResources]);
  /** `anyway` for what doesn't move the version, such as an agent of
   *  somebody's that has come or gone. */
  const look = useCallback(
    async (anyway = false) => {
      later.current = true;
      whatever.current ||= anyway;
      if (looking.current) return;
      looking.current = true;
      try {
        while (later.current) {
          later.current = false;
          await lookOnce();
          // Put off until what is being done is done.
          if (working.current || occupied.current()) break;
        }
      } finally {
        looking.current = false;
      }
    },
    [lookOnce],
  );
  // What was put off comes as soon as they are done. Asked here, without the
  // server, because being done is letting go of a cell or shutting a menu.
  useEffect(() => {
    const timer = setInterval(() => {
      if (later.current && !working.current && !occupied.current()) void look();
    }, 400);
    return () => clearInterval(timer);
  }, [look]);
  useEffect(() => {
    const timer = setInterval(() => void look(), 20_000);
    const back = () => void look();
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [look]);
  const mutate = useCallback(
    async (
      path: string,
      body: Record<string, unknown> = {},
      beforeAccept?: (next: WorkspaceData) => void,
    ) => {
      if (!current.current) return null;
      setBusy(true);
      setError("");
      setNotice("");
      try {
        await settled.current();
        const next = await api<WorkspaceData>(path, {
          revision: current.current.revision,
          ...body,
        });
        beforeAccept?.(next);
        const was = current.current;
        // Renaming a workbook or telling an agent something answers with the
        // whole workspace, and a payment may have landed in it meanwhile. The
        // sheet somebody is typing in stays theirs, and stays on the version
        // it was made from, so that saving it puts the two together.
        accept(
          path !== "/workbook/save" &&
            unsaved.current() &&
            next.importedWorkbook !== was.importedWorkbook
            ? {
                ...next,
                revision: was.revision,
                workbook: was.workbook,
                importedWorkbook: was.importedWorkbook,
                edits: was.edits,
              }
            : next,
        );
        return next;
      } catch (e) {
        setError((e as Error).message);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [accept],
  );
  return {
    data,
    current,
    occupied,
    unsaved,
    settled,
    accept,
    error,
    setError,
    notice,
    setNotice,
    loading,
    busy,
    setBusy,
    mutate,
    reload,
    look,
    refreshResources,
    originals,
    archives,
    proposals,
    setProposals,
    latestRun,
    setLatestRun,
    receipts,
    books,
  };
}
