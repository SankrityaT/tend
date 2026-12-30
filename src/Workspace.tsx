import { goTo, place as placeNow, placed, placeHeaders } from "./place";
import { can, whose } from "./role";
import { PeopleView, type Folks } from "./views/PeopleView";
import { HereNow } from "./ui/HereNow";
import { useLive } from "./useLive";
import { useLiveBook } from "./useLiveBook";
import type { Spot } from "./live";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileSpreadsheet,
  History,
  ListChecks,
  Menu as MenuIcon,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useSession } from "./SessionGate";
import { useWorkspaceData } from "./useWorkspaceData";
import { protectedCostCells } from "./cells";
import { useWorkbook } from "./useWorkbook";
import { useReport } from "./useReport";
import { downloadFile } from "./download";
import { api, month } from "./api";
import { parseRoute, routeHash, type WorkspaceRoute } from "./navigation";
import { useCards } from "./chat/useCards";
import { MoneyQuestions } from "./chat/MoneyQuestions";
import { THINGS } from "./chat/Thing";
import {
  isCard,
  isWindow,
  wantOf,
  type Card,
  type CardWant,
  type Want,
} from "./chat/wants";
import { useTheme as wearTheme } from "./theme";
import type {
  AgentRun,
  ScopedAnswer,
  EvidenceDetails,
  WorkspaceData,
  AgentProposal,
  ArchivedContext,
} from "./types";
import type { CostRecord, Exception } from "../server/domain";
import { BindingWizard, type BindingInput } from "./BindingWizard";
import { GuidedSetup } from "./onboarding/GuidedSetup";
import Spreadsheet from "./sheet";
import { newKeep, type SheetAction } from "./sheet/Spreadsheet";
import {
  OverviewView,
  ReviewView,
  HistoryView,
  EvidencePanel,
  RecordEditor,
  ArchiveContextView,
  type ReviewFilter,
} from "./views";
import { FinPanel } from "./fin/FinPanel";
import { FinConversation } from "./fin/FinConversation";
import { AgentHistory } from "./fin/AgentHistory";
import type { AgentMode } from "../server/agent-profiles";
import { agentDef, agentLabel, agentOptions, calledIn } from "./agents";
import { STARTERS, findStarter, matchStarter } from "../server/starters";
import { presenceFromRun } from "./fin/presence";
import { AUTO_CHECK_QUESTION, REMEMBER } from "./fin/auto";
import { isDue } from "../server/routine-due";
import { CostSetupCard } from "./chat/CostSetupCard";
import { ProjectStatus } from "./chat/ProjectStatus";
import { StartWorkbook, type StartProps } from "./views/StartWorkbook";
import { MemoryView } from "./views/MemoryView";
import { AgentsView } from "./views/AgentsView";
import { OutsideWindow, type OutsideData } from "./views/OutsideWindow";
import {
  AgentWindow,
  type AgentDraft,
  type AgentDrafts,
} from "./views/AgentWindow";
import { ChatHome } from "./chat/ChatHome";
import { bounds, placeOf, type Place } from "./chat/refs";
import { DashboardView } from "./dashboard/DashboardView";
import { AgentsContext } from "./AgentsContext";
import {
  AGENT_MODE,
  STARTERS as AGENT_STARTERS,
  type AgentDef,
} from "../server/agent-defs";
import type { MemoryAction } from "./views/MemoryRow";
import {
  applyMappingNote,
  proposeBinding,
  summarizeProposal,
  type InspectedSheet,
  type MappingProposal,
} from "./binding-proposal";
import { parseAddress, sheetExtent } from "./sheet/grid-core";
import { Composer } from "./fin/Composer";
import { currentFinAnswer } from "./fin/scope";
import { Button, IconButton } from "./ui/Button";
import { Badge } from "./ui/Badge";
import { Brand } from "./ui/Brand";
import { WorkbenchSidebar } from "./ui/WorkbenchSidebar";
import { Menu } from "./ui/Menu";
import { EmptyState } from "./ui/EmptyState";
import { ImportDialog } from "./ui/ImportDialog";
import { CompatibilityNotes } from "./ui/CompatibilityNotes";
import { Modal } from "./Modal";
import { Select } from "./ui/Select";
import { Drawer } from "./ui/Drawer";
import { useMedia } from "./ui/useMedia";
import { ApprovedNextPeriod } from "./ui/WorkbookBrief";
import { WorkbookUpdates } from "./views/WorkbookUpdates";
import { WorkbookRecordPreview } from "./ui/WorkbookRecordPreview";
import type { ReviewRow } from "./views/RecordDetails";
import "./style.css";
import "./workspace-next.css";
import "./pages.css";
import { AgentFace } from "./ui/AgentAvatar";
import { Icon } from "./ui/Icon";
import { CommandPalette, type Findable } from "./ui/CommandPalette";
import { Accordion } from "@/components/accordion/accordion";
import { MonthEnd } from "./views/MonthEnd";
import { SettingsView } from "./views/SettingsView";
import { LookContext } from "@/components/buttons/look";
import { Tips } from "@/components/menus/tips";
import { Toasts, toast } from "@/components/toasts/toasts";
import type { Version } from "../server/versions";
import {
  MAX_FILE_BYTES,
  MAX_ROWS,
  MAX_SHEETS,
  many,
  mb,
} from "../server/limits";
import type { Finding, WorkbookMap } from "../server/workbook-map";
import { leftBehind } from "../server/came-along";

/** How bussin ui's parts are drawn here, said once for all of them. */
const UI = { finish: "compact", icons: "line" } as const;

export default function Workspace() {
  const session = useSession(),
    store = useWorkspaceData(),
    { data } = store;
  // A bare visit opens the agent desk; a link opens exactly what it names.
  const [route, setRoute] = useState<WorkspaceRoute>(() =>
    parseRoute(location.hash),
  );
  const mobileViewport = useMedia("(max-width:760px)"),
    overlayViewport = useMedia("(max-width:1050px)");
  const [composerText, setComposerText] = useState("");
  const chatDraft = useRef("");
  const [starterPreview, setStarterPreview] = useState<string | null>(null);
  // Fin's reading of an imported, not yet bound workbook. Loaded from the
  // header inspection whenever the saved workbook changes.
  const [mappingState, setMappingState] = useState<{
    sourceDigest: string;
    sheets: InspectedSheet[];
    /** The workbook in its own terms, and what is worth checking. */
    map?: WorkbookMap;
    findings?: Finding[];
    /** The owner chose to set this workbook up as a project-cost review. */
    costSetup?: boolean;
    proposal: MappingProposal;
    note: string;
    /** The owner's own sentences, saved to memory when the binding is confirmed. */
    said: string[];
  } | null>(null);
  const [mappingLoading, setMappingLoading] = useState(false);
  const [mappingError, setMappingError] = useState("");
  const [agentMode, setAgentMode] = useState<AgentMode>(() => {
    const saved = sessionStorage.getItem("tend:agent:" + session?.user.id);
    return saved && AGENT_MODE.test(saved) ? (saved as AgentMode) : "fin";
  });
  const closeAgent = useCallback(() => setAgentOpen(null), []);
  /** What is open in a window of its own, over what somebody is doing. */
  const [thingOpen, setThingOpen] = useState<CardWant | null>(null);
  /** The AIs of theirs that may look in here from outside, while the window
   *  about them is open. */
  const [outsideOpen, setOutsideOpen] = useState(false),
    [outside, setOutside] = useState<OutsideData | null>(null),
    [outsideError, setOutsideError] = useState("");
  const ofTheirOwn = !!session && !session.sample && !session.test;
  function openOutside() {
    if (!ofTheirOwn) {
      store.setNotice(
        "Make an account first. Then you can use Tend in Claude, Cursor and other AIs.",
      );
      return;
    }
    setThingOpen(null);
    setOutside(null);
    setOutsideError("");
    setOutsideOpen(true);
    void api<OutsideData>("/outside").then(setOutside, (e: Error) =>
      setOutsideError(e.message),
    );
  }
  async function askOutside<T extends OutsideData>(path: string, body: object) {
    setOutsideError("");
    try {
      const next = await api<T>(path, body);
      setOutside(next);
      return next;
    } catch (e) {
      setOutsideError((e as Error).message);
      return null;
    }
  }
  /** The agent whose window is open, or a new one. */
  const [agentOpen, setAgentOpen] = useState<AgentMode | "new" | null>(null);
  const agentsHalfDone = useRef<AgentDrafts>({});
  const agentDrafts = useRef<Partial<Record<AgentMode, string>>>({});
  // The owner's agents, and Together while Rey and Fin both exist. A removed
  // agent can't stay selected.
  // Without a model only Fin's local checks run; the rest say why.
  const agentChoices = useMemo(
    () =>
      agentOptions(data).map((option) =>
        data?.provider.configured || option.value === "fin"
          ? option
          : { ...option, unavailable: "Needs a model, not set up here" },
      ),
    [data?.agents, data?.provider.configured],
  );
  const currentAgent = agentChoices.find(
    (option) => option.value === agentMode,
  );
  useEffect(() => {
    if (data && !currentAgent && agentChoices.length)
      setAgentMode(agentChoices[0].value);
  }, [data, currentAgent, agentChoices]);
  async function saveAgent(draft: AgentDraft) {
    const { mine, open, ...agent } = draft;
    const next = await store.mutate(
      mine ? "/agents/mine" : "/agents",
      mine ? { agent, open } : { agent },
    );
    if (!next) return null;
    const saved =
      (next as { savedAgent?: { id: string } }).savedAgent?.id ?? null;
    store.setNotice(
      draft.id
        ? `Saved ${draft.name.trim()}.`
        : `${draft.name.trim()} is ready.`,
    );
    return saved;
  }
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [agentHistory, setAgentHistory] = useState<AgentRun[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [menuTarget, setMenuTarget] = useState<HTMLDivElement | null>(null);
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(
    null,
  );
  const [composerHeight, setComposerHeight] = useState(100);
  const [selected, setSelected] = useState<{
    of: string;
    sheet: string;
    range: string;
  } | null>(null);
  // A different workbook (a new upload, another project) starts where it
  // opens, never at the last one's selection.
  const workbookIdentity = `${data?.importedAt ?? ""}:${data?.importedOriginalId ?? ""}:${route.project ?? ""}:${route.independent ? "own" : "project"}:${route.report ?? ""}`;
  // Said of the workbook it was made in, and not cleared by hand: the grid
  // says it once, and whoever cleared it after that left a question about
  // nothing.
  const selectionScope = useMemo(
    () =>
      selected?.of === workbookIdentity
        ? { sheet: selected.sheet, range: selected.range }
        : null,
    [selected, workbookIdentity],
  );
  const sheetKeep = useRef(newKeep());
  const [requestedSheet, setRequestedSheet] = useState<{
    index: number;
    nonce: number;
    generation: number;
  } | null>(null);
  const sheetRequestSequence = useRef(0);
  const [submittedQuestion, setSubmittedQuestion] = useState<{
    runId: string;
    question: string;
  } | null>(null);
  const [sheetRecord, setSheetRecord] = useState<{
    row: ReviewRow;
    revision: number;
  } | null>(null);
  const [panel, setPanel] = useState<
      "fin" | "evidence" | "responsibility" | "runs"
    >("fin"),
    [panelOpen, setPanelOpen] = useState(
      // Fin sits beside the grid on wide screens; elsewhere it waits.
      () => innerWidth > 1050 && parseRoute(location.hash).view === "sheet",
    ),
    [mobileNav, setMobileNav] = useState(false),
    [navCollapsed, setNavCollapsed] = useState(() => {
      try {
        const kept = localStorage.getItem("tend:nav");
        if (kept) return kept !== "open";
        // Nothing kept, so this is a first look: the workbooks and the
        // agents are what the place is, and on a wide screen there is room
        // for them. A narrow one starts as the rail.
        return window.innerWidth < 1280;
      } catch {
        return true;
      }
    });
  const toggleNav = () =>
    setNavCollapsed((current) => {
      try {
        localStorage.setItem("tend:nav", current ? "open" : "rail");
      } catch {
        /* per-viewer convenience only */
      }
      return !current;
    });
  const [showSetup, setShowSetup] = useState(false),
    [showBinding, setShowBinding] = useState(false),
    [bindingProposal, setBindingProposal] = useState<BindingInput | null>(null),
    [importMode, setImportMode] = useState<"workbook" | "records" | null>(null),
    [showApproval, setShowApproval] = useState(false),
    [ack, setAck] = useState(false),
    [showGuide, setShowGuide] = useState(false);
  // The box that finds anything here, or asks.
  const [finding, setFinding] = useState(false);
  const [showCompatibility, setShowCompatibility] = useState(false);
  const [showCreate, setShowCreate] = useState(false),
    [newWorkbookName, setNewWorkbookName] = useState("Untitled workbook");
  const creatingWorkbook = useRef(false);
  const importAttempt = useRef<{
    file: File;
    type: string;
    period: string;
    revision: number;
    requestId: string;
  } | null>(null);
  const [printRequest, setPrintRequest] = useState<{
    revision: number;
    reportId?: string;
    project: string;
  } | null>(null);
  const [run, setRun] = useState<AgentRun | null>(null),
    [answer, setAnswer] = useState<ScopedAnswer | null>(null),
    [evidence, setEvidence] = useState<EvidenceDetails | null>(null),
    [evidenceLoading, setEvidenceLoading] = useState(false),
    [evidenceError, setEvidenceError] = useState(""),
    [evidenceAddress, setEvidenceAddress] = useState("");
  const [starting, setStarting] = useState(false);
  const startInFlight = useRef(false),
    cancelInFlight = useRef(false);
  const [record, setRecord] = useState<Exception | null>(null),
    [questionId, setQuestionId] = useState<string | null>(null),
    [questionAnswer, setQuestionAnswer] = useState("");
  const [pendingAction, setPendingAction] = useState<{
    execute: () => void;
    label: string;
  } | null>(null);
  const [editing, setEditing] = useState(false),
    editingRef = useRef(false),
    saveShortcut = useRef<() => void>(() => {});
  const editingChanged = useCallback((value: boolean) => {
    editingRef.current = value;
    setEditing(value);
  }, []);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (editingRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const key = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "s" &&
        !e.altKey &&
        !e.defaultPrevented
      ) {
        e.preventDefault();
        if (!document.querySelector("dialog[open]")) saveShortcut.current();
      }
    };
    addEventListener("beforeunload", unload);
    addEventListener("keydown", key);
    return () => {
      removeEventListener("beforeunload", unload);
      removeEventListener("keydown", key);
    };
  }, []);
  const [archiveId, setArchiveId] = useState<string | null>(null),
    [archive, setArchive] = useState<ArchivedContext | null>(null),
    [archiveError, setArchiveError] = useState("");
  useEffect(() => {
    if (!archiveId) return;
    let cancelled = false;
    setArchive(null);
    setArchiveError("");
    api<ArchivedContext>("/archives/" + archiveId + "/context")
      .then((value) => {
        if (!cancelled) setArchive(value);
      })
      .catch((e) => {
        if (!cancelled) setArchiveError((e as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [archiveId]);
  const routeRef = useRef(route),
    setupSeen = useRef(false),
    evidenceRequest = useRef(0);
  routeRef.current = route;
  useEffect(() => {
    if (!mobileViewport) setMobileNav(false);
  }, [mobileViewport]);
  useEffect(() => {
    if (overlayViewport) setPanelOpen(false);
  }, [overlayViewport]);
  const projectId = data?.projects.some((p) => p.id === route.project)
    ? route.project!
    : (data?.projects[0]?.id ?? "AC");
  const project = data?.projects.find((p) => p.id === projectId);
  const independent =
    (!!route.independent || !!data?.projectWorkbookHidden) &&
    !!data?.importedWorkbook;
  // Who else this is open to, and who of them has it open.
  const [{ people: folks, invites: links }, setFolks] = useState<Folks>({
    people: [],
    invites: [],
  });
  const [folksChanged, setFolksChanged] = useState(0);
  // Whether anybody else types in it has to be known before anybody types.
  const [folksKnown, setFolksKnown] = useState(false);
  const opened = !!data;
  useEffect(() => {
    if (opened)
      api<Folks>("/people")
        .then(setFolks, () => {})
        .finally(() => setFolksKnown(true));
  }, [opened, folksChanged]);
  /** An agent working for one of the others, and how far it is. */
  const [theirs, setTheirs] = useState<
    {
      id: string;
      agent: string;
      called: string;
      look?: AgentDef["avatar"];
      who: string;
      run: AgentRun | null;
    }[]
  >([]);
  const [here, setHere] = useState<Set<string>>(new Set());
  /** Somebody else reads along, or could once they use the link. */
  const togetherHere = folks.length > 1 || links.length > 0;
  /** The next question is for whoever asks it alone. It stays as it was put
   *  until it is put back, and the page says which it is. */
  const [onlyMe, setOnlyMe] = useState(false);
  // A workbook of one's own is kept as it is typed, alone or not: it goes the
  // way it goes when others are in it, and there is nothing to save. A cost
  // report is worked out again from its records, so that is saved by hand.
  // Once open it stays so until the page is opened again, so that the last of
  // the others leaving takes nothing from under anybody.
  const shared = useRef(false);
  shared.current ||= independent || folks.length > 1 || links.length > 0;
  const live = useLive(shared.current, {
    hello: () => {
      setTheirs([]);
      typing.book.current?.catchUp();
      void store.look();
    },
    lost: () => void store.look(),
    message: (message) => {
      if (message.type === "edit")
        typing.book.current?.hear(message.doc, message.edit);
      else if (message.type === "stuck") store.setError(message.says);
      else if (message.type === "moved") void store.look();
      else if (message.type === "people") {
        setFolksChanged((n) => n + 1);
        // Their agents come and go with them.
        void store.look(true);
      } else if (!message.running)
        // Some are done before anybody could have seen them begin, so what
        // it did stays up for a moment.
        setTimeout(
          () => setTheirs((now) => now.filter((one) => one.id !== message.id)),
          2500,
        );
      else {
        const { id, agent, called, name: who } = message;
        const look = message.avatar as AgentDef["avatar"] | undefined;
        setTheirs((now) =>
          now.some((one) => one.id === id)
            ? now
            : [...now, { id, agent, called, look, who, run: null }],
        );
        api<AgentRun>("/agent/runs/" + id).then(
          (run) =>
            setTheirs((now) =>
              now.map((one) =>
                one.id === id &&
                run.events.length >= (one.run?.events.length ?? 0)
                  ? { ...one, run }
                  : one,
              ),
            ),
          () => {},
        );
      }
    },
  });
  useEffect(() => {
    if (!live) return setHere(new Set());
    const told = () =>
      setHere((now) => {
        const next = new Set(live.others().map((one) => one.person));
        return next.size === now.size && [...next].every((id) => now.has(id))
          ? now
          : next;
      });
    told();
    return live.subscribe(told);
  }, [live]);
  // What was asked for and stands in the conversation, ready to be used.
  const conversation = useCards(
    `${placeNow() ? `${placeNow()}:` : ""}${independent ? "imported" : "project"}`,
  );
  const { add: addCard } = conversation;
  // Brought along by a link, or by whatever sent somebody here.
  useEffect(() => {
    if (!data || !route.card) return;
    const { card, ...here } = route;
    if (isWindow(card)) setThingOpen(card);
    else addCard(card);
    setRoute(here);
    routeRef.current = here;
    history.replaceState(null, "", routeHash(here));
  }, [data, route, addCard]);
  const [reveal, setReveal] = useState<{
    sheet: string;
    top: number;
    left: number;
    bottom: number;
    right: number;
    nonce: number;
  }>();
  const reportSummary = independent
    ? undefined
    : (data?.reports.find((r) => r.id === route.report) ??
      (!route.report
        ? data?.reports.find((r) => r.period === data.period)
        : undefined));
  const requestedReportId =
    route.view === "history" ? undefined : reportSummary?.id;
  const savedReport = useReport(requestedReportId),
    report = savedReport.report;
  const invalidReport =
    !!route.report && !independent && !!data && !reportSummary;
  const snapshotSelected = Boolean(requestedReportId) || invalidReport;
  // The same for everybody who has the same workbook in front of them.
  const book = independent
    ? `own:${data?.importedAt ?? ""}`
    : `project:${requestedReportId ?? ""}`;
  const inSheet = route.view === "sheet";
  useEffect(() => {
    live?.say(
      inSheet && selectionScope
        ? { book, ...selectionScope, typing: editing }
        : null,
    );
  }, [live, inSheet, selectionScope, book, editing]);
  const bytes = independent
    ? data?.importedWorkbook
    : requestedReportId
      ? (report?.workbook ?? null)
      : data?.workbook;
  /** Everybody types in it at once, and which copy of it this is. */
  const [joinedIn, setTogether] = useState(false),
    [fresh, setFresh] = useState(0),
    together = joinedIn && independent && live ? fresh : null;
  const saveNow = useRef<() => Promise<boolean>>(async () => false);
  const workbook = useWorkbook(
    bytes,
    !!data,
    independent
      ? 0
      : (data?.binding?.sheetIndex ??
          Math.max(
            0,
            data?.projects.findIndex((p) => p.id === projectId) ?? 0,
          )),
    independent ? data?.edits : undefined,
    together,
  );
  const typing = useLiveBook({
    model: together === null ? null : workbook.model,
    from: workbook.from,
    busy: () => sheetKeep.current.busy() || editingRef.current,
    bring: async () => {
      // Whatever is open in the sheet is finished first.
      for (;;) {
        const next = await api<WorkspaceData>("/state").catch(() => null);
        if (next && !sheetKeep.current.busy() && !editingRef.current) {
          store.accept(next);
          setFresh((n) => n + 1);
          return;
        }
        await new Promise((go) => setTimeout(go, next ? 150 : 2000));
      }
    },
    say: store.setError,
  });
  store.settled.current = typing.settled;
  // The workspace has more in it than this copy, so it asks for what came
  // meanwhile. Mostly that is on its way down the line already.
  const reached = independent ? data?.edits : undefined;
  useEffect(() => {
    const mine = typing.book.current;
    if (mine && reached?.doc === mine.doc && reached.seq > mine.at())
      mine.catchUp();
  }, [reached?.doc, reached?.seq, typing.book]);
  // What is not saved yet when others come in is saved, and from there on
  // everything goes by itself.
  const joining = useRef(false),
    refusedIn = useRef<number | null>(null);
  useEffect(() => {
    if (!live || !independent) return setTogether(false);
    if (joinedIn || !workbook.model || editing) return;
    if (!workbook.hasUnsaved()) return setTogether(true);
    if (!can(data, "editor") || joining.current || store.busy) return;
    // Refused once it would be again. What to do about it is on the screen.
    if (refusedIn.current === workbook.generation) return;
    joining.current = true;
    void saveNow.current().then((saved) => {
      joining.current = false;
      if (!saved) refusedIn.current = workbook.generation;
    });
  }, [
    live,
    independent,
    joinedIn,
    workbook.model,
    workbook.dirty,
    editing,
    store.busy,
    data,
  ]);
  // An empty workbook created inside Tend gets Fin's first-run card instead
  // of a blank grid. Emptiness is read from the live model, so the card leaves
  // as soon as the owner types or a starter is written.
  const [written, setWritten] = useState(0);
  const workbookEmpty = useMemo(() => {
    const model = workbook.model;
    if (!model) return false;
    try {
      return model
        .getWorksheetsProperties()
        .every((_sheet, index) => sheetExtent(model, index).populated === 0);
    } catch {
      return false;
    }
  }, [workbook.model, workbook.generation, workbook.dirty, written]);
  // Typed together, nothing about it is unsaved, so it has to be told.
  const { onWritten } = typing;
  useEffect(
    () =>
      workbookEmpty && together !== null
        ? onWritten(() => setWritten((n) => n + 1))
        : undefined,
    [workbookEmpty, together, onWritten],
  );
  const mappingWanted =
    !!data &&
    independent &&
    data.independentOrigin === "imported" &&
    !data.binding &&
    !snapshotSelected &&
    !report;
  useEffect(() => {
    if (!mappingWanted) {
      setMappingState(null);
      setMappingError("");
      return;
    }
    let live = true;
    setMappingLoading(true);
    api<{
      sheets: InspectedSheet[];
      sourceDigest?: string;
      map?: WorkbookMap;
      findings?: Finding[];
    } | null>("/workbook/inspect")
      .then((result) => {
        if (!live) return;
        if (!result?.sheets.length || !result.sourceDigest) {
          setMappingState(null);
          setMappingError("The workbook has no readable sheets yet.");
          return;
        }
        const digest = result.sourceDigest;
        setMappingError("");
        setMappingState((current) =>
          current && current.sourceDigest === digest
            ? current
            : {
                sourceDigest: digest,
                sheets: result.sheets,
                map: result.map,
                findings: result.findings ?? [],
                proposal: proposeBinding(result.sheets),
                note: "",
                said: [],
              },
        );
      })
      .catch((error: Error) => {
        if (live) setMappingError(error.message);
      })
      .finally(() => {
        if (live) setMappingLoading(false);
      });
    return () => {
      live = false;
    };
  }, [mappingWanted, data?.revision]);
  // Only a workbook whose headings read like a cost ledger, or one the
  // owner chose to set up that way, is offered the project-cost review.
  const costLike =
    !!mappingState &&
    (mappingState.costSetup === true ||
      mappingState.proposal.known.length >= 4);
  const mappingSummary = useMemo(
    () =>
      mappingState
        ? summarizeProposal(mappingState.proposal, mappingState.sheets)
        : null,
    [mappingState],
  );
  // News is said once, in a toast. That the workbook is saved is said beside
  // its name, so a toast for every save would only be noise.
  useEffect(() => {
    if (!store.notice || store.notice === "Workbook saved.") return;
    const [title, ...rest] = store.notice.split(/(?<=[.!?])\s+(?=[A-Z])/);
    toast({
      title: title.replace(/\.$/, ""),
      says: rest.join(" ") || undefined,
      about: { icon: "done" },
      same: store.notice,
    });
  }, [store.notice]);
  // "Remembered" with Undo whenever something you did or said is saved.
  // Each memory as it was last seen, by id: saying something Fin already
  // knows updates that memory in place rather than making another, and
  // that is just as much a save to confirm.
  const seenMemory = useRef<Map<string, string> | null>(null);
  // The note just saved, on the screen with its way back.
  const memoryNews = useRef<{ close: () => void } | null>(null);
  useEffect(() => {
    if (!data) return;
    const items = [...(data.memory ?? []), ...(data.youMemory ?? [])].filter(
      (item) => item.status !== "dismissed",
    );
    const stamp = (item: (typeof items)[number]) =>
      String(item.updatedAt ?? item.createdAt ?? "");
    if (!seenMemory.current) {
      seenMemory.current = new Map(items.map((item) => [item.id, stamp(item)]));
      return;
    }
    // The newest thing the owner said, when several arrive together (the
    // setup's accountable human and a note typed straight after).
    const fresh = items
      .filter(
        (item) =>
          item.author === "you" &&
          seenMemory.current!.get(item.id) !== stamp(item),
      )
      .sort((a, b) => stamp(b).localeCompare(stamp(a)))[0];
    items.forEach((item) => seenMemory.current!.set(item.id, stamp(item)));
    if (!fresh) return;
    memoryNews.current?.close();
    memoryNews.current = toast({
      title: `${agentLabel(data, "fin")} will remember`,
      says: fresh.text,
      about: { icon: "note" },
      undo: () => forgetNote.current(fresh.id),
    });
  }, [data?.memory, data?.youMemory]);
  // Undone from a toast, which outlives the render it was said in.
  const forgetNote = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    forgetNote.current = (id) => memoryAction(id, "forget");
  });
  const running = run?.status === "running",
    busy = store.busy || running || starting;
  const currentApproved = !!data?.reports.some((r) => r.period === data.period),
    historical = !!reportSummary && reportSummary.period !== data?.period,
    mayEdit = can(data, "editor"),
    mayAsk = can(data, "commenter"),
    owned = can(data, "owner"),
    canEdit =
      mayEdit &&
      folksKnown &&
      // An agent reads the sheet as it was asked about, and its answer keeps
      // while others go on typing.
      (together === null ? !busy : !store.busy) &&
      (independent || (!report && !currentApproved));
  const activePeriod = reportSummary?.period ?? data?.period ?? "2026-01";
  useEffect(() => {
    if (!printRequest) return;
    if (route.view !== "overview" || savedReport.error || invalidReport) {
      setPrintRequest(null);
      return;
    }
    if (savedReport.loading || !data) return;
    const matches =
      projectId === printRequest.project &&
      (printRequest.reportId
        ? report?.id === printRequest.reportId
        : !requestedReportId && data.revision === printRequest.revision);
    if (!matches) {
      setPrintRequest(null);
      store.setError(
        "The selected report changed before printing. Choose Print report again.",
      );
      return;
    }
    const frame = requestAnimationFrame(() => {
      setPrintRequest(null);
      window.print();
    });
    return () => cancelAnimationFrame(frame);
  }, [
    printRequest,
    route.view,
    savedReport.loading,
    savedReport.error,
    invalidReport,
    data,
    projectId,
    report,
    requestedReportId,
  ]);
  const commitRoute = useCallback((next: WorkspaceRoute, replace = false) => {
    const arrivingAtSheet =
      next.view === "sheet" && routeRef.current.view !== "sheet";
    setSheetRecord(null);
    setRoute(next);
    routeRef.current = next;
    if (replace) history.replaceState(null, "", routeHash(next));
    else history.pushState(null, "", routeHash(next));
    setMobileNav(false);
    // Fin sits beside the grid on wide screens; the desk and the other views
    // keep the thread closed until you ask.
    if (next.view !== "sheet") setPanelOpen(false);
    else if (arrivingAtSheet && innerWidth > 1050) setPanelOpen(true);
    setPanel((current) => (current === "evidence" ? "fin" : current));
    setEvidence(null);
    setEvidenceError("");
    evidenceRequest.current++;
  }, []);
  const guard = (execute: () => void, label = "continue") => {
    if (editingRef.current) {
      (document.activeElement as HTMLElement)?.blur();
      if (editingRef.current) {
        store.setError(
          "Finish or cancel the cell edit before you " + label + ".",
        );
        return false;
      }
    }
    if (workbook.hasUnsaved()) {
      setPendingAction({ execute, label });
      return false;
    }
    execute();
    return true;
  };
  store.unsaved.current = () => workbook.hasUnsaved() || !!editingRef.current;
  store.occupied.current = () =>
    sheetKeep.current.busy() ||
    editingRef.current ||
    workbook.hasUnsaved() ||
    running ||
    starting;
  const navigate = (next: WorkspaceRoute) =>
    guard(() => commitRoute(next), "change views");
  const previewRecord = (row: ReviewRow) =>
    guard(() => {
      // Save-and-continue may advance the version before this callback runs.
      // Re-resolve the exact source variant against the accepted state.
      const current = store.current.current;
      if (!current) return;
      const exception = row.exception
        ? current.review.exceptions.find(
            (item) => item.id === row.exception!.id,
          )
        : undefined;
      const candidates =
        row.category === "exceptions"
          ? exception
            ? [exception.record]
            : []
          : row.category === "duplicates"
            ? current.review.duplicates
            : current.review.accepted;
      const record = candidates.find((candidate) =>
        (
          Object.keys({ ...candidate, ...row.record }) as (keyof CostRecord)[]
        ).every((key) => candidate[key] === row.record[key]),
      );
      if (!record) {
        store.setNotice(
          "That source record changed. Select its current entry to inspect it.",
        );
        return;
      }
      setSheetRecord({
        row: { ...row, record, exception },
        revision: current.revision,
      });
    }, "inspect this record");
  const review = (filter: ReviewFilter = "ready") =>
    navigate({
      view: "review",
      project: projectId,
      report: route.report,
      independent,
      filter,
    });
  const createNewWorkbook = async (name: string) => {
    if (creatingWorkbook.current) return;
    creatingWorkbook.current = true;
    try {
      const next = await store.mutate("/workbook/create", { name });
      if (!next) return;
      sessionStorage.removeItem("tend:entry-intent");
      setShowCreate(false);
      setShowSetup(false);
      setAnswer(null);
      setRun(null);
      setPanel("fin");
      setPanelOpen(!overlayViewport);
      commitRoute({ view: "sheet", independent: true }, true);
      store.setNotice(
        "Workbook created. Start typing in a cell, or ask Fin about your sheet.",
      );
      await store.refreshResources();
    } catch (error) {
      store.setError((error as Error).message);
    } finally {
      creatingWorkbook.current = false;
    }
  };
  const openCreateWorkbook = () =>
    guard(() => {
      setMobileNav(false);
      if (!mayEdit) return notHere();
      if (session?.sample) {
        window.dispatchEvent(
          new CustomEvent("tend:auth", { detail: { intent: "create" } }),
        );
        return;
      }
      store.setError("");
      setNewWorkbookName("Untitled workbook");
      setShowCreate(true);
    }, "create a workbook");
  useEffect(() => {
    if (data && !setupSeen.current) {
      setupSeen.current = true;
      const intent = sessionStorage.getItem("tend:entry-intent");
      if (intent === "create") {
        void createNewWorkbook("Untitled workbook");
      } else if (intent === "import") {
        sessionStorage.removeItem("tend:entry-intent");
        setImportMode("workbook");
      } else if (!data.rules.confirmed && !data.importedWorkbook)
        setShowSetup(true);
    }
  }, [data]);
  // Agents act before being asked: when a confirmed project opens, or its
  // records or binding change, Fin checks the saved workbook on its own. One
  // check per saved version; ordinary cell edits do not trigger it.
  // A routine asked for from the sidebar, run by the chat when it shows.
  // Something to remember, begun elsewhere and written in the conversation.
  const [noteRequest, setNoteRequest] = useState(0);
  // Printing a sheet, asked for from the workbook's menu.
  const [sheetPrint, setSheetPrint] = useState(0);
  const [routineRequest, setRoutineRequest] = useState<{
    id: string;
    n: number;
  } | null>(null);
  const autoChecked = useRef<string | null>(null);
  const [historyReady, setHistoryReady] = useState(false);
  useEffect(() => {
    if (!data || independent || snapshotSelected) return;
    if (!data.rules.confirmed || data.paused) return;
    if (running || starting || busy) return;
    if (!historyReady || historyLoading) return;
    // The last moment the saved workbook changed in a way worth a check:
    // records imported, a binding confirmed, or the rules set up.
    const since = Math.max(
      Date.parse(data.lastImportAt ?? "") || 0,
      Date.parse(data.binding?.confirmedAt ?? "") || 0,
      Date.parse(data.rules.confirmedAt ?? "") || 0,
    );
    const key = String(since);
    if (autoChecked.current === key) return;
    // Any agent's run started after that moment counts as done, including
    // runs seeded or started elsewhere, and survives a page reload.
    const covers = (entry: AgentRun | null) =>
      !!entry &&
      entry.status !== "failed" &&
      entry.status !== "interrupted" &&
      (Date.parse(entry.created_at ?? "") || 0) >= since;
    if (covers(run) || agentHistory.some(covers)) {
      autoChecked.current = key;
      return;
    }
    if (workbook.hasUnsaved() || !mayEdit) return;
    autoChecked.current = key;
    void ask(AUTO_CHECK_QUESTION);
  }, [
    data?.revision,
    data?.lastImportAt,
    data?.binding?.confirmedAt,
    data?.rules.confirmed,
    independent,
    snapshotSelected,
    running,
    starting,
    busy,
    historyReady,
    historyLoading,
    agentHistory,
  ]);
  useEffect(() => {
    if (!location.hash)
      history.replaceState(null, "", routeHash(routeRef.current));
    const back = () => {
      const next = parseRoute(location.hash);
      if (editingRef.current) {
        (document.activeElement as HTMLElement)?.blur();
        if (editingRef.current) {
          history.replaceState(null, "", routeHash(routeRef.current));
          store.setError(
            "Finish or cancel the cell edit before you open that view.",
          );
          return;
        }
      }
      if (workbook.hasUnsaved()) {
        history.replaceState(null, "", routeHash(routeRef.current));
        setPendingAction({
          label: "open that view",
          execute: () => commitRoute(next, true),
        });
      } else {
        // Somewhere else, and not somewhere else behind a window.
        setThingOpen(null);
        setAgentOpen(null);
        setOutsideOpen(false);
        commitRoute(next, true);
      }
    };
    addEventListener("hashchange", back);
    return () => {
      removeEventListener("hashchange", back);
    };
  }, [workbook.dirty, commitRoute]);
  useEffect(() => {
    if (!data || run?.status === "running" || starting) return;
    let stopped = false;
    const target = independent ? "imported" : "project";
    setHistoryLoading(true);
    setHistoryError("");
    void Promise.all([
      api<AgentRun | null>(
        selectedRunId
          ? "/agent/runs/" + selectedRunId
          : `/agent/runs/latest?agent=${agentMode}&target=${target}`,
      ),
      api<AgentRun[]>(`/agent/runs?target=${target}`),
    ])
      .then(([value, history]) => {
        if (stopped) return;
        setAgentHistory(history);
        if (
          value &&
          ((value.target ?? "project") !== target ||
            (value.agent_id ?? "fin") !== agentMode)
        ) {
          setSelectedRunId(null);
          return;
        }
        setRun(value);
        setAnswer(
          value?.status === "completed" && value.output
            ? {
                ...value.output.answer,
                scopeRunId: value.id,
                scopeAgentId: value.agent_id ?? "fin",
                scopeReportId: null,
                scopeRevision: value.output.baseRevision,
                scopeWorkbook: value.target ?? "project",
              }
            : null,
        );
      })
      .catch((error: Error) => {
        if (!stopped) setHistoryError(error.message);
      })
      .finally(() => {
        if (!stopped) {
          setHistoryLoading(false);
          setHistoryReady(true);
        }
      });
    return () => {
      stopped = true;
    };
  }, [
    data?.revision,
    independent,
    agentMode,
    selectedRunId,
    run?.status,
    starting,
    historyRefresh,
  ]);
  useEffect(() => {
    if (!run || run.status !== "running") return;
    let stopped = false,
      timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api<AgentRun>("/agent/runs/" + run.id);
        if (stopped) return;
        if (next.status === "running") {
          setRun(next);
          timer = setTimeout(poll, 700);
          return;
        }
        if (next.status === "completed" && next.output) {
          const [value, proposals] = await Promise.all([
            api<WorkspaceData>("/state"),
            api<AgentProposal[]>("/proposals"),
          ]);
          if (stopped) return;
          store.accept(value);
          store.setProposals(proposals);
          setAnswer({
            ...next.output.answer,
            scopeRunId: next.id,
            scopeAgentId: next.agent_id ?? "fin",
            scopeReportId: null,
            scopeRevision: next.output.baseRevision,
            scopeWorkbook: next.target ?? next.output.target ?? "project",
          });
        } else
          store.setError(
            next.error ??
              "Fin stopped before completing the review. No business change was applied.",
          );
        setRun(next);
      } catch (e) {
        if (!stopped) {
          store.setError((e as Error).message);
          timer = setTimeout(poll, 2000);
        }
      }
    };
    timer = setTimeout(poll, 250);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [run?.id, run?.status]);
  async function save() {
    if (!workbook.model) return false;
    if (
      store.busy ||
      running ||
      (!independent && (currentApproved || historical))
    )
      return false;
    store.setError("");
    if (editingRef.current) {
      (document.activeElement as HTMLElement)?.blur();
      if (editingRef.current) {
        store.setError("Finish or cancel the cell edit before saving.");
        return false;
      }
    }
    if (together !== null) {
      store.setNotice("");
      await typing.settled();
      store.setNotice("Everything is saved as you go.");
      return true;
    }
    if (!workbook.hasUnsaved()) {
      store.setNotice("All changes are already saved.");
      return true;
    }
    const submitted = workbook.serialize();
    const value = await store.mutate(
      "/workbook/save",
      {
        bytes: submitted,
        independent,
        ...(independent && data?.edits
          ? { edits: { doc: data.edits.doc, seq: data.edits.seq } }
          : {}),
      },
      (next) => {
        const acknowledged = independent
          ? next.importedWorkbook
          : next.workbook;
        if (acknowledged === submitted) workbook.markSaved(submitted);
      },
    );
    if (!value) return false;
    workbook.markSaved();
    store.setNotice("Workbook saved. Every view uses this version.");
    return true;
  }
  saveShortcut.current = () => {
    void save();
  };
  saveNow.current = save;
  async function refresh() {
    if (await store.reload())
      store.setNotice("You’re viewing the latest saved version.");
  }
  async function loadFixture(period: string) {
    const value = await store.mutate("/fixtures/" + period);
    if (!value) return false;
    commitRoute({ view: "review", project: projectId, filter: "ready" });
    setAnswer(null);
    setRun(null);
    store.setNotice(
      month(period) +
        " records are ready for review. Approved rules were retained.",
    );
    return true;
  }
  async function upload(
    file: File,
    type: "workbook" | "records",
    period: string,
  ) {
    if (!data) return false;
    if (session?.sample) {
      store.setError("Create a private workspace before uploading files.");
      return false;
    }
    store.setBusy(true);
    store.setError("");
    try {
      if (
        !importAttempt.current ||
        importAttempt.current.file !== file ||
        importAttempt.current.type !== type ||
        importAttempt.current.period !== period
      )
        importAttempt.current = {
          file,
          type,
          period,
          revision: data.revision,
          requestId: crypto.randomUUID(),
        };
      const attempt = importAttempt.current;
      const r = await fetch("/api/import/" + type, {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Tend-Client": "local-ui",
          ...placeHeaders(),
          "X-Tend-Revision": String(attempt.revision),
          "X-Tend-Request-Id": attempt.requestId,
          "X-File-Name": encodeURIComponent(file.name),
          "X-Period": period,
        },
        body: file,
      });
      const value = await r.json();
      if (!r.ok) {
        if (value.code !== "IMPORT_RUNNING") importAttempt.current = null;
        throw new Error(value.error ?? "The file could not be imported.");
      }
      importAttempt.current = null;
      store.accept(value);
      await store.refreshResources();
      commitRoute({
        view: type === "workbook" ? "sheet" : "review",
        project: projectId,
        independent: type === "workbook",
      });
      setAnswer(null);
      setRun(null);
      const again = r.headers.get("X-Tend-Import-Replayed") === "true";
      const left = leftBehind((value as WorkspaceData).compatibility);
      if (type === "workbook" && !again)
        toast({
          title: "Your workbook is open",
          says: left.length
            ? left.length === 1
              ? left[0]
              : `${left.length} things stayed as they were in the file you brought.`
            : "The file you brought is kept as it was.",
          about: { icon: "file" },
          ...(left.length > 1
            ? {
                stays: 12_000,
                go: {
                  name: "See what",
                  go: () => setShowCompatibility(true),
                },
              }
            : {}),
        });
      else
        store.setNotice(
          again
            ? "That file is already here. Nothing was added twice."
            : "The records are in. Nothing is approved or paid until you say so.",
        );
      return true;
    } catch (e) {
      store.setError((e as Error).message);
      await store.refreshResources().catch(() => {});
      return false;
    } finally {
      store.setBusy(false);
    }
  }
  async function ask(
    question: string,
    picked: AgentMode = agentMode,
    document?: string,
    routine?: string,
    dashboard?: string,
    mentions?: string[],
  ) {
    if (!data) return false;
    // Called by name, that one answers, whoever is picked beside the box.
    const agent = routine
      ? picked
      : (calledIn(
          question,
          agentChoices,
          store.archives.map(
            (one) => one.name?.replace(/\.(xlsx|csv)$/i, "") ?? "",
          ),
        )?.value ?? picked);
    const priv = onlyMe && togetherHere && question !== AUTO_CHECK_QUESTION;
    if (priv && (agent === "dashboards" || dashboard)) {
      store.setError(
        "Dashboards are for everybody here. Turn off “Only me” beside the message to have one made.",
      );
      return false;
    }
    // Telling Fin something is not asking it anything, so it is saved
    // while an agent is working rather than waiting for it to finish.
    const remember = REMEMBER.exec(question.trim());
    // Asking for something that is here is not a question either, and
    // looking at it needn't wait for an agent.
    const asked = document || routine ? null : wantOf(question);
    if (
      !remember &&
      !(asked && isCard(asked)) &&
      (busy || startInFlight.current)
    )
      return false;
    if (remember) {
      const text = remember[1].trim().replace(/^./, (c) => c.toUpperCase());
      if (text.length < 3) return false;
      // The last save's confirmation goes as this one starts: it belongs
      // to what was said before, and leaving it up reads as this answer.
      memoryNews.current?.close();
      const next = await store.mutate("/memory", {
        text,
        workbook: independent ? "imported" : "project",
        // Kept about them alone, and used when they ask for themselves.
        ...(priv ? { private: true } : {}),
      });
      if (!next) return false;
      if (priv) store.setNotice("Remembered, for you alone.");
      setComposerText("");
      // Saved, not asked: no answer is coming.
      return "noted" as const;
    }
    if (asked && want(asked, question.trim())) {
      setComposerText("");
      return "noted" as const;
    }
    if (mappingState && mappingWanted && costLike) {
      // Explain it once, without a model: a sentence that names columns,
      // rows, the project or the baseline corrects the card instead of
      // going to Fin.
      const result = applyMappingNote(
        question,
        mappingState.proposal,
        mappingState.sheets,
      );
      if (result) {
        store.setError("");
        setMappingState({
          ...mappingState,
          proposal: result.proposal,
          note: `Updated from your note: ${result.applied.join(", ")}.`,
          said: [...mappingState.said, question.trim()].slice(-6),
        });
        scrollToMapping();
        return true;
      }
      // Anything else is an ordinary question for Fin.
    }
    if (firstRun && !data.provider.configured) {
      // Local-checks mode cannot interpret free text. Match a starter
      // deterministically, or say so instead of pretending.
      const matched = matchStarter(question);
      if (matched) {
        store.setError("");
        setStarterPreview(matched.id);
        if (!onHome) {
          setPanel("fin");
          setPanelOpen(true);
        }
        return true;
      }
      store.setError(
        "Fin can’t work from a description until a model is set up. Pick a starter below, or bring a file.",
      );
      return false;
    }
    if (workbook.hasUnsaved()) {
      setPendingAction({
        label: "ask " + agentLabel(data, agent),
        execute: () => {
          void ask(question, agent, document, routine, dashboard);
        },
      });
      return false;
    }
    if (snapshotSelected) {
      store.setError(
        "This is a preserved report. Start the next reporting period before requesting new work from Fin.",
      );
      return false;
    }
    store.setError("");
    // A question you ask opens the thread so the answer has somewhere to
    // land; Fin's own check on opening stays out of the way. On the chat
    // home the page is the thread.
    if (question !== AUTO_CHECK_QUESTION && !chatHome) {
      // Where an empty workbook starts there is no thread yet: it is beside
      // the sheet, where what it writes will be seen as well.
      if (onHome) navigate({ ...currentRoute, view: "sheet" });
      setPanel("fin");
      setPanelOpen(true);
    }
    startInFlight.current = true;
    setStarting(true);
    try {
      await typing.settled();
      const next = await api<{ id: string; status: string }>("/agent/runs", {
        revision: store.current.current?.revision ?? data.revision,
        question,
        selection:
          route.view === "sheet" && question !== AUTO_CHECK_QUESTION
            ? (selectionScope ?? undefined)
            : undefined,
        requestId: crypto.randomUUID(),
        target: independent ? "imported" : "project",
        agentId: agent,
        ...(document ? { document } : {}),
        ...(routine ? { routine } : {}),
        ...(dashboard ? { dashboard } : {}),
        ...(mentions?.length ? { mentions } : {}),
        ...(priv ? { private: true } : {}),
      });
      setSelectedRunId(null);
      setRun({
        ...next,
        events: [],
        target: independent ? "imported" : "project",
        agent_id: agent,
        question,
        private: priv,
        created_at: new Date().toISOString(),
      });
      setSubmittedQuestion({ runId: next.id, question });
      setComposerText((current) =>
        current.trim() === question.trim() ? "" : current,
      );
      return true;
    } catch (e) {
      store.setError((e as Error).message);
      return false;
    } finally {
      startInFlight.current = false;
      setStarting(false);
    }
  }
  async function cancel() {
    if (!run || cancelInFlight.current) return;
    cancelInFlight.current = true;
    try {
      await api("/agent/runs/" + run.id + "/cancel", {});
      const canonical = await api<AgentRun>("/agent/runs/" + run.id);
      setRun(canonical);
      if (canonical.status === "completed") await store.reload();
    } catch (e) {
      store.setError((e as Error).message);
    } finally {
      cancelInFlight.current = false;
    }
  }
  async function inspect(address: string) {
    if (invalidReport) {
      store.setError(
        "Open an available report before inspecting its evidence.",
      );
      return;
    }
    const id = ++evidenceRequest.current;
    setEvidenceAddress(address);
    setEvidence(null);
    setEvidenceError("");
    setEvidenceLoading(true);
    setPanel("evidence");
    setPanelOpen(true);
    try {
      const params = new URLSearchParams({ cell: address });
      if (requestedReportId) params.set("report", requestedReportId);
      if (independent) params.set("independent", "true");
      const result = await api<EvidenceDetails>("/evidence?" + params);
      if (id === evidenceRequest.current) setEvidence(result);
    } catch (e) {
      if (id === evidenceRequest.current)
        setEvidenceError((e as Error).message);
    } finally {
      if (id === evidenceRequest.current) setEvidenceLoading(false);
    }
  }
  /** A place from the chat: the sheet, at those cells, with the chat beside
   *  it. With no place, the sheet as it was. */
  function openPlace(place: Place | null) {
    if (place)
      setReveal({ sheet: place.sheet, ...bounds(place), nonce: Date.now() });
    navigate({ ...currentRoute, view: "sheet" });
    setPanel("fin");
    setPanelOpen(true);
  }
  /** To where somebody else is, with everything beside it as it was. */
  function goToSpot(at: Spot) {
    const cell = parseAddress(at.range.split(":")[0]);
    if (!cell) return;
    setReveal({
      sheet: at.sheet,
      top: cell.row,
      bottom: cell.row,
      left: cell.column,
      right: cell.column,
      nonce: Date.now(),
    });
    if (route.view !== "sheet") navigate({ ...currentRoute, view: "sheet" });
  }
  // Right-click actions from the sidebar.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sheetAction, setSheetAction] = useState<
    (SheetAction & { generation: number }) | null
  >(null);
  async function renameWorkbook(which: "project" | "imported", name: string) {
    const next = await store.mutate("/workbook/rename", {
      workbook: which,
      name,
    });
    if (next) store.setNotice(`Renamed to ${name}.`);
    return !!next;
  }
  function exportWorkbookOf(own: boolean) {
    guard(() => {
      const params = new URLSearchParams({
        revision: String(data!.revision),
      });
      if (own) params.set("independent", "true");
      void download("/api/export?" + params);
    }, "download the workbook");
  }
  /* Sheets belong to the grid (and its undo), so the sidebar asks it; from
     another view, the sheet opens first and the grid runs it on arrival. */
  function sheetFromSidebar(
    action: SheetAction["action"],
    index: number,
    name?: string,
  ) {
    if (route.view !== "sheet") navigate({ ...currentRoute, view: "sheet" });
    setSheetAction({
      action,
      index,
      name,
      nonce: Date.now(),
      generation: workbook.generation,
    });
  }
  async function deleteOwnWorkbook() {
    const name = data?.importedName ?? "The workbook";
    const next = await store.mutate("/workbook/remove");
    if (!next) return;
    setConfirmDelete(false);
    await store.refreshResources();
    commitRoute(
      next.importedWorkbook
        ? { view: "home", independent: true }
        : { view: "home", project: projectId },
      true,
    );
    store.setNotice(
      `Deleted ${name}. It's under Accounts & files if you need it back.`,
    );
  }
  function exportWorkbook() {
    if (invalidReport) {
      store.setError("This report is not available to export.");
      return;
    }
    guard(() => {
      const params = new URLSearchParams();
      if (requestedReportId) params.set("report", requestedReportId);
      else if (independent) params.set("independent", "true");
      if (!requestedReportId) params.set("revision", String(data!.revision));
      void download("/api/export" + (params.size ? "?" + params : ""));
    }, "export the workbook");
  }
  async function download(path: string) {
    store.setBusy(true);
    store.setError("");
    try {
      await typing.settled();
      const { name } = await downloadFile(path);
      store.setNotice(name + " is ready to download.");
    } catch (e) {
      store.setError((e as Error).message);
    } finally {
      store.setBusy(false);
    }
  }
  async function approve() {
    const value = await store.mutate("/approve", {
      acknowledgeExceptions: ack,
    });
    if (value) {
      setShowApproval(false);
      setAnswer(null);
      store.setNotice(
        month(value.period) +
          " report approved. Its sources and decisions are preserved.",
      );
    }
  }
  const openApproval = () =>
    guard(() => {
      setAck(false);
      setShowApproval(true);
    }, "approve the report");
  /** Said to somebody who asked for something only an editor can do. */
  const notHere = () =>
    store.setError(
      `Only somebody who can edit this workbook can do that. ${data?.access?.owner ?? "Its owner"} can let you, under Share.`,
    );
  const openImport = (mode: "workbook" | "records") =>
    guard(() => {
      if (!mayEdit) return notHere();
      if (mode === "records" && independent) {
        setBindingProposal(null);
        setShowBinding(true);
        store.setNotice(
          "Confirm this workbook’s meanings before adding its cost records.",
        );
        return;
      }
      setImportMode(mode);
    }, "import another file");
  /** Back to an earlier version of the owner's workbook. */
  async function restoreVersion(id: string) {
    if (workbook.hasUnsaved()) {
      store.setError("Save or discard your edits before going back.");
      return false;
    }
    const next = await store.mutate(`/versions/${id}/restore`);
    if (next) store.setNotice("The workbook is back as it was then.");
    return !!next;
  }
  /** What was just approved, with the way back while it is still news. */
  async function sayDone(title: string, says?: string) {
    const versions = await api<Version[]>("/versions").catch(() => []);
    const before = versions[1];
    toast({
      title,
      says,
      about: { icon: "done" },
      ...(before && versions[0].current
        ? { undo: () => void restoreVersion(before.id) }
        : {}),
    });
  }
  async function decision(id: string, approve: boolean) {
    const proposal = store.proposals.find((item) => item.id === id);
    const value = await store.mutate("/proposals/" + id + "/decision", {
      approve,
    });
    if (value) {
      store.setProposals(await api("/proposals"));
      const who = agentLabel(data, proposal?.agent_id ?? "fin");
      const cell =
        proposal?.kind === "cell" ? String(proposal.payload.cell ?? "") : "";
      if (
        proposal?.kind === "edits" ||
        proposal?.kind === "format" ||
        proposal?.kind === "structure" ||
        proposal?.kind === "summary" ||
        proposal?.kind === "tie_out" ||
        proposal?.kind === "validation" ||
        proposal?.kind === "cleanup"
      ) {
        if (approve && proposal.target === "imported")
          void sayDone(
            String(proposal.payload.title),
            `${who}'s work is in the workbook.`,
          );
        else
          store.setNotice(
            approve
              ? `Done: ${String(proposal.payload.title)}.`
              : `Nothing was changed. ${who} won't suggest that again.`,
          );
        return;
      }
      if (proposal?.kind === "workbook_copy") {
        store.setNotice(
          approve
            ? `${String(proposal.payload.name)} is ready. ${String(proposal.payload.from)} is kept in your workbooks.`
            : `No new version was made. ${who} won't suggest that one again.`,
        );
        // The new workbook comes with a fresh engine copy.
        if (approve) await store.refreshResources().catch(() => {});
        return;
      }
      store.setNotice(
        approve
          ? cell
            ? `${cell} now holds ${who}'s fix.`
            : "The proposed change was approved."
          : cell
            ? `${cell} is unchanged. ${who} won't suggest that again.`
            : "Proposal rejected. Business values were not changed.",
      );
    }
  }
  async function mapping(exception: Exception) {
    const known = Object.values(data!.rules.mappings).find(
      (m) => m.code === exception.record.code,
    );
    const value = await store.mutate("/mappings", {
      alias: exception.record.vendor,
      vendor: known?.vendor ?? exception.record.vendor,
      code: exception.record.code,
    });
    if (value)
      store.setNotice(
        "Vendor mapping confirmed. It will be remembered next month.",
      );
  }
  async function dashboard() {
    const current = currentFinAnswer(
      answer,
      store.current.current?.revision ?? -1,
      independent,
      snapshotSelected,
    );
    if (independent || busy || workbook.hasUnsaved() || !current?.dashboard)
      return;
    const value = await store.mutate("/dashboard", current.dashboard);
    if (value) {
      commitRoute({ view: "overview", project: projectId });
      store.setNotice("Overview updated from the same approved calculations.");
    }
  }
  async function signOut() {
    guard(() => {
      void (async () => {
        try {
          await typing.settled();
          const r = await fetch("/api/auth/sign-out", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
          });
          if (!r.ok) throw new Error("Sign out failed. Try again.");
          try {
            sessionStorage.setItem("tend:signed-out", "1");
          } catch {
            /* Only shows "You're signed out" on the next page. */
          }
          location.assign("/sign-in");
        } catch (e) {
          store.setError((e as Error).message);
        }
      })();
    }, "sign out");
  }
  const showFin = () => {
    setMobileNav(false);
    // On the chat home the conversation is the page: Ask goes to its box.
    if (onHome) {
      document
        .querySelector<HTMLTextAreaElement>(
          ".chat-composer textarea, .t-task-composer textarea",
        )
        ?.focus();
      return;
    }
    setPanel("fin");
    setPanelOpen(true);
    // Open already, it is still a request to ask something.
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLTextAreaElement>(
          ".t-context-panel .chat-composer textarea, .t-context-panel .t-task-composer textarea",
        )
        ?.focus({ preventScroll: true }),
    );
  };
  const changeAgent = (next: AgentMode) => {
    if (busy || next === agentMode) return;
    agentDrafts.current[agentMode] = composerText;
    setComposerText(agentDrafts.current[next] ?? "");
    setAgentMode(next);
    sessionStorage.setItem("tend:agent:" + session?.user.id, next);
    setSelectedRunId(null);
    setRun(null);
    setAnswer(null);
    setPanel("fin");
  };
  const error = store.error || workbook.error;
  if (!data)
    return (
      <main className="t-loading">
        <Brand />
        {store.loading ? (
          <p>Opening your workspace…</p>
        ) : (
          <>
            <p role="alert">{error || "The workspace is not available."}</p>
            <Button onClick={() => void store.reload()}>
              <RefreshCw size={14} />
              Retry connection
            </Button>
          </>
        )}
      </main>
    );
  const title = independent
    ? (data.importedName ?? "Untitled workbook")
    : (project?.name ?? "Project workbook");
  const firstRun =
    independent &&
    data.independentOrigin === "created" &&
    workbookEmpty &&
    !workbook.dirty &&
    !conversation.cards.length &&
    !report;
  // The owner's own workbook opens on its conversation: the page is the
  // chat, and opening the sheet moves the chat to the side. An empty new
  // workbook keeps its starters until something is in it; a cost ledger
  // keeps its setup card and review until it is set up and reviewed.
  // Every workbook the owner brings works through the conversation, a cost
  // report included: its setup is a card in it.
  const chatThread = !firstRun;
  const onHome = route.view === "home";
  const chatHome = onHome && chatThread;
  // Memory actions carry the workbook in front of the owner, so a note moved
  // out of "about you" lands on the right workbook.
  const memoryAction = (
    id: string,
    action: MemoryAction,
    options?: { text?: string; scope?: "you" | "workbook" },
  ) =>
    void store.mutate(`/memory/${id}`, {
      action,
      workbook: independent ? "imported" : "project",
      ...(options?.text ? { text: options.text } : {}),
      ...(options?.scope ? { scope: options.scope } : {}),
    });
  function rememberSomething() {
    setComposerText("Remember that ");
    // Said in the conversation, which is on Home or beside the sheet.
    if (route.view !== "sheet" && route.view !== "home")
      navigate({ ...currentRoute, view: "home" });
    else if (route.view === "sheet") showFin();
    setNoteRequest(Date.now());
  }
  function scrollToMapping() {
    showFin();
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>('[data-thread-card="mapping"]')
        ?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
  }
  function adjustMapping() {
    setBindingProposal(
      mappingState
        ? {
            ...mappingState.proposal.binding,
            sourceDigest: mappingState.sourceDigest,
          }
        : null,
    );
    setShowBinding(true);
  }
  async function confirmMapping() {
    if (!mappingState || !data) return;
    const binding = {
      ...mappingState.proposal.binding,
      sourceDigest: mappingState.sourceDigest,
    };
    const value = await store.mutate("/workbook/bind", {
      binding,
      sourceDigest: mappingState.sourceDigest,
      ...(mappingState.said.length
        ? { note: mappingState.said.join(" ") }
        : {}),
    });
    if (!value) return;
    setShowSetup(true);
    await store.refreshResources();
    commitRoute({ view: "sheet", project: value.projects[0].id });
    store.setNotice(
      "Workbook meanings confirmed. This is the baseline for the next reporting cycle.",
    );
  }
  async function writeStarter() {
    if (!starterPreview) return;
    const starter = findStarter(starterPreview);
    const next = await store.mutate("/workbook/starter", {
      starter: starterPreview,
    });
    if (!next) return;
    setStarterPreview(null);
    store.setNotice(
      `${starter?.label ?? "Starter"} written to the sheet. Replace the example values with yours; Fin reads what you keep.`,
    );
  }
  /** Brings something into the conversation: the one that is open beside
   *  what somebody is doing, or the page when none is. */
  function show(asked: CardWant, said = "") {
    setMobileNav(false);
    if (isWindow(asked)) {
      store.setError("");
      setThingOpen(asked);
      return;
    }
    setThingOpen(null);
    conversation.add(asked, said);
    if (route.view === "home") return;
    const beside =
      !overlayViewport &&
      (route.view === "sheet" || (panelOpen && panel === "fin"));
    if (beside) {
      setPanel("fin");
      setPanelOpen(true);
    } else
      navigate({
        ...currentRoute,
        view: "home",
        filter: undefined,
        tab: undefined,
        dashboard: undefined,
      });
  }
  function openAgent(id: AgentMode | "new") {
    store.setError("");
    setAgentOpen(id);
  }
  /** Does what was asked for. False when there is no such thing here, and
   *  then it was a question after all. */
  function want(asked: Want, said = ""): boolean {
    if (isCard(asked)) {
      // A cost report closes its months by approving them, on its own pages.
      if (!independent && ["money", "month", "versions"].includes(asked.kind))
        return false;
      show(asked, said);
      if (asked.kind === "agents" && asked.making) openAgent("new");
      return true;
    }
    switch (asked.kind) {
      case "bring":
        openImport("workbook");
        return true;
      case "new":
        openCreateWorkbook();
        return true;
      case "download":
        void exportWorkbook();
        return true;
      case "print":
        if (!independent || !workbook.model) return false;
        if (route.view !== "sheet")
          navigate({ ...currentRoute, view: "sheet" });
        setSheetPrint(Date.now());
        return true;
      case "outside":
        openOutside();
        return true;
      case "theme":
        wearTheme(asked.to);
        toast({
          title: asked.to === "dark" ? "Dark it is" : "Light it is",
          about: { icon: asked.to === "dark" ? "moon" : "done" },
          undo: () => wearTheme(asked.to === "dark" ? "light" : "dark"),
        });
        return true;
    }
  }
  const pending = data.review.accepted.filter(
    (r) => r.project === projectId,
  ).length;
  const reviewCount =
    independent || snapshotSelected || route.report
      ? 0
      : data.review.exceptions.filter(
          (e) =>
            e.status === "open" &&
            (e.record.project === projectId ||
              !data.projects.some((p) => p.id === e.record.project)),
        ).length + pending;
  const latestImport = store.receipts.find((receipt) =>
    independent
      ? receipt.type === "workbook" &&
        receipt.startedAt >=
          (data.independentCreatedAt ?? data.importedAt ?? "")
      : receipt.type === "records" && receipt.period === data.period,
  );
  const incompleteImport =
    !snapshotSelected && latestImport && latestImport.status !== "succeeded";
  const activeTarget = independent ? "imported" : "project";
  const visibleRun =
    !snapshotSelected &&
    (run?.target ?? "project") === activeTarget &&
    (run?.agent_id ?? "fin") === agentMode
      ? run
      : null;
  const visibleAnswer =
    !snapshotSelected &&
    (answer?.scopeWorkbook ?? "project") === activeTarget &&
    (answer?.scopeAgentId ?? "fin") === agentMode
      ? answer
      : null;
  // Where the agents actually looked, from the run's recorded tool events:
  // live while it runs, and kept beside its answer afterwards.
  // The run's proposals for the workbook in front of the owner: cell edits
  // on their own workbook, the cost review's proposals on the project.
  const threadProposals = store.proposals.filter(
    (proposal) =>
      (proposal.run_id === visibleRun?.id ||
        (!proposal.run_id && agentMode === "fin")) &&
      (independent
        ? proposal.kind === "cell" ||
          proposal.kind === "edits" ||
          proposal.kind === "format" ||
          proposal.kind === "structure" ||
          proposal.kind === "summary" ||
          proposal.kind === "tie_out" ||
          proposal.kind === "validation" ||
          proposal.kind === "cleanup" ||
          proposal.kind === "workbook_copy"
        : proposal.kind !== "cell" &&
          proposal.kind !== "edits" &&
          proposal.kind !== "format" &&
          proposal.kind !== "structure" &&
          proposal.kind !== "summary" &&
          proposal.kind !== "validation" &&
          proposal.kind !== "cleanup" &&
          proposal.kind !== "workbook_copy"),
  );
  const presence = presenceFromRun(
    visibleRun,
    visibleRun?.status === "running" || !!visibleAnswer,
    data?.agents,
  );
  for (const one of theirs)
    if (
      one.run &&
      (one.run.target ?? "project") === (independent ? "imported" : "project")
    )
      presence.unshift(
        ...presenceFromRun(one.run, true, [
          // One of somebody's own is not among the agents here.
          ...(one.look
            ? [
                {
                  id: one.agent,
                  name: one.called,
                  avatar: one.look,
                  can: { edit: true, sources: true },
                } as AgentDef,
              ]
            : []),
          ...(data?.agents ?? []),
        ]),
      );
  const currentRoute = { ...route, project: projectId, independent };
  // One banner slot above the content, by priority. The desk says all of
  // this in its brief, so it shows none.
  const banner =
    route.view === "home" || route.view === "dashboard"
      ? null
      : incompleteImport
        ? "import"
        : !data.rules.confirmed && !independent
          ? "setup"
          : independent && costLike
            ? "independent"
            : historical
              ? "historical"
              : null;
  const controlsDisabled = busy || store.loading;
  const selectionLabel =
    route.view === "sheet" && selectionScope
      ? selectionScope.sheet + "!" + selectionScope.range
      : undefined;
  const openChanges = () => {
    setPanel("fin");
    setPanelOpen(true);
    requestAnimationFrame(() =>
      document
        .querySelector('[data-thread-card="changes"]')
        ?.scrollIntoView({ block: "start" }),
    );
  };
  const draftPrompt = (text: string) => {
    setComposerText(text);
    setPanel("fin");
    setPanelOpen(true);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLTextAreaElement>(
          ".t-task-composer textarea:not(:disabled)",
        )
        ?.focus(),
    );
  };
  const sidebar = (
    <WorkbenchSidebar
      data={data}
      route={route}
      projectId={projectId}
      independent={independent}
      reviewCount={reviewCount}
      needing={store.books.needing}
      onSettings={() => show({ kind: "settings" })}
      costRules={costLike}
      onFind={() => setFinding(true)}
      running={running}
      account={{
        name: session?.user.name ?? "Your workspace",
        sample: !!session?.sample,
        test: !!session?.test,
      }}
      mobile={mobileViewport}
      collapsed={navCollapsed && !mobileViewport}
      onToggleCollapsed={toggleNav}
      sheets={(workbook.model?.getWorksheetsProperties() ?? [])
        .map((sheet, index) => ({
          name: sheet.name,
          index,
          state: sheet.state,
        }))
        .filter((sheet) => sheet.state.toLowerCase() === "visible")}
      activeSheet={workbook.model?.getSelectedSheet()}
      onSelectSheet={(index) => {
        const select = () => {
          setRequestedSheet({
            index,
            nonce: ++sheetRequestSequence.current,
            generation: workbook.generation,
          });
          if (routeRef.current.view !== "sheet")
            commitRoute({ ...routeRef.current, view: "sheet" });
          setMobileNav(false);
        };
        if (routeRef.current.view === "sheet") select();
        else guard(select, "open this worksheet");
      }}
      onClose={() => setMobileNav(false)}
      onNavigate={navigate}
      onOpenWorkbook={mayEdit ? () => openImport("workbook") : undefined}
      onCreateWorkbook={mayEdit ? openCreateWorkbook : undefined}
      onAddRecords={() => openImport("records")}
      onRules={() =>
        guard(() => {
          if (independent) {
            setBindingProposal(null);
            setShowBinding(true);
          } else setShowSetup(true);
          setMobileNav(false);
        }, "manage workbook rules")
      }
      onGuide={() => {
        setShowGuide(true);
        setMobileNav(false);
      }}
      onSignOut={() => void signOut()}
      places={
        session?.workspaces?.length
          ? [
              { id: null, name: "My own workspace", here: !placeNow() },
              ...session.workspaces.map((one) => ({
                id: one.id,
                name: whose(one.owner),
                here: one.id === placeNow(),
              })),
            ]
          : []
      }
      onPlace={(id) => guard(() => goTo(id), "open another workspace")}
      onPrivateWorkspace={() =>
        guard(
          () => window.dispatchEvent(new Event("tend:auth")),
          "open a private workspace",
        )
      }
      onRenameWorkbook={owned ? renameWorkbook : undefined}
      onExportWorkbook={mayEdit ? exportWorkbookOf : undefined}
      originals={{
        project: !!data.workbookOriginalId,
        imported: !!data.importedOriginalId,
      }}
      onDownloadOriginal={(own) => {
        const id = own ? data.importedOriginalId : data.workbookOriginalId;
        if (id) void download(`/api/originals/${id}`);
      }}
      onDeleteWorkbook={
        data.importedWorkbook && !session?.sample && owned
          ? () => guard(() => setConfirmDelete(true), "delete this workbook")
          : undefined
      }
      onSheetAction={sheetFromSidebar}
      canEditSheets={canEdit}
      dashboards={(data.dashboards ?? [])
        .slice()
        .reverse()
        .map((d) => ({ id: d.id, title: d.title }))}
      activeDashboard={route.view === "dashboard" ? route.dashboard : undefined}
      onOpenDashboard={(id) =>
        navigate({
          ...currentRoute,
          independent: true,
          view: "dashboard",
          dashboard: id,
        })
      }
      onRenameDashboard={async (id, title) => {
        const next = await store.mutate(`/dashboards/${id}/rename`, { title });
        return !!next;
      }}
      onDeleteDashboard={async (id) => {
        const title = data.dashboards?.find((d) => d.id === id)?.title;
        const next = await store.mutate(`/dashboards/${id}/remove`);
        if (!next) return;
        store.setNotice(
          `Removed ${title ?? "the dashboard"}. Benji can build it again any time.`,
        );
        if (route.view === "dashboard" && route.dashboard === id)
          navigate({ ...currentRoute, view: "home" });
      }}
      routines={(data.routines ?? [])
        .filter((r) => r.target === "imported")
        .map((r) => ({ id: r.id, title: r.title, due: isDue(r) }))}
      onRunRoutine={(id) => {
        // The conversation runs it, on the chat home.
        navigate({ ...currentRoute, independent: true, view: "home" });
        setRoutineRequest({ id, n: Date.now() });
      }}
      onRenameRoutine={async (id, title) => {
        const next = await store.mutate(`/routines/${id}/update`, { title });
        return !!next;
      }}
      onDeleteRoutine={async (id) => {
        const title = data.routines?.find((r) => r.id === id)?.title;
        const next = await store.mutate(`/routines/${id}/remove`);
        if (next) store.setNotice(`Removed the routine ${title ?? ""}.`);
      }}
    />
  );
  const bindingFromCurrentAnswer = () => {
    const current = currentFinAnswer(
      visibleAnswer,
      store.current.current?.revision ?? -1,
      independent,
      snapshotSelected,
    );
    setBindingProposal(independent ? (current?.workbookMapping ?? null) : null);
    setShowBinding(true);
  };
  const bookSheets = workbook.model?.getWorksheetsProperties() ?? [];
  const place = (
    id: string,
    name: string,
    icon: Findable["icon"],
    next: Partial<WorkspaceRoute> & Pick<WorkspaceRoute, "view">,
    words = "",
  ): Findable => ({
    id: `place:${id}`,
    kind: "place",
    name,
    icon,
    words,
    go: () =>
      navigate({ ...currentRoute, filter: undefined, tab: undefined, ...next }),
  });
  /** Something that opens in the conversation, wherever that is just now. */
  const thing = (
    id: string,
    name: string,
    icon: Findable["icon"],
    asked: CardWant,
    words: string,
  ): Findable => ({
    id: `place:${id}`,
    kind: "place",
    name,
    icon,
    words,
    go: () => show(asked),
  });
  const findable: Findable[] = [
    place("home", "Home", "chat", { view: "home" }, "chat ask conversation"),
    place("sheet", "Sheet", "sheet", { view: "sheet" }, "workbook grid cells"),
    ...(independent
      ? [
          thing(
            "money",
            "Sort out payments",
            "question",
            { kind: "money" },
            "bank deposits unknown reconcile money came in",
          ),
          thing(
            "month",
            "Sign off a month (for accountants)",
            "guard",
            { kind: "month" },
            "month end close tie out books lock",
          ),
          thing(
            "history",
            "Go back to an earlier version",
            "history",
            { kind: "versions" },
            "versions history undo restore work record activity what changed",
          ),
        ]
      : [
          place("overview", "Overview", "chart", { view: "overview" }),
          place("review", "Monthly review", "list", { view: "review" }),
          place(
            "history",
            "History",
            "history",
            { view: "history", tab: "reports" },
            "approved reports months activity",
          ),
        ]),
    thing(
      "files",
      "Accounts & files",
      "link",
      { kind: "accounts" },
      "connect stripe square quickbooks bank imports originals uploads",
    ),
    thing(
      "agents",
      "Your agents",
      "agent",
      { kind: "agents" },
      "fin rey benji new agent",
    ),
    thing(
      "memory",
      "What the agents remember",
      "note",
      { kind: "memory" },
      "memory notes",
    ),
    ...(ofTheirOwn
      ? [
          {
            ...thing(
              "outside",
              "Use Tend in your AI",
              "link",
              { kind: "settings" },
              "claude chatgpt cursor codex copilot vs code mcp connect",
            ),
            go: openOutside,
          },
        ]
      : []),
    thing(
      "settings",
      "Settings",
      "tune",
      { kind: "settings" },
      "dark theme password name delete export account privacy",
    ),
    ...bookSheets
      .filter((sheet) => sheet.state.toLowerCase() === "visible")
      .map((sheet) => ({
        id: `sheet:${sheet.name}`,
        kind: "sheet" as const,
        name: sheet.name,
        note: title,
        icon: "sheet" as const,
        go: () => openPlace({ sheet: sheet.name, ref: "A1", kind: "cell" }),
      })),
    ...(independent ? (data.dashboards ?? []) : []).map((board) => ({
      id: `board:${board.id}`,
      kind: "board" as const,
      name: board.title,
      note: board.subtitle,
      icon: "chart" as const,
      go: () =>
        navigate({ ...currentRoute, view: "dashboard", dashboard: board.id }),
    })),
    ...(independent ? (data.routines ?? []) : [])
      .filter((routine) => routine.target === "imported")
      .map((routine) => ({
        id: `routine:${routine.id}`,
        kind: "routine" as const,
        name: routine.title,
        note: routine.question,
        icon: "again" as const,
        go: () => {
          navigate({ ...currentRoute, view: "home" });
          setRoutineRequest({ id: routine.id, n: Date.now() });
        },
      })),
    ...store.archives.map((archive) => ({
      id: `book:${archive.id}`,
      kind: "book" as const,
      name: archive.name.replace(/\.(xlsx|csv)$/i, ""),
      note: archive.created_at
        ? `Put away ${new Date(archive.created_at).toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric" })}`
        : "Put away",
      icon: "archive" as const,
      go: () => setArchiveId(archive.id),
    })),
    ...(data.closes ?? []).map((close) => ({
      id: `month:${close.period}`,
      kind: "month" as const,
      name: month(close.period),
      note: `Signed off by ${close.by}`,
      icon: "calendar" as const,
      go: () =>
        navigate({
          view: "home",
          independent: true,
          card: { kind: "month", period: close.period },
        }),
    })),
    ...agentChoices
      .filter((choice) => !choice.unavailable)
      .map((choice) => ({
        id: `agent:${choice.value}`,
        kind: "agent" as const,
        name: `Ask ${choice.label}`,
        note: choice.def?.title,
        icon: "agent" as const,
        go: () => {
          changeAgent(choice.value);
          showFin();
        },
      })),
    {
      id: "do:new",
      kind: "do",
      name: "New workbook",
      icon: "add",
      words: "create start blank empty",
      go: openCreateWorkbook,
    },
    {
      id: "do:import",
      kind: "do",
      name: "Bring in a file",
      icon: "upload",
      words: "import excel xlsx csv open",
      go: () => openImport("workbook"),
    },
    ...(independent
      ? [
          {
            id: "do:statement",
            kind: "do" as const,
            name: "Bring in a bank statement",
            icon: "guard" as const,
            words: "ofx qfx qbo bank reconcile",
            go: () => openImport("workbook"),
          },
        ]
      : []),
    {
      id: "do:export",
      kind: "do",
      name: "Download this workbook",
      icon: "download",
      words: "export excel xlsx save copy",
      go: exportWorkbook,
    },
    {
      id: "do:remember",
      kind: "do",
      name: "Tell the agents something to remember",
      icon: "note",
      words: "remember memory note",
      go: rememberSomething,
    },
  ];
  const finCallbacks = {
    onReview: review,
    onRules: () => guard(() => setShowSetup(true), "manage rules"),
    onInspect: (address: string) => void inspect(address),
    onCancel: () => void cancel(),
    onDecision: (id: string, approved: boolean) => void decision(id, approved),
    onDashboard: () => void dashboard(),
    onBinding: bindingFromCurrentAnswer,
  };
  const threadState = snapshotSelected
    ? "Kept as approved"
    : running
      ? "Working"
      : data.paused
        ? "Paused"
        : data.provider.configured
          ? "Configured"
          : "Local checks";
  const changesCard = independent ? null : report ? (
    <section
      className="t-thread-card"
      data-thread-card="changes"
      aria-label="Preserved review"
    >
      <Button size="small" onClick={() => review("ready")}>
        Open preserved review
        <ArrowRight size={14} />
      </Button>
      {!historical && (
        <ApprovedNextPeriod
          period={data.period}
          busy={busy}
          onAddRecords={() => openImport("records")}
        />
      )}
    </section>
  ) : (
    <section
      className="t-thread-card t-thread-changes-card"
      data-thread-card="changes"
      aria-label="This month's review"
    >
      <div className="t-thread-card-heading">
        <span>Monthly review</span>
        <h3>{month(activePeriod)}</h3>
      </div>
      <WorkbookUpdates
        data={data}
        projectId={projectId}
        busy={busy}
        onReview={review}
        onSelect={previewRecord}
      />
      <div className="t-workbench-review-actions">
        <Button
          size="small"
          onClick={() => openImport("records")}
          disabled={busy}
        >
          <Plus size={14} />
          Add records
        </Button>
        <Button
          size="small"
          variant="primary"
          onClick={openApproval}
          disabled={busy || !data.rules.confirmed}
        >
          Review approval
          <ArrowRight size={14} />
        </Button>
      </div>
      <p className="t-workbench-review-note">
        <ShieldCheck size={14} />
        Only you can approve. Held records stay out of the totals.
      </p>
    </section>
  );
  // One conversation for every workbook: the owner's own, or the cost
  // report's project, with where the month stands above it.
  const chatTarget: "imported" | "project" = independent
    ? "imported"
    : "project";
  const projectBrief = (variant: "card" | "strip") =>
    independent ? null : (
      <ProjectStatus
        variant={variant}
        data={data}
        projectId={projectId}
        independent={false}
        report={report}
        run={visibleRun}
        running={running}
        starting={starting}
        pendingProposals={
          store.proposals.filter(
            (p) => p.status === "pending" && p.target === "project",
          ).length
        }
        mapping={null}
        firstRun={false}
        onReview={review}
        onChanges={openChanges}
        onSetup={() => setShowSetup(true)}
        onConfirmMeanings={() => {
          setBindingProposal(null);
          setShowBinding(true);
        }}
        onStartWorkbook={() => undefined}
        onAddRecords={() => openImport("records")}
        onOpenMemory={() => show({ kind: "memory" })}
      />
    );
  /** What stands in the conversation because it was asked for. */
  const ownerCalled = data.access?.owner ?? "the owner";
  const onlyEditors = (
    <p className="tend-quiet">
      Only somebody who can edit this workbook can do this. {ownerCalled} can
      let you, under Share.
    </p>
  );
  const cardBody = (card: Card): ReactNode => {
    const { want } = card;
    switch (want.kind) {
      case "money":
        if (!mayEdit) return onlyEditors;
        return (
          <MoneyQuestions
            revision={data.revision}
            onChanged={() =>
              store
                .reload()
                .catch((error: Error) => store.setError(error.message))
            }
            onOpen={(sheet, row) =>
              openPlace({ sheet, ref: `A${row}`, kind: "cell" } as Place)
            }
            onBring={() => openImport("workbook")}
          />
        );
      case "month":
        return (
          <MonthEnd
            onlyFor={owned ? null : ownerCalled}
            revision={data.revision}
            period={want.period}
            bank={store.books.bank}
            onPeriod={(period) =>
              conversation.turn(card.id, { kind: "month", period })
            }
            onChanged={() =>
              // Signing or deciding writes to the workbook, so the
              // version everything else holds has moved.
              void store
                .reload()
                .catch((error: Error) => store.setError(error.message))
            }
            onOpenSheet={(sheet) =>
              openPlace({ sheet, ref: "A1", kind: "cell" } as Place)
            }
            onOpenCell={(address) =>
              openPlace(
                placeOf(
                  address,
                  workbook.model
                    ?.getWorksheetsProperties()
                    .map((sheet) => sheet.name) ?? [],
                ),
              )
            }
            onBringStatement={() => openImport("workbook")}
            onOpenAccounts={() => show({ kind: "accounts" })}
          />
        );
      case "versions":
        return (
          <HistoryView
            data={data}
            projectId={projectId}
            reportId={route.report}
            originals={store.originals}
            archives={store.archives}
            receipts={store.receipts}
            onArrived={() => void store.look()}
            onRefreshImports={() =>
              void store
                .refreshResources()
                .catch((error: Error) => store.setError(error.message))
            }
            own={independent}
            workbookName={title}
            onDeleteFile={async (id) => {
              const next = await store.mutate(`/originals/${id}/remove`);
              await store.refreshResources();
              return !!next;
            }}
            onDeleteArchive={async (id) => {
              const next = await store.mutate(`/archives/${id}/remove`);
              if (next) await store.refreshResources();
              return !!next;
            }}
            onRestoreVersion={restoreVersion}
            onOpenPlace={openPlace}
            busy={busy}
            initialTab="versions"
            onOpenArchive={(id) => {
              store.setError("");
              setArchiveId(id);
            }}
            onOpenReport={(id) =>
              navigate({
                view: "overview",
                project: projectId,
                report: id,
              })
            }
            onInspect={(address) => void inspect(address)}
          />
        );
      case "accounts":
        return (
          <HistoryView
            data={data}
            projectId={projectId}
            reportId={route.report}
            originals={store.originals}
            archives={store.archives}
            receipts={store.receipts}
            onArrived={() => void store.look()}
            onRefreshImports={() =>
              void store
                .refreshResources()
                .catch((error: Error) => store.setError(error.message))
            }
            own={independent}
            workbookName={title}
            onDeleteFile={async (id) => {
              const next = await store.mutate(`/originals/${id}/remove`);
              await store.refreshResources();
              return !!next;
            }}
            onDeleteArchive={async (id) => {
              const next = await store.mutate(`/archives/${id}/remove`);
              if (next) await store.refreshResources();
              return !!next;
            }}
            onRestoreVersion={restoreVersion}
            onOpenPlace={(place) => {
              setThingOpen(null);
              openPlace(place);
            }}
            busy={busy}
            initialTab="sources"
            onOpenArchive={(id) => {
              setThingOpen(null);
              store.setError("");
              setArchiveId(id);
            }}
            onOpenReport={(id) => {
              setThingOpen(null);
              navigate({
                view: "overview",
                project: projectId,
                report: id,
              });
            }}
            onInspect={(address) => {
              setThingOpen(null);
              void inspect(address);
            }}
          />
        );
      case "agents":
        return (
          <AgentsView
            data={data}
            onlyFor={owned ? null : ownerCalled}
            others={folks.length > 1}
            sample={!!data.access?.sample}
            onOpen={openAgent}
            onOpenMemory={() => show({ kind: "memory" })}
          />
        );
      case "memory":
        return (
          <MemoryView
            data={data}
            workbook={independent ? "imported" : "project"}
            workbookName={
              independent
                ? (data.importedName ?? "this workbook")
                : (project?.name ?? "this project")
            }
            busy={busy}
            onMemory={memoryAction}
            onToggle={(enabled) =>
              void store.mutate("/memory-settings", { enabled })
            }
            onRemember={rememberSomething}
          />
        );
      case "people":
        return (
          <PeopleView
            sample={!!data.access?.sample}
            owned={owned}
            owner={data.access?.owner ?? null}
            here={here}
            changed={folksChanged}
            onFolks={setFolks}
            onLeft={() => goTo(null)}
            onPrivateWorkspace={() =>
              guard(
                () => window.dispatchEvent(new Event("tend:auth")),
                "open a private workspace",
              )
            }
          />
        );
      case "settings":
        return (
          <SettingsView
            session={session}
            data={data}
            onRenamed={() => location.reload()}
            onMemory={(enabled) =>
              void store.mutate("/memory-settings", { enabled })
            }
            onOpenMemory={() => show({ kind: "memory" })}
            onOpenAgents={() => show({ kind: "agents" })}
            onOpenOutside={ofTheirOwn ? openOutside : undefined}
            onPause={(paused) => void store.mutate("/agent/pause", { paused })}
            onExport={async () => {
              try {
                const { missed } = await downloadFile(
                  "/api/workspace/export",
                  "Everything from Tend.zip",
                );
                if (missed)
                  toast({
                    title: "Downloaded, but not everything is in it",
                    says: `${missed} ${missed === 1 ? "thing" : "things"} could not be written. “Read me first” in the file says which, and why.`,
                    about: { icon: "download" },
                    stays: false,
                  });
                return true;
              } catch (e) {
                store.setError((e as Error).message);
                return false;
              }
            }}
            onDeleteContent={async () => {
              try {
                await api("/workspace/delete", {
                  confirmation: "DELETE WORKSPACE",
                });
                location.hash = "";
                location.reload();
                return true;
              } catch (e) {
                store.setError((e as Error).message);
                return false;
              }
            }}
            onDeleted={() => location.assign("/sign-up")}
            onPrivateWorkspace={() =>
              guard(
                () => window.dispatchEvent(new Event("tend:auth")),
                "open a private workspace",
              )
            }
          />
        );
    }
  };
  const chatSurface = (variant: "page" | "side") => (
    <ChatHome
      variant={variant}
      target={chatTarget}
      workbooks={
        independent
          ? store.archives
              .filter((archive) => archive.name)
              .map((archive) => ({
                id: archive.id,
                name: archive.name.replace(/\.(xlsx|csv)$/i, ""),
              }))
          : undefined
      }
      title={
        independent
          ? undefined
          : (data.projects.find((p) => p.id === projectId)?.name ??
            "This cost report")
      }
      brief={projectBrief("card")}
      strip={projectBrief("strip")}
      readOnly={
        snapshotSelected
          ? "This is a preserved report. Start the next period to ask about it."
          : !mayAsk
            ? `You can look here but not ask. ${data.access?.owner ?? "The owner"} can let you, under Share.`
            : null
      }
      onDashboard={independent ? undefined : () => void dashboard()}
      focusRun={selectedRunId}
      selection={selectionLabel}
      dashboardInView={route.view === "dashboard" ? route.dashboard : undefined}
      data={data}
      model={workbook.model}
      agentMode={agentMode}
      agents={agentChoices}
      run={run && (run.target ?? "project") === chatTarget ? run : null}
      starting={starting}
      busy={busy || workbook.dirty}
      proposals={store.proposals.filter(
        (proposal) => proposal.target === chatTarget,
      )}
      onAsk={ask}
      draft={chatDraft}
      onlyMe={
        togetherHere && mayAsk
          ? {
              on: onlyMe,
              set: setOnlyMe,
            }
          : undefined
      }
      onCancel={() => void cancel()}
      onAgentChange={changeAgent}
      onNewAgent={() => openAgent("new")}
      onOpen={openPlace}
      onOpenDashboard={(id) =>
        navigate({ ...currentRoute, view: "dashboard", dashboard: id })
      }
      onDecision={(id, approved) => void decision(id, approved)}
      onImport={() => openImport(independent ? "workbook" : "records")}
      onPutBack={independent ? restoreVersion : undefined}
      onSaveRoutine={async (draft) => {
        const next = await store.mutate("/routines", {
          ...draft,
          target: chatTarget,
        });
        if (next)
          store.setNotice(
            `Saved ${draft.title}. It waits on the chat home${draft.monthly ? " and is marked due each month until it runs" : ""}.`,
          );
        return !!next;
      }}
      routineRequest={routineRequest}
      noteRequest={noteRequest}
      setup={
        !independent ? (
          route.view === "home" ? null : (
            changesCard
          )
        ) : mappingWanted && costLike && mappingState ? (
          <CostSetupCard
            agentName={agentLabel(data, "fin")}
            summary={mappingSummary}
            loading={mappingLoading}
            error={mappingError}
            note={mappingState.note}
            busy={busy || workbook.dirty}
            onConfirm={() => void confirmMapping()}
            onAdjust={adjustMapping}
          />
        ) : null
      }
      onReviewMapping={bindingFromCurrentAnswer}
      onDownloadOriginal={
        data.importedOriginalId
          ? () => void download(`/api/originals/${data.importedOriginalId}`)
          : undefined
      }
      cards={conversation.cards}
      renderCard={cardBody}
      onCloseCard={conversation.remove}
      onWant={(asked) => want(asked)}
    />
  );
  const starter = starterPreview ? findStarter(starterPreview) : undefined;
  const startProps: StartProps = {
    starters: STARTERS.map(({ id, label, description }) => ({
      id,
      label,
      description,
    })),
    preview: starter ?? null,
    onPreview: setStarterPreview,
    onDismissPreview: () => setStarterPreview(null),
    onWrite: () => void writeStarter(),
    onImport: () => openImport("workbook"),
    onConnect: can(data, "owner")
      ? () => void want({ kind: "accounts" })
      : undefined,
  };
  const context = (
    <aside className="t-context-panel" aria-label="Context panel">
      <div className="t-context-tabs t-thread-header">
        {panel === "fin" ? (
          <div className="t-thread-agent">
            <span className="t-panel-fin-mark" aria-hidden="true">
              <AgentFace
                def={currentAgent?.def}
                pair={currentAgent?.pair}
                size={22}
                state={running ? "working" : "idle"}
              />
            </span>
            <strong>{agentLabel(data, agentMode)}</strong>
            <span className="t-thread-state">{threadState}</span>
          </div>
        ) : (
          <button
            type="button"
            className="t-thread-back"
            onClick={() => setPanel("fin")}
          >
            <ArrowLeft size={15} />
            {panel === "runs"
              ? "Run history"
              : panel === "evidence"
                ? "Evidence"
                : "Saved context"}
          </button>
        )}
        <Menu
          label="Fin options"
          className="t-thread-more"
          trigger={<Icon name="more" size={16} />}
          items={[
            {
              label: "Agent run history",
              icon: "history",
              onSelect: () => {
                setPanel("runs");
                setHistoryRefresh((value) => value + 1);
              },
            },
            {
              label: "Responsibility & saved context",
              icon: "guard",
              onSelect: () => setPanel("responsibility"),
            },
            ...(!snapshotSelected
              ? [
                  {
                    label: data.paused ? "Resume agents" : "Pause agents",
                    icon: data.paused ? ("play" as const) : ("pause" as const),
                    onSelect: () =>
                      void store.mutate("/agent/pause", {
                        paused: !data.paused,
                      }),
                    disabled: busy && !running,
                  },
                ]
              : []),
          ]}
        />
        <IconButton
          label="Close context panel"
          onClick={() => setPanelOpen(false)}
        >
          <X size={15} />
        </IconButton>
      </div>
      {invalidReport || savedReport.loading || savedReport.error ? (
        <EmptyState
          title={
            invalidReport
              ? "Report unavailable"
              : savedReport.error
                ? "Report could not be loaded"
                : "Opening the preserved report"
          }
          description={
            invalidReport
              ? "Choose an available report to inspect its saved context."
              : (savedReport.error ??
                "Fin will show the rules and records saved with this version.")
          }
          action={
            savedReport.error ? (
              <Button onClick={savedReport.retry}>Retry report</Button>
            ) : undefined
          }
        />
      ) : panel === "fin" && chatThread ? (
        chatSurface("side")
      ) : panel === "fin" ? (
        <>
          {running && !visibleRun && !snapshotSelected && (
            <div className="t-notice">
              <span>Fin is reviewing another workbook, not this view.</span>
              <Button size="small" onClick={() => void cancel()}>
                Stop review
              </Button>
            </div>
          )}
          <FinConversation
            agentMode={agentMode}
            data={data}
            independent={independent}
            projectId={projectId}
            report={report}
            run={visibleRun}
            answer={visibleAnswer}
            proposals={snapshotSelected ? [] : threadProposals}
            busy={busy || workbook.dirty}
            starting={starting}
            selectionLabel={selectionLabel}
            submittedQuestion={submittedQuestion}
            onPrompt={draftPrompt}
            lead={route.view === "home" ? undefined : changesCard}
            firstRun={firstRun ? startProps : undefined}
            mapping={
              mappingWanted
                ? {
                    reading: mappingState?.map
                      ? {
                          map: mappingState.map,
                          findings: mappingState.findings ?? [],
                          costLike,
                          canCheck: data.provider.configured && !data.paused,
                          onCheck: () =>
                            void ask("Check this workbook for mistakes."),
                          onSetUpCost: () =>
                            setMappingState((current) =>
                              current
                                ? { ...current, costSetup: true }
                                : current,
                            ),
                        }
                      : undefined,
                    summary: mappingSummary,
                    loading: mappingLoading,
                    error: mappingError,
                    note: mappingState?.note ?? "",
                    onConfirm: () => void confirmMapping(),
                    onAdjust: adjustMapping,
                  }
                : undefined
            }
            {...finCallbacks}
          />
        </>
      ) : panel === "runs" ? (
        <div className="min-h-0 overflow-y-auto p-4">
          <AgentHistory
            runs={
              run?.status === "running"
                ? [run, ...agentHistory.filter((item) => item.id !== run.id)]
                : agentHistory
            }
            disabled={busy}
            selectedId={run?.id}
            loading={historyLoading}
            error={historyError}
            onSelect={(id) => {
              if (busy) return;
              const item = agentHistory.find((entry) => entry.id === id);
              if (!item) return;
              const next = item.agent_id ?? "fin";
              changeAgent(next);
              setSelectedRunId(id);
              setPanel("fin");
            }}
          />
          {historyError && (
            <Button
              size="small"
              onClick={() => setHistoryRefresh((value) => value + 1)}
            >
              Retry history
            </Button>
          )}
        </div>
      ) : panel === "evidence" ? (
        <EvidencePanel
          details={evidence}
          embedded
          loading={evidenceLoading}
          error={evidenceError}
          report={report}
          onClose={() => setPanel("fin")}
          onInspect={(address) => void inspect(address)}
          onRetry={() => void inspect(evidenceAddress)}
        />
      ) : (
        <FinPanel
          agentMode={agentMode}
          data={data}
          independent={independent}
          projectId={projectId}
          report={report}
          run={visibleRun}
          answer={visibleAnswer}
          proposals={snapshotSelected ? [] : threadProposals}
          busy={busy || workbook.dirty}
          starting={starting}
          onStart={() =>
            void ask(
              independent
                ? "Identify the columns, formulas, and workbook rules I should confirm."
                : "Review this month’s changes and what needs my attention.",
            )
          }
          onPause={() =>
            void store.mutate("/agent/pause", { paused: !data.paused })
          }
          onAnswerQuestion={(id) => {
            setQuestionId(id);
            setQuestionAnswer("");
          }}
          {...finCallbacks}
        />
      )}
    </aside>
  );
  const composer = (
    <Composer
      agentMode={agentMode}
      agents={agentChoices}
      value={composerText}
      onValueChange={setComposerText}
      disabled={
        !mayAsk ||
        store.busy ||
        starting ||
        running ||
        snapshotSelected ||
        invalidReport ||
        savedReport.loading ||
        (agentMode !== "fin" && !data.provider.configured)
      }
      running={running}
      paused={data.paused}
      configured={data.provider.configured}
      offline={!!data.provider.offline}
      independent={independent}
      compact={panelOpen || onHome}
      selectionLabel={selectionLabel}
      onHeightChange={setComposerHeight}
      onAddRecords={independent ? undefined : () => openImport("records")}
      onImportWorkbook={() => openImport("workbook")}
      onAgentChange={changeAgent}
      agentSwitchDisabled={busy}
      placeholder={
        firstRun ? "Describe what this sheet should keep track of…" : undefined
      }
      onAsk={async (question) => (await ask(question)) !== false}
      onCancel={() => void cancel()}
      onOpenFin={showFin}
    />
  );
  return (
    <AgentsContext.Provider
      value={data.agents ?? (AGENT_STARTERS as AgentDef[])}
    >
      <LookContext value={UI}>
        <Tips {...UI} className="contents">
          <div
            className="t-workspace t-workspace-next t-workspace-workbench"
            data-role={data.access?.role ?? "owner"}
            data-panel-open={panelOpen && !overlayViewport && !onHome}
            data-chat={chatThread ? "true" : undefined}
            data-nav={navCollapsed && !mobileViewport ? "rail" : "open"}
            style={
              {
                "--t-composer-height": composerHeight + "px",
              } as import("react").CSSProperties
            }
            onClickCapture={(e) => {
              const link =
                  e.target instanceof Element ? e.target.closest("a") : null,
                path = link?.getAttribute("href");
              if (
                path &&
                /^\/api\/(export|originals\/|archives\/[^/]+\/export)/.test(
                  path,
                ) &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.shiftKey &&
                !e.altKey
              ) {
                e.preventDefault();
                if (!link?.closest("[aria-disabled=true]")) void download(path);
              }
            }}
          >
            {!mobileViewport && sidebar}
            {mobileViewport && mobileNav && (
              <Drawer
                label="Workspace navigation"
                side="left"
                onClose={() => setMobileNav(false)}
              >
                {sidebar}
              </Drawer>
            )}
            <main className="t-main">
              <header className="t-workspace-header">
                <div className="t-header-title">
                  <IconButton
                    className="t-mobile-menu-button"
                    label="Open navigation"
                    onClick={() => setMobileNav(true)}
                  >
                    <MenuIcon size={18} />
                  </IconButton>
                  <div className="t-header-heading">
                    <div className="t-header-project-line">
                      <h1>{title}</h1>
                      <span
                        className={
                          "t-save-status " +
                          (workbook.dirty || editing ? "dirty" : "")
                        }
                        role="status"
                      >
                        {together !== null && typing.sending !== "in"
                          ? typing.sending === "going"
                            ? "Saving…"
                            : "Not saved yet. Trying again…"
                          : editing
                            ? "Editing"
                            : workbook.dirty
                              ? "Unsaved changes"
                              : store.busy
                                ? "Saving…"
                                : "Saved"}
                      </span>
                    </div>
                    {route.view === "sheet" && (
                      <div className="t-header-menus" ref={setMenuTarget} />
                    )}
                  </div>
                </div>
                <div className="t-header-actions">
                  {!independent && (
                    <div className="t-period-control">
                      <Icon name="calendar" size={15} />
                      <Select
                        label="Reporting period"
                        value={reportSummary?.period ?? data.period}
                        choices={[
                          ...new Set([
                            ...data.reports.map((r) => r.period),
                            data.period,
                          ]),
                        ]
                          .sort()
                          .map((p) => ({ value: p, label: month(p) }))}
                        onChange={(period) => {
                          const selected = data.reports.find(
                            (r) => r.period === period,
                          );
                          navigate({
                            ...currentRoute,
                            report: selected?.id,
                            independent: false,
                          });
                        }}
                      />
                    </div>
                  )}
                  {!independent && (
                    <span className="t-header-status">
                      <Badge tone={reportSummary ? "success" : "neutral"}>
                        {reportSummary ? "Approved" : "Draft"}
                      </Badge>
                    </span>
                  )}
                  <Menu
                    label="Workbook actions"
                    className="t-button t-button-ghost t-icon-button"
                    trigger={<Icon name="more" size={17} />}
                    items={[
                      {
                        label: "Save workbook",
                        icon: "done",
                        keys: "mod+S",
                        onSelect: () => void save(),
                        disabled:
                          controlsDisabled ||
                          !mayEdit ||
                          !workbook.model ||
                          (!independent && (currentApproved || historical)),
                      },
                      {
                        label: "Export XLSX",
                        icon: "download",
                        onSelect: exportWorkbook,
                        disabled: controlsDisabled || !mayEdit,
                      },
                      {
                        label: "Reload saved version",
                        icon: "again",
                        onSelect: () => guard(() => void refresh(), "reload"),
                        disabled: controlsDisabled,
                      },
                      ...(independent
                        ? [
                            {
                              label: "Print a sheet…",
                              icon: "print" as const,
                              onSelect: () => {
                                if (route.view !== "sheet")
                                  navigate({ ...currentRoute, view: "sheet" });
                                setSheetPrint(Date.now());
                              },
                              disabled: controlsDisabled || !workbook.model,
                            },
                            {
                              label: "Earlier versions",
                              icon: "history" as const,
                              onSelect: () => show({ kind: "versions" }),
                            },
                            ...(data.compatibility.length
                              ? [
                                  {
                                    label: "What came along from Excel",
                                    icon: "file" as const,
                                    onSelect: () => setShowCompatibility(true),
                                  },
                                ]
                              : []),
                          ]
                        : [
                            {
                              label: "Print report",
                              icon: "print" as const,
                              onSelect: () =>
                                guard(() => {
                                  commitRoute({
                                    ...currentRoute,
                                    view: "overview",
                                  });
                                  setPrintRequest({
                                    revision:
                                      store.current.current?.revision ??
                                      data.revision,
                                    reportId: reportSummary?.id,
                                    project: projectId,
                                  });
                                }, "print the report"),
                              disabled:
                                busy || invalidReport || savedReport.loading,
                            },
                          ]),
                    ]}
                  />
                  {live && (
                    <HereNow
                      source={live}
                      book={book}
                      working={theirs.map((one) => ({
                        id: one.id,
                        def: one.look
                          ? {
                              id: one.agent as AgentDef["id"],
                              avatar: one.look,
                            }
                          : agentDef(data, "fin"),
                        name: one.called,
                        who: one.who,
                      }))}
                      most={mobileViewport ? 1 : 4}
                      onGo={goToSpot}
                      onAll={() => show({ kind: "people" })}
                    />
                  )}
                  <Button
                    className="t-share"
                    variant="ghost"
                    aria-label={
                      folks.length > 1
                        ? `Share. ${folks.length} people are in this workspace`
                        : "Share"
                    }
                    onClick={() => show({ kind: "people" })}
                  >
                    <Icon name="people" size={16} />
                    <span className="t-share-word">Share</span>
                  </Button>
                  {!onHome && (
                    <Button
                      className="t-ask-fin"
                      aria-label={`Open ${agentLabel(data, agentMode)}`}
                      data-open={
                        (panelOpen && !overlayViewport && panel === "fin") ||
                        undefined
                      }
                      onClick={showFin}
                    >
                      <AgentFace
                        def={currentAgent?.def}
                        pair={currentAgent?.pair}
                        size={20}
                        state={running ? "working" : "idle"}
                      />
                      {`Ask ${agentLabel(data, agentMode)}`}
                    </Button>
                  )}
                </div>
              </header>
              {route.view === "sheet" && (
                <div className="t-global-toolbar">
                  <div
                    className="tend-sheet t-workbench-toolbar-host"
                    ref={setToolbarTarget}
                  />
                  {(!independent || reviewCount > 0) && (
                    <div className="t-global-toolbar-actions">
                      <Button
                        onClick={openChanges}
                        aria-label="Open workbook changes"
                      >
                        <ListChecks size={15} />
                        <span>Changes</span>
                        {!snapshotSelected && reviewCount > 0 && (
                          <b>{reviewCount}</b>
                        )}
                      </Button>
                    </div>
                  )}
                </div>
              )}
              {error && (
                <div className="t-notice error" role="alert">
                  <span>{error}</span>
                  {!workbook.error && (
                    <IconButton
                      label="Dismiss error"
                      onClick={() => store.setError("")}
                    >
                      <X size={13} />
                    </IconButton>
                  )}
                </div>
              )}
              <p className="sr-only" role="status">
                {store.notice}
              </p>
              <div className="t-content-row">
                <section className="t-content" aria-label="Workbook workspace">
                  {banner === "import" && (
                    <div className="t-context-strip" role="status">
                      <p>
                        <strong>
                          {latestImport?.status === "processing"
                            ? "Import still processing."
                            : "Latest import did not complete."}
                        </strong>{" "}
                        This view still uses the last saved data.
                      </p>
                      <Button
                        size="small"
                        onClick={() => show({ kind: "accounts" })}
                      >
                        Check import history
                      </Button>
                    </div>
                  )}
                  {banner === "setup" && (
                    <div className="t-context-strip">
                      <p>Give Fin an approved starting point.</p>
                      <Button size="small" onClick={() => setShowSetup(true)}>
                        Set up responsibility
                        <ArrowRight size={12} />
                      </Button>
                    </div>
                  )}
                  {banner === "independent" && (
                    <div className="t-context-strip">
                      <p>
                        <strong>Independent workbook.</strong>
                        <span className="t-context-helper">
                          {" "}
                          {data.independentOrigin === "created"
                            ? "Created in Tend. Add your data and formulas to get started."
                            : costLike
                              ? "Original preserved; business meanings not confirmed."
                              : "Original preserved."}
                        </span>
                      </p>
                      <div className="t-context-actions">
                        {data.compatibility.length > 0 && (
                          <Button
                            size="small"
                            variant="ghost"
                            onClick={() => setShowCompatibility(true)}
                          >
                            {data.compatibility.length} notes
                          </Button>
                        )}
                        {costLike ? (
                          <Button
                            size="small"
                            aria-label="Confirm workbook meanings"
                            onClick={() =>
                              guard(() => {
                                if (mappingState) scrollToMapping();
                                else {
                                  setBindingProposal(null);
                                  setShowBinding(true);
                                }
                              }, "confirm meanings")
                            }
                          >
                            Confirm meanings
                            <ArrowRight size={12} />
                          </Button>
                        ) : mappingState?.findings?.length ? (
                          <Button
                            size="small"
                            onClick={() => {
                              setPanel("fin");
                              setPanelOpen(true);
                              scrollToMapping();
                            }}
                          >
                            {mappingState.findings.length} worth checking
                            <ArrowRight size={12} />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  )}
                  {banner === "historical" && (
                    <div className="t-context-strip">
                      <p>
                        Preserved {month(reportSummary!.period)} report ·
                        version {reportSummary!.revision}
                      </p>
                      <Button
                        size="small"
                        onClick={() =>
                          navigate({ view: route.view, project: projectId })
                        }
                      >
                        Return to {month(data.period)}
                        <ArrowRight size={12} />
                      </Button>
                    </div>
                  )}
                  <div className="t-print-heading">
                    <h1>{title}</h1>
                    <p>
                      {month(activePeriod)} ·{" "}
                      {report ? "Approved report" : "Working draft"} ·{" "}
                      {report?.owner ?? data.rules.owner} · version{" "}
                      {report?.revision ?? data.revision}
                    </p>
                  </div>
                  {invalidReport ? (
                    <EmptyState
                      icon={<History size={24} />}
                      title="This report is not in this workspace"
                      description="The link may belong to another workspace or an earlier session. Your current workbook is still available."
                      action={
                        <Button
                          onClick={() =>
                            commitRoute({ view: "sheet", project: projectId })
                          }
                        >
                          Open current workbook
                        </Button>
                      }
                    />
                  ) : savedReport.loading ? (
                    <EmptyState
                      icon={<History size={24} />}
                      title="Opening the preserved report"
                      description="Loading the exact workbook, source records, and decisions from this version."
                    />
                  ) : savedReport.error ? (
                    <EmptyState
                      icon={<History size={24} />}
                      title="The report could not be opened"
                      description={savedReport.error}
                      action={
                        <Button onClick={savedReport.retry}>
                          Retry report
                        </Button>
                      }
                    />
                  ) : route.view === "dashboard" ? (
                    <DashboardView
                      data={data}
                      model={workbook.model}
                      dashboard={(data.dashboards ?? []).find(
                        (d) => d.id === route.dashboard,
                      )}
                      workbookName={title}
                      onOpenRange={(range) => {
                        const sheets =
                          workbook.model
                            ?.getWorksheetsProperties()
                            .map((sheet) => sheet.name) ?? [];
                        openPlace(range ? placeOf(range, sheets) : null);
                      }}
                      onAsk={(agent) => {
                        changeAgent(agent as AgentMode);
                        setPanel("fin");
                        setPanelOpen(true);
                      }}
                    />
                  ) : independent &&
                    route.view !== "sheet" &&
                    route.view !== "home" &&
                    route.view !== "history" ? (
                    <EmptyState
                      icon={<FileSpreadsheet size={24} />}
                      title="Start with the workbook’s meaning"
                      description="The sheet is ready to edit. Confirm its columns and baseline before Tend uses it for a business overview or monthly review."
                      action={
                        <Button
                          variant="primary"
                          onClick={() => setShowBinding(true)}
                        >
                          Confirm workbook meanings
                          <ArrowRight size={14} />
                        </Button>
                      }
                    />
                  ) : route.view === "sheet" ? (
                    workbook.model ? (
                      <div className="t-workbook-area is-workbook">
                        <div className="t-workbook-surface">
                          <Spreadsheet
                            key={workbook.generation}
                            printAsked={sheetPrint}
                            model={workbook.model}
                            canEdit={canEdit}
                            sheetRequest={
                              requestedSheet?.generation === workbook.generation
                                ? requestedSheet
                                : undefined
                            }
                            reveal={reveal}
                            sheetAction={
                              sheetAction?.generation === workbook.generation
                                ? sheetAction
                                : undefined
                            }
                            toolbarTarget={toolbarTarget}
                            menuTarget={mobileViewport ? undefined : menuTarget}
                            fileItems={[
                              {
                                label: "New workbook",
                                icon: "add",
                                onSelect: openCreateWorkbook,
                              },
                              {
                                label: "Open a file…",
                                icon: "upload",
                                onSelect: () => openImport("workbook"),
                              },
                              {
                                label: "Save",
                                keys: "mod+S",
                                parts: true,
                                disabled: controlsDisabled || !canEdit,
                                onSelect: () => void save(),
                              },
                              {
                                label: "Download as Excel",
                                icon: "download",
                                disabled: controlsDisabled,
                                onSelect: () => void exportWorkbook(),
                              },
                              {
                                label: "Print…",
                                icon: "print",
                                onSelect: () => setSheetPrint(Date.now()),
                              },
                              ...(independent
                                ? [
                                    {
                                      label: "Earlier versions",
                                      icon: "history" as const,
                                      parts: true,
                                      onSelect: () => {
                                        show({ kind: "versions" });
                                      },
                                    },
                                  ]
                                : []),
                            ]}
                            onChart={
                              data.provider.configured
                                ? (range) => {
                                    showFin();
                                    void ask(
                                      `Build a dashboard with a chart of ${range}.`,
                                      "dashboards",
                                    );
                                  }
                                : undefined
                            }
                            onSelectionChange={(next) =>
                              setSelected({ of: workbookIdentity, ...next })
                            }
                            restoreSelection={selectionScope}
                            keep={sheetKeep}
                            keepFor={workbookIdentity}
                            onChange={workbook.markChanged}
                            onEditingChange={editingChanged}
                            onSaveRequest={() => void save()}
                            onSheetChange={(name) => {
                              setSheetRecord(null);
                              if (independent || data.binding) return;
                              const matched = data.projects.find(
                                (p) => p.id === name,
                              );
                              if (!matched) return;
                              const next = {
                                ...routeRef.current,
                                project: matched.id,
                              };
                              setRoute(next);
                              routeRef.current = next;
                              history.replaceState(null, "", routeHash(next));
                            }}
                            presence={presence}
                            others={live && { source: live, book }}
                            typing={
                              together === null ? undefined : typing.others
                            }
                            protectedCells={
                              independent ? undefined : protectedCostCells(data)
                            }
                            readOnlyReason={
                              !mayEdit
                                ? `You can look at this but not change it. ${data.access?.owner ?? "The owner"} can let you, under Share.`
                                : running && together === null
                                  ? "Fin is reviewing this saved version. Stop the review to edit."
                                  : store.busy
                                    ? "A workbook operation is in progress."
                                    : report
                                      ? "Approved report. Start the next period to edit."
                                      : undefined
                            }
                          />
                        </div>
                      </div>
                    ) : (
                      <EmptyState
                        title={
                          workbook.error
                            ? "The spreadsheet could not be opened"
                            : "Opening the spreadsheet"
                        }
                        description={
                          workbook.error
                            ? "Your saved copy is still intact. Retry loading the calculation engine and workbook."
                            : "Loading the calculation engine and your saved working copy."
                        }
                        action={
                          workbook.error ? (
                            <Button onClick={workbook.retry}>
                              Retry spreadsheet
                            </Button>
                          ) : undefined
                        }
                      />
                    )
                  ) : chatHome ? (
                    chatSurface("page")
                  ) : route.view === "home" ? (
                    <div className="tend-scroll">
                      <StartWorkbook
                        {...startProps}
                        busy={busy || workbook.dirty}
                        composer={composer}
                      />
                    </div>
                  ) : route.view === "overview" ? (
                    <OverviewView
                      data={data}
                      projectId={projectId}
                      report={report}
                      busy={busy}
                      readOnly={!!report}
                      onInspect={(address) => void inspect(address)}
                      onReview={() => review("ready")}
                      onOpenReport={(id) =>
                        navigate({
                          view: "overview",
                          project: projectId,
                          report: id,
                        })
                      }
                      onApprove={openApproval}
                      onAddRecords={() => openImport("records")}
                    />
                  ) : route.view === "review" ? (
                    <ReviewView
                      data={data}
                      projectId={projectId}
                      report={report}
                      initialFilter={route.filter}
                      onFilterChange={(filter) =>
                        navigate({ ...currentRoute, view: "review", filter })
                      }
                      busy={busy}
                      readOnly={!!report}
                      onInspect={(address) => void inspect(address)}
                      onApprove={openApproval}
                      onAddRecords={() => openImport("records")}
                      onEditException={setRecord}
                      onConfirmMapping={(e) => void mapping(e)}
                      onAnswerQuestion={(id) => {
                        setQuestionId(id);
                        setQuestionAnswer("");
                      }}
                    />
                  ) : (
                    <HistoryView
                      data={data}
                      projectId={projectId}
                      reportId={route.report}
                      originals={store.originals}
                      archives={store.archives}
                      receipts={store.receipts}
                      onArrived={() => void store.look()}
                      onRefreshImports={() =>
                        void store
                          .refreshResources()
                          .catch((error: Error) =>
                            store.setError(error.message),
                          )
                      }
                      own={independent}
                      workbookName={title}
                      onDeleteFile={async (id) => {
                        const next = await store.mutate(
                          `/originals/${id}/remove`,
                        );
                        await store.refreshResources();
                        return !!next;
                      }}
                      onDeleteArchive={async (id) => {
                        const next = await store.mutate(
                          `/archives/${id}/remove`,
                        );
                        if (next) await store.refreshResources();
                        return !!next;
                      }}
                      onRestoreVersion={restoreVersion}
                      onOpenPlace={openPlace}
                      busy={busy}
                      initialTab={route.tab}
                      onOpenArchive={(id) => {
                        store.setError("");
                        setArchiveId(id);
                      }}
                      onTabChange={(tab) =>
                        navigate({
                          ...currentRoute,
                          view: "history",
                          tab: tab === "activity" ? tab : "reports",
                        })
                      }
                      onOpenReport={(id) =>
                        navigate({
                          view: "overview",
                          project: projectId,
                          report: id,
                        })
                      }
                      onInspect={(address) => void inspect(address)}
                    />
                  )}
                </section>
                {panelOpen && !overlayViewport && !onHome && context}
              </div>
              {panelOpen &&
                !overlayViewport &&
                !onHome &&
                !chatThread &&
                composer}
            </main>
            {panelOpen && overlayViewport && !onHome && (
              <Drawer
                label="Fin and source evidence"
                onClose={() => setPanelOpen(false)}
              >
                {context}
                {!chatThread && composer}
              </Drawer>
            )}
            {sheetRecord &&
              sheetRecord.revision === data.revision &&
              route.view === "sheet" &&
              !independent &&
              !historical &&
              !currentApproved && (
                <WorkbookRecordPreview
                  data={data}
                  row={sheetRecord.row}
                  busy={busy}
                  onClose={() => setSheetRecord(null)}
                  onInspect={(address) => {
                    setSheetRecord(null);
                    void inspect(address);
                  }}
                  onEdit={(exception) => {
                    setSheetRecord(null);
                    setRecord(exception);
                  }}
                  onConfirmMapping={(exception) => {
                    setSheetRecord(null);
                    void mapping(exception);
                  }}
                />
              )}
            {confirmDelete && data.importedWorkbook && (
              <Modal
                title={`Delete ${data.importedName ?? "this workbook"}?`}
                onClose={() => setConfirmDelete(false)}
                busy={store.busy}
              >
                <p className="t-dialog-copy">
                  It is put away with its sheets and history. You can open it
                  again from Accounts &amp; files, under Earlier workbooks.
                  {data.projectWorkbookHidden
                    ? " A blank workbook takes its place."
                    : ""}
                </p>
                {store.error && (
                  <p className="t-dialog-error" role="alert">
                    {store.error}
                  </p>
                )}
                <div className="t-dialog-actions">
                  <Button
                    variant="danger"
                    loading={store.busy}
                    onClick={() => void deleteOwnWorkbook()}
                  >
                    Delete workbook
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </Modal>
            )}
            {archiveId && (
              <Modal
                title="Archived workbook context"
                onClose={() => setArchiveId(null)}
                wide
              >
                {store.error && (
                  <p className="t-dialog-error" role="alert">
                    {store.error}
                  </p>
                )}
                {archiveError ? (
                  <p className="t-dialog-error" role="alert">
                    {archiveError}
                  </p>
                ) : archive?.id === archiveId ? (
                  <>
                    <ArchiveContextView context={archive} />
                    <div className="t-dialog-note">
                      <p>
                        Open an independent editable copy. Your current project
                        and approved reports remain unchanged. Any existing
                        independent copy is archived first.
                      </p>
                      <Button
                        loading={store.busy}
                        onClick={() =>
                          guard(() => {
                            void (async () => {
                              const value = await store.mutate(
                                "/archives/" + archiveId + "/open",
                              );
                              if (value) {
                                setArchiveId(null);
                                await store.refreshResources();
                                commitRoute({
                                  view: "sheet",
                                  independent: true,
                                });
                                store.setNotice(
                                  "Archived workbook opened as an independent copy. Current project history is unchanged.",
                                );
                              }
                            })();
                          }, "open this saved copy")
                        }
                      >
                        Open editable copy
                        <ArrowRight size={13} />
                      </Button>
                    </div>
                  </>
                ) : (
                  <EmptyState
                    title="Opening saved context"
                    description="Loading the preserved rules, questions, and reporting history."
                  />
                )}
              </Modal>
            )}
            {showSetup && (
              <GuidedSetup
                projectName={project?.name ?? "Project"}
                period={data.period}
                owner={
                  !data.rules.confirmed && data.rules.owner === "Local owner"
                    ? (session?.user.name ?? data.rules.owner)
                    : data.rules.owner
                }
                confirmed={data.rules.confirmed || !!data.binding}
                error={store.error}
                fictional={data.fictional !== false}
                customForecast={!!data.binding}
                costCodes={project?.lines}
                busy={store.busy}
                onClose={() => setShowSetup(false)}
                onConfirm={async (owner) => {
                  const value = await store.mutate("/rules", { owner });
                  if (value) {
                    setShowSetup(false);
                    store.setNotice(
                      "Fin’s responsibility and the workbook rules are saved.",
                    );
                    return true;
                  }
                  return false;
                }}
              />
            )}
            {showBinding && (
              <BindingWizard
                initial={bindingProposal}
                warnings={data.compatibility}
                busy={store.busy}
                error={store.error}
                onClose={() => setShowBinding(false)}
                onRefresh={async () => {
                  setBindingProposal(null);
                  return store.reload();
                }}
                onConfirm={async (binding) => {
                  const value = await store.mutate("/workbook/bind", {
                    binding,
                    sourceDigest: binding.sourceDigest,
                  });
                  if (!value) return false;
                  setShowBinding(false);
                  setShowSetup(true);
                  await store.refreshResources();
                  commitRoute({ view: "sheet", project: value.projects[0].id });
                  store.setNotice(
                    "Workbook meanings confirmed. This is the baseline for the next reporting cycle.",
                  );
                  return true;
                }}
              />
            )}
            {showCreate && (
              <Modal
                title="New workbook"
                onClose={() => setShowCreate(false)}
                busy={store.busy}
              >
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void createNewWorkbook(newWorkbookName);
                  }}
                >
                  <p>
                    An empty sheet to start from.
                    {data.importedWorkbook
                      ? ` ${title} is kept and can be opened again any time.`
                      : ""}
                  </p>
                  <label>
                    Workbook name
                    <input
                      autoFocus
                      required
                      maxLength={120}
                      value={newWorkbookName}
                      onFocus={(event) => event.target.select()}
                      onChange={(event) =>
                        setNewWorkbookName(event.target.value)
                      }
                    />
                  </label>
                  {store.error && (
                    <p role="alert" className="t-dialog-error">
                      {store.error}
                    </p>
                  )}
                  <div className="t-dialog-actions">
                    <Button onClick={() => setShowCreate(false)}>Cancel</Button>
                    <Button
                      type="submit"
                      variant="primary"
                      loading={store.busy}
                      disabled={!newWorkbookName.trim()}
                    >
                      Create workbook
                    </Button>
                  </div>
                </form>
              </Modal>
            )}
            {importMode && (
              <ImportDialog
                data={data}
                mode={importMode}
                sample={!!session?.sample}
                busy={store.busy}
                error={store.error}
                onClose={() => setImportMode(null)}
                onFile={upload}
                onFixture={loadFixture}
                onPrivate={() => {
                  setImportMode(null);
                  guard(
                    () =>
                      window.dispatchEvent(
                        new CustomEvent("tend:auth", {
                          detail: { intent: "import" },
                        }),
                      ),
                    "open a private workspace",
                  );
                }}
              />
            )}
            {showApproval && (
              <Modal
                title={"Approve " + month(data.period) + "?"}
                onClose={() => setShowApproval(false)}
                busy={store.busy}
              >
                {store.error && (
                  <p role="alert" className="t-dialog-error">
                    {store.error}
                  </p>
                )}
                <p>
                  This applies{" "}
                  <strong>
                    {data.review.accepted.length} valid source updates
                  </strong>{" "}
                  and preserves the report, its calculations, and the source
                  records used.
                </p>
                <div
                  className={
                    "t-dialog-note " +
                    (data.review.exceptions.length ? "warning" : "")
                  }
                >
                  <strong>
                    {data.review.exceptions.length
                      ? data.review.exceptions.length +
                        " excluded records remain"
                      : "Ready for approval"}
                  </strong>
                  <p>
                    {data.review.exceptions.length
                      ? "These records stay outside the totals and carry forward with their assignments. The report will be marked incomplete."
                      : "The records you brought in add up under your rules. Approving says nothing about what is not in them."}
                  </p>
                </div>
                {data.review.exceptions.length > 0 && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={ack}
                      onChange={(e) => setAck(e.target.checked)}
                    />
                    I understand this report is incomplete and the excluded
                    records are not in its totals.
                  </label>
                )}
                <div className="t-dialog-actions">
                  <Button onClick={() => setShowApproval(false)}>
                    Back to review
                  </Button>
                  <Button
                    variant="primary"
                    disabled={
                      !data.rules.confirmed ||
                      (data.review.exceptions.length > 0 && !ack)
                    }
                    loading={store.busy}
                    onClick={() => void approve()}
                  >
                    <Check size={14} />
                    Approve report
                  </Button>
                </div>
              </Modal>
            )}
            {pendingAction && (
              <Modal
                title="Keep your workbook changes?"
                onClose={() => setPendingAction(null)}
                busy={store.busy}
              >
                {store.error && (
                  <p role="alert" className="t-dialog-error">
                    {store.error}
                  </p>
                )}
                <p>
                  You have unsaved edits. Save them before you{" "}
                  {pendingAction.label}, or discard this working edit. Your last
                  saved version is safe.
                </p>
                <div className="t-dialog-actions">
                  <Button onClick={() => setPendingAction(null)}>
                    Stay here
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      const next = pendingAction;
                      workbook.discard();
                      setPendingAction(null);
                      next.execute();
                    }}
                  >
                    Discard edits
                  </Button>
                  <Button
                    variant="primary"
                    loading={store.busy}
                    onClick={async () => {
                      const next = pendingAction;
                      if (await save()) {
                        setPendingAction(null);
                        next.execute();
                      }
                    }}
                  >
                    Save and continue
                  </Button>
                </div>
              </Modal>
            )}
            {record && (
              <RecordEditor
                exception={record}
                busy={store.busy}
                error={store.error}
                readOnly={!!report}
                close={() => setRecord(null)}
                save={async (value, reason) => {
                  if (
                    await store.mutate("/records/" + record.id, {
                      record: value,
                      reason,
                    })
                  )
                    setRecord(null);
                }}
                closeException={async (reason, assignee) => {
                  if (
                    await store.mutate("/exceptions/" + record.id, {
                      reason,
                      assignee,
                    })
                  )
                    setRecord(null);
                }}
              />
            )}
            {questionId && (
              <Modal
                title="Answer the open question"
                onClose={() => setQuestionId(null)}
                busy={store.busy}
              >
                {store.error && (
                  <p role="alert" className="t-dialog-error">
                    {store.error}
                  </p>
                )}
                <p>{data.questions?.find((q) => q.id === questionId)?.text}</p>
                <label>
                  Your answer
                  <textarea
                    value={questionAnswer}
                    maxLength={1000}
                    onChange={(e) => setQuestionAnswer(e.target.value)}
                  />
                </label>
                <div className="t-dialog-actions">
                  <Button onClick={() => setQuestionId(null)}>Cancel</Button>
                  <Button
                    variant="primary"
                    loading={store.busy}
                    disabled={questionAnswer.trim().length < 3}
                    onClick={async () => {
                      if (
                        await store.mutate("/questions/" + questionId, {
                          answer: questionAnswer,
                        })
                      )
                        setQuestionId(null);
                    }}
                  >
                    Save answer
                  </Button>
                </div>
              </Modal>
            )}
            {showCompatibility && (
              <CompatibilityNotes
                source={data.importedName ?? data.workbookName ?? title}
                notes={
                  independent
                    ? data.compatibility
                    : (data.workbookCompatibility ?? data.compatibility)
                }
                onClose={() => setShowCompatibility(false)}
              />
            )}
            {thingOpen && (
              <Modal
                key={thingOpen.kind}
                title={THINGS[thingOpen.kind].name}
                wide={thingOpen.kind !== "people"}
                onClose={() => setThingOpen(null)}
              >
                {store.error && (
                  <p className="t-dialog-error" role="alert">
                    {store.error}
                  </p>
                )}
                <div className="tend-window">
                  {cardBody({ id: "", at: "", said: "", want: thingOpen })}
                </div>
              </Modal>
            )}
            {outsideOpen && (
              <OutsideWindow
                data={outside}
                busy={false}
                error={outsideError}
                onMake={(name) =>
                  askOutside<OutsideData & { key: string }>("/outside", {
                    name,
                  })
                }
                onRemove={async (id) =>
                  !!(await askOutside(`/outside/${id}/remove`, {}))
                }
                onClose={() => setOutsideOpen(false)}
              />
            )}
            {agentOpen && (
              <AgentWindow
                key={agentOpen}
                data={data}
                id={agentOpen}
                busy={busy}
                onlyFor={owned ? null : ownerCalled}
                others={folks.length > 1}
                travels={!!placeNow() || !!session?.workspaces?.length}
                sample={!!data.access?.sample}
                error={store.error}
                drafts={agentsHalfDone.current}
                onSave={async (draft) => {
                  const id = await saveAgent(draft);
                  // Somebody who has just made one has something to ask it.
                  if (id && !draft.id && data.provider.configured)
                    changeAgent(id as AgentMode);
                  return id;
                }}
                onRemove={async (id) => {
                  const name = agentLabel(data, id);
                  const next = await store.mutate(
                    agentDef(data, id)?.owner?.you
                      ? `/agents/mine/${id}/remove`
                      : `/agents/${id}/remove`,
                  );
                  if (next) store.setNotice(`Removed ${name}.`);
                  return !!next;
                }}
                onAsk={(id) => {
                  setAgentOpen(null);
                  changeAgent(id);
                  showFin();
                }}
                onClose={closeAgent}
              />
            )}
            {showGuide && (
              <Modal title="Help" onClose={() => setShowGuide(false)}>
                <div className="t-help">
                  <Accordion
                    look="line"
                    start={["ask"]}
                    sections={[
                      {
                        id: "ask",
                        icon: "chat",
                        name: "What can I ask?",
                        body: "Anything about the workbook in front of you, in your own words: whether the totals are right, why a month was quieter, what a formula does, or to build something new, such as next month's version. Whoever you ask shows which cells they read, and nothing changes until you say yes.",
                      },
                      {
                        id: "bring",
                        icon: "upload",
                        name: "Which files can I bring?",
                        says: `Excel, CSV and bank files up to ${mb(MAX_FILE_BYTES)}`,
                        body: `Workbooks as .xlsx or .csv, bank statements as .ofx, .qfx or .qbo, and bills or statements as PDF or a picture. A workbook may have ${MAX_SHEETS} sheets of ${many(MAX_ROWS)} rows each. The file you brought stays exactly as it was, and you can always download it again.`,
                      },
                      {
                        id: "excel",
                        icon: "sheet",
                        name: "What doesn’t come along from Excel?",
                        says: "Charts, pivot tables, comments and macros",
                        body: "Values, formulas, formatting, conditional colours, entry rules, merged cells and frozen rows do. Charts, pictures, pivot tables and comments stay in your original file. Files with macros or links to other workbooks are refused, because opening them safely isn’t possible. A formula Tend can’t work out shows as an error instead of a made-up number.",
                      },
                      {
                        id: "month",
                        icon: "guard",
                        name: "How do I check my bank statement?",
                        body: "Bring in the statement, or connect the account. Tend matches what you took with what reached the bank, and asks about any payment it can’t place. It remembers your answers, so it asks less each time.",
                      },
                      {
                        id: "back",
                        icon: "undo",
                        name: "Something went wrong. Can I go back?",
                        says: "Yes, to any earlier version",
                        body: "History keeps every version of your workbook: yours, the agents’, and what connected accounts brought. Open one to see what it changed, and go back to it. That can be undone as well.",
                      },
                      {
                        id: "records",
                        icon: "list",
                        name: "Cost reports",
                        says: "For a project with a budget, invoices and payments",
                        body: (
                          <p>
                            If your workbook’s columns read like one, Tend
                            offers to set it up. Monthly records then come in as
                            CSV with{" "}
                            <a href={placed("/api/records/template")}>
                              these headers
                            </a>
                            .
                          </p>
                        ),
                      },
                    ]}
                  />
                </div>
              </Modal>
            )}
            <CommandPalette
              open={finding}
              onOpenChange={setFinding}
              all={findable}
              first={[
                {
                  id: "go",
                  name: "Go to",
                  ids: [
                    "place:home",
                    "place:sheet",
                    "place:month",
                    "place:files",
                  ],
                },
                {
                  id: "here",
                  name: "In this workbook",
                  ids: findable
                    .filter((one) => ["sheet", "board"].includes(one.kind))
                    .slice(0, 5)
                    .map((one) => one.id),
                },
                {
                  id: "do",
                  name: "Do",
                  ids: ["do:new", "do:import", "do:statement", "do:export"],
                },
              ]}
              agent={`${agentLabel(data, agentMode)}${onlyMe && togetherHere ? ", for you alone" : ""}`}
              onAsk={
                snapshotSelected || data.paused
                  ? undefined
                  : (question) => {
                      if (route.view !== "sheet")
                        navigate({ ...currentRoute, view: "home" });
                      void ask(question);
                    }
              }
            />
            {/* Along the top, where nothing is: the foot of the page is for
                writing, and the foot of a window for its buttons. */}
            <Toasts {...UI} place="top" />
          </div>
        </Tips>
      </LookContext>
    </AgentsContext.Provider>
  );
}
