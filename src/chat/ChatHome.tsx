import { outdated } from "../../server/edit-marks";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import type { Model } from "@ironcalc/wasm";
import {
  ArrowUp,
  BarChart3,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Paperclip,
  Square,
} from "lucide-react";
import type { AgentAnswer } from "../../server/agent";
import type { AgentMode } from "../../server/agent-profiles";
import { api } from "../api";
import {
  agentColor,
  agentDef,
  agentLabel,
  activeAgents,
  calledIn,
  type AgentOption,
} from "../agents";
import type { AgentProposal, AgentRun, WorkspaceData } from "../types";
import { AgentFace } from "../ui/AgentAvatar";
import { PersonFace } from "../ui/PersonFace";
import { can } from "../role";
import { isAutomaticQuestion, REMEMBER } from "../fin/auto";
import { BooksNote } from "./BooksNote";
import { Thing } from "./Thing";
import { isCard, wantOf, type Card, type CardWant, type Want } from "./wants";
import { Icon } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { Decided, PutBack } from "./PutBack";
import { AgentPicker } from "./AgentPicker";
import { SheetSnapshot } from "./SheetSnapshot";
import { fillOf, colourOf } from "../sheet/paint";
import { DashboardCard } from "../dashboard/DashboardView";
import { placeOf, placesIn, type Place } from "./refs";
import {
  AttachedChip,
  DocumentCard,
  PicturesOnly,
  uploadDocument,
  type AttachedDocument,
} from "./DocumentCard";
import { RoutineChips, SaveRoutine, type RoutineDraft } from "./Routines";
import type { Routine } from "../../server/routines";
import { ownWords } from "../../server/own-words";
import { PICTURE_ACCEPT, pictureType } from "../../server/pictures";

/** A file the import takes: it replaces the workbook rather than sitting
 *  beside the conversation. */
const WORKBOOK_FILE = /\.(xlsx|xlsm|xls|csv|tsv|ofx|qfx|qbo)$/i;
import "./chat.css";

type ThreadEvent = {
  name: string;
  status: string;
  detail: string;
  sources: string[];
  agentId?: string;
  at?: string;
};
type ThreadRun = {
  id: string;
  agent_id?: AgentMode;
  status: string;
  question?: string;
  error?: string | null;
  created_at?: string;
  finished_at?: string;
  /** Who asked, where it was not whoever is reading. */
  asked?: string | null;
  /** Nobody else sees it. */
  private?: boolean;
  answer?: (AgentAnswer & { unverified?: string[] }) | null;
  /** A document the owner attached, and how it compared. */
  document?: AttachedDocument | null;
  /** The saved routine this question ran, if it was one. */
  routine?: { id: string; title: string } | null;
  /** Each agent's finding in a joint run. */
  participants?: {
    agentId: string;
    summary: string;
    sources: string[];
    questions: string[];
  }[];
  events: ThreadEvent[];
};

export type ChatHomeProps = {
  data: WorkspaceData;
  model: Model | null;
  agentMode: AgentMode;
  agents: AgentOption[];
  /** The run in flight, if any, with its live events. */
  run: AgentRun | null;
  starting: boolean;
  busy: boolean;
  proposals: AgentProposal[];
  /** What is typed and not sent. It is kept outside, because beside the sheet
   *  and at home are two of these, and going from one to the other must not
   *  cost anybody their message. */
  draft: RefObject<string>;
  onAsk: (
    text: string,
    agent: AgentMode,
    document?: string,
    routine?: string,
    dashboard?: string,
    mentions?: string[],
  ) => Promise<boolean | "noted">;
  /** The owner's other saved workbooks, which @ in a message points at. */
  workbooks?: { id: string; name: string }[];
  /** The dashboard open beside the conversation, which "change it" means. */
  dashboardInView?: string;
  /** Goes back to a version of the workbook; false when it was refused. */
  onPutBack?: (version: string) => Promise<boolean>;
  /** Saves a request as a routine; resolves false when it was refused. */
  onSaveRoutine: (draft: RoutineDraft) => Promise<boolean>;
  /** A routine to run now, asked for from elsewhere (the sidebar). */
  routineRequest?: { id: string; n: number } | null;
  /** Something to remember was begun elsewhere: it is written here. */
  noteRequest?: number;
  /** A decision waiting before anything else, such as setting a workbook
   *  up as a cost report. Shown in the conversation until it is made. */
  setup?: ReactNode;
  /** Opens the column mapping an answer proposed, to review and confirm. */
  onReviewMapping?: () => void;
  /** Whose conversation: the owner's own workbook, or the cost report's
   *  project workspace. */
  target?: "imported" | "project";
  /** What the conversation is about, when not the imported workbook. */
  title?: string;
  /** Where things stand (a cost report's month): a card on the welcome,
   *  and a line above the composer once there is a conversation. */
  brief?: ReactNode;
  strip?: ReactNode;
  /** Why nothing can be asked here now (a preserved report), if so. */
  readOnly?: string | null;
  /** Makes the overview an answer proposed (the cost report's). */
  onDashboard?: () => void;
  /** A run picked elsewhere (the run history), brought into view. */
  focusRun?: string | null;
  /** The range selected on the sheet, which a question is sent with. */
  selection?: string;
  onCancel: () => void;
  onAgentChange: (agent: AgentMode) => void;
  onNewAgent: () => void;
  onOpen: (place: Place | null) => void;
  onOpenDashboard: (id: string) => void;
  onDecision: (id: string, approve: boolean) => void;
  onImport: () => void;
  onDownloadOriginal?: () => void;
  /** The whole page, or the panel beside the sheet. */
  variant?: "page" | "side";
  /** What was asked for and stands here to be used: a month to close, the
   *  accounts, the versions. */
  cards?: Card[];
  renderCard?: (card: Card) => ReactNode;
  onCloseCard?: (id: string) => void;
  /** Something wanted from the + beside the message, not typed. */
  onWant?: (want: Want) => void;
  /** Whether the next question is only for whoever asks it. Nothing where
   *  nobody else reads along anyway. */
  onlyMe?: { on: boolean; set: (on: boolean) => void };
};

const time = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const seconds = (from?: string, to?: string) => {
  if (!from || !to) return null;
  const s = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

const NONE: Card[] = [];

/**
 * What the conversation can do besides answer, said where one looks for it.
 * Each of these can be typed as well: "close November", "what changed".
 */
const THINGS_TO_WANT: {
  label: string;
  icon: MenuItem["icon"];
  want: CardWant;
  parts?: boolean;
  /** Only for a workbook of one's own. */
  own?: boolean;
}[] = [
  {
    label: "Sort out payments",
    icon: "question",
    want: { kind: "money" },
    own: true,
    parts: true,
  },
  { label: "Connect an account", icon: "link", want: { kind: "accounts" } },
  {
    label: "Go back to an earlier version",
    icon: "history",
    want: { kind: "versions" },
    own: true,
  },
  {
    label: "Your agents",
    icon: "agent",
    want: { kind: "agents" },
    parts: true,
  },
  { label: "What they remember", icon: "note", want: { kind: "memory" } },
  {
    label: "Work with somebody",
    icon: "people",
    want: { kind: "people" },
    parts: true,
  },
];

/**
 * The workbook's conversation, as the whole page. Ask an agent, see what it
 * read, the cells it means (a live window onto the sheet, and chips that
 * open it there), and approve what it proposes. Opening the sheet moves the
 * conversation to the side.
 */
export function ChatHome(props: ChatHomeProps) {
  const {
    data,
    model,
    agentMode,
    agents,
    run,
    starting,
    busy,
    proposals,
    draft,
    onAsk,
    workbooks,
    onCancel,
    onAgentChange,
    onNewAgent,
    onOpen,
    onOpenDashboard,
    onDecision,
    onImport,
    onDownloadOriginal,
    onPutBack,
    onSaveRoutine,
    routineRequest,
    noteRequest = 0,
    setup,
    onReviewMapping,
    target = "imported",
    title,
    brief,
    strip,
    readOnly,
    onDashboard,
    focusRun,
    selection,
    dashboardInView,
    variant = "page",
    cards = NONE,
    renderCard,
    onCloseCard,
    onWant,
    onlyMe,
  } = props;
  // An agent that cannot work here (no model set up) cannot be asked.
  const chosen = agents.find((option) => option.value === agentMode);
  const blocked =
    readOnly ??
    (chosen?.unavailable
      ? `${chosen.label} needs a model, which is not set up here. Choose Fin for local checks.`
      : null);
  const localNote = data.provider.configured ? null : (
    <p className="chat-local-note">
      Fin can run local checks here. Other agents and questions in your own
      words need a model, which is not set up.
    </p>
  );
  const routines = (data.routines ?? []).filter((r) => r.target === target);
  const side = variant === "side";
  const [thread, setThread] = useState<ThreadRun[] | null>(null);
  const [text, showText] = useState(draft.current);
  const setText = (next: string) => {
    draft.current = next;
    showText(next);
  };
  const [sent, setAsked] = useState<string | null>(null);
  /** What was in the conversation when it was sent. */
  const beforeIt = useRef(new Set<string>());
  const [showThread, setShowThread] = useState(false);
  // A document riding with the next message: on its way in, then attached.
  const [attached, setAttached] = useState<AttachedDocument | null>(null);
  const [attaching, setAttaching] = useState<string | null>(null);
  const [attachError, setAttachError] = useState("");
  // Pictures with no text, waiting for the owner to say they may go to
  // the model: a scan of pages, or a picture brought on its own.
  const [scan, setScan] = useState<{
    file: File;
    message: string;
    pages: number;
    canRead: boolean;
  } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // The dashboard the next question changes: picked from "Change the
  // dashboard", or the one open beside the conversation.
  const [changing, setChanging] = useState<string | null>(null);
  const boardTarget = changing ?? dashboardInView ?? null;
  const targetTitle = boardTarget
    ? (data.dashboards ?? []).find((d) => d.id === boardTarget)?.title
    : undefined;
  // A routine that asks for a PDF waits here while one is chosen.
  const pendingRoutine = useRef<Routine | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const workbookName =
    title ??
    (target === "project" ? undefined : data.importedName) ??
    "This workbook";
  const sheets =
    model?.getWorksheetsProperties().map((sheet) => sheet.name) ?? [];
  const running = starting || run?.status === "running";

  const load = useCallback(async () => {
    try {
      setThread(await api<ThreadRun[]>(`/agent/thread?target=${target}`));
    } catch {
      setThread((current) => current ?? []);
    }
  }, [target]);
  // The thread follows the run: when one starts or finishes, and when an
  // approval changes the workbook.
  useEffect(() => {
    void load();
  }, [load, run?.id, run?.status, data.revision]);
  useEffect(() => {
    if (!running) setAsked(null);
  }, [running]);

  const turns = thread ?? [];
  const live = run && (run.status === "running" || starting) ? run : null;
  const shown = live ? turns.filter((turn) => turn.id !== live.id) : turns;
  // Some answers are there before the page has heard that they were begun.
  const asked =
    sent !== null &&
    shown.some(
      (turn) => !beforeIt.current.has(turn.id) && turn.question?.includes(sent),
    )
      ? null
      : sent;
  // Until the owner asks something, the page welcomes them; the agent's own
  // first read of the workbook waits there as a card.
  const asking = shown.some((turn) => !isAutomaticQuestion(turn.question));
  const liveAuto = !!live && isAutomaticQuestion(live.question);
  const empty =
    thread !== null &&
    !asking &&
    (!live || liveAuto) &&
    !asked &&
    !showThread &&
    !cards.length;
  // What was said and what was asked for, in the order it happened.
  const things = [
    ...shown.map((turn) => ({ at: turn.created_at ?? "", turn, card: null })),
    ...cards.map((card) => ({ at: card.at, turn: null, card })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  // One that was here when the conversation was opened stays where it is.
  const settled = useRef<Set<string> | null>(null);
  settled.current ??= new Set(cards.map((card) => card.id));
  const firstRead = [...shown]
    .reverse()
    .find((turn) => isAutomaticQuestion(turn.question) && turn.answer);
  // What to do next, read from the last answer: no model call, just the
  // obvious next steps it points to.
  const next = (() => {
    const turn = shown.at(-1);
    if (!turn?.answer || live || asked || running) return [];
    if (turn.answer.mode === "outside") return [];
    if (proposals.some((p) => p.run_id === turn.id && p.status === "pending"))
      return [];
    const agent = turn.agent_id ?? "fin";
    const def = agentDef(data, agent === "team" ? "fin" : agent);
    const benji = activeAgents(data).find((a) => a.id === "dashboards");
    const editor = def?.can.edit
      ? def
      : activeAgents(data).find((a) => a.can.edit);
    const madeBoard = (data.dashboards ?? []).find((d) => d.runId === turn.id);
    const made = !!madeBoard;
    const named = placesIn(turn.answer.summary, sheets, sheets[0] ?? "").filter(
      (part) => typeof part !== "string",
    ).length;
    const figures = (turn.answer.summary.match(/\d[\d,]*(?:\.\d+)?/g) ?? [])
      .length;
    const out: {
      label: string;
      agent: AgentMode;
      question?: string;
      draft?: string;
      routine?: Routine;
      /** The agent's own question, for the owner to answer. */
      asks?: boolean;
      /** The dashboard this step changes. */
      dashboard?: string;
    }[] = [];

    if (
      named &&
      editor &&
      can(data, "commenter") &&
      !proposals.some((p) => p.run_id === turn.id)
    )
      out.push({
        label: "Fix what you found",
        agent: editor.id,
        question:
          "Propose fixes for everything you found, together as one piece of work for me to approve.",
      });
    // A dashboard is made there and then, so it takes somebody who can edit.
    // Out of a private question it would show the others what was asked.
    const makes = can(data, "editor") && !turn.private;
    if (made && benji && makes)
      out.push({
        label: "Change the dashboard",
        agent: benji.id,
        draft: "Change the dashboard: ",
        dashboard: madeBoard!.id,
      });
    else if (
      makes &&
      figures >= 3 &&
      benji &&
      agent !== benji.id &&
      turn.question
    )
      out.push({
        label: "Make this a dashboard",
        agent: benji.id,
        question: `Build a dashboard from this: ${turn.question}`,
      });
    for (const q of can(data, "commenter")
      ? turn.answer.questions.slice(0, 1)
      : [])
      out.push({
        label: q,
        agent,
        draft: `${q} `,
        asks: true,
      });
    return out.slice(0, 3);
  })();

  // A run picked in the history comes into view, marked for a moment.
  useEffect(() => {
    if (!focusRun || !thread) return;
    const el = document.getElementById(`turn-${focusRun}`);
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [focusRun, thread]);
  // New turns land at the bottom, in view.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [shown.length, live?.events?.length, asked, thread === null]);

  const send = async (
    question: string,
    agent: AgentMode = agentMode,
    document = attached,
    routine?: string,
  ) => {
    const clean = question.trim();
    // A note about the work saves at once, and something to look at is only
    // shown; a question waits for the agent that is already working.
    const wanted = document || routine ? null : wantOf(clean);
    if (
      !clean ||
      attaching ||
      ((running || busy) &&
        !REMEMBER.test(clean) &&
        !(wanted && isCard(wanted)))
    )
      return;
    // One called by name answers this and no more. Who is asked next stays
    // as it was picked.
    const called = routine
      ? null
      : calledIn(
          clean,
          agents,
          (workbooks ?? []).map((book) => book.name),
        );
    const to = called?.value ?? agent;
    beforeIt.current = new Set(turns.map((turn) => turn.id));
    setAsked(clean);
    if (!called && agent !== agentMode) onAgentChange(agent);
    // The workbooks this message named with @, by the names as written.
    const named = (workbooks ?? [])
      .filter((book) => clean.includes(`@${book.name}`))
      .slice(0, 3)
      .map((book) => book.id);
    const ok = await onAsk(
      clean,
      to,
      document?.id,
      routine,
      targetTitle ? (boardTarget ?? undefined) : undefined,
      named,
    );
    if (ok) {
      setText("");
      setAttached(null);
      setChanging(null);
    }
    // Refused, or remembered rather than asked: no answer is coming.
    if (ok !== true) setAsked(null);
  };
  // A PDF or a picture is read and attached to the next message, and Rey,
  // who checks one thing against another, takes it unless the owner picked
  // someone else. A spreadsheet goes to the import, which replaces the
  // workbook. Everything else is neither, and says so rather than opening
  // a door nobody asked for.
  /**
   * A file dragged over the conversation.
   *
   * Dropping a bill onto the thread is what people try first, and until
   * now it did what a browser does with a file nobody asked for: left
   * the page and opened the PDF. Counted rather than toggled, because
   * dragleave fires every time the pointer crosses into a child, and a
   * flag would flicker off over every word it passed.
   */
  const [dropping, setDropping] = useState(false);
  const overFor = useRef(0);
  const carriesFile = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types ?? []).includes("Files");

  const attach = async (file: File, read = false) => {
    setAttachError("");
    setScan(null);
    if (!/\.pdf$/i.test(file.name) && !pictureType(file.name)) {
      if (WORKBOOK_FILE.test(file.name)) onImport();
      else
        setAttachError(
          `Tend reads a PDF or a picture here, and imports a spreadsheet, a CSV or a bank file. ${file.name} is neither.`,
        );
      pendingRoutine.current = null;
      return;
    }
    setAttaching(file.name);
    try {
      const doc = await uploadDocument(file, read);
      const routine = pendingRoutine.current;
      pendingRoutine.current = null;
      if (routine) {
        setAttaching(null);
        void send(
          routine.question,
          routine.agent as AgentMode,
          doc,
          routine.id,
        );
        return;
      }
      setAttached(doc);
      // Rey needs a model; without one, Fin's local check still brings
      // Tend's own comparison.
      const rey = activeAgents(data).find((a) => a.id === "reconcile");
      if (rey && agentMode === "fin" && data.provider.configured)
        onAgentChange(rey.id);
    } catch (e) {
      if (e instanceof PicturesOnly)
        setScan({
          file,
          message: e.message,
          pages: e.pages,
          canRead: e.canRead,
        });
      else setAttachError((e as Error).message);
    } finally {
      setAttaching(null);
    }
  };
  // A routine runs as the owner saved it; one that asks for a PDF asks
  // first, unless one is already attached.
  const runRoutine = (routine: Routine) => {
    if (running || busy || attaching) return;
    if (routine.document && !attached) {
      pendingRoutine.current = routine;
      picker.current?.click();
      return;
    }
    void send(
      routine.question,
      routine.agent as AgentMode,
      attached,
      routine.id,
    );
  };
  // Begun with "Tell Fin something": the first words are there already, and
  // the caret stands after them.
  const lastNote = useRef(0);
  useEffect(() => {
    if (!noteRequest || lastNote.current === noteRequest) return;
    // Older than this conversation being on the page: not meant for it.
    if (Date.now() - noteRequest > 5000) return;
    lastNote.current = noteRequest;
    setText("Remember that ");
    requestAnimationFrame(() => {
      const field = document.querySelector<HTMLTextAreaElement>(
        ".chat-composer textarea",
      );
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
    });
  }, [noteRequest]);
  const lastRequest = useRef<number | null>(null);
  useEffect(() => {
    if (!routineRequest || lastRequest.current === routineRequest.n) return;
    lastRequest.current = routineRequest.n;
    const routine = routines.find((r) => r.id === routineRequest.id);
    if (routine) runRoutine(routine);
    // Only a new request runs a routine; the rest is read at that moment.
  }, [routineRequest]);
  const attachment =
    attaching || attached || attachError || scan ? (
      <div className="chat-attachment">
        {scan && (
          <div
            className="chat-scan"
            role="group"
            aria-label="A picture with no text"
          >
            <p>
              {scan.message}{" "}
              {scan.canRead
                ? `The model can read it: ${scan.pages === 1 ? "it goes" : "its pages go"} to OpenAI to be copied out, and only the text is kept.`
                : pictureType(scan.file.name)
                  ? "Without the model there is no way to read a picture, so nothing was added."
                  : "Scan it with text recognition on (most scanner apps have it) and bring it again."}
            </p>
            <div>
              {scan.canRead && (
                <button
                  type="button"
                  className="chat-approve"
                  onClick={() => void attach(scan.file, true)}
                >
                  Read it with the model
                </button>
              )}
              <button
                type="button"
                className="chat-text-button"
                onClick={() => {
                  setScan(null);
                  pendingRoutine.current = null;
                }}
              >
                {scan.canRead ? "Not this one" : "Close"}
              </button>
            </div>
          </div>
        )}
        {attaching ? (
          <AttachedChip name={attaching} reading />
        ) : (
          attached && (
            <>
              <AttachedChip
                name={attached.name}
                pages={attached.pages}
                onRemove={() => setAttached(null)}
              />
              {!text.trim() && (
                <button
                  type="button"
                  className="chat-idea is-small"
                  disabled={running || busy}
                  onClick={() =>
                    void send(
                      `Check ${attached.name} against the workbook: what matches, what is only in the document, what the workbook has that it does not, and any figure that differs.`,
                    )
                  }
                >
                  Check it against the workbook
                </button>
              )}
            </>
          )
        )}
        {attachError && (
          <p className="chat-attach-error" role="alert">
            {attachError}
          </p>
        )}
      </div>
    ) : null;

  const composer = (
    <ChatComposer
      value={text}
      workbooks={workbooks}
      agents={agents}
      onlyMe={onlyMe}
      quietNote={
        onlyMe?.on
          ? `Only you will see this and the answer.${attached ? " The file is in the workspace for everybody." : ""}${can(data, "editor") ? " Dashboards are for everybody, so it can’t make one this way." : " Nothing can be suggested this way, because nobody else could say yes to it."}`
          : undefined
      }
      onChange={setText}
      onSend={() => void send(text)}
      onStop={onCancel}
      running={running}
      disabled={(busy && !running) || !!blocked}
      placeholder={
        blocked ?? `Ask ${agentLabel(data, agentMode)} about ${workbookName}…`
      }
      picker={
        <AgentPicker
          agents={agents}
          value={agentMode}
          disabled={running}
          onChange={onAgentChange}
          onCreate={onNewAgent}
        />
      }
      onAttach={() => picker.current?.click()}
      more={
        onWant
          ? THINGS_TO_WANT.filter(
              (one) => target === "imported" || !one.own,
            ).map(({ label, icon, want, parts }) => ({
              label,
              icon,
              parts,
              onSelect: () => onWant(want),
            }))
          : []
      }
      attachment={attachment}
      reading={!!attaching}
      about={selection}
      changing={
        targetTitle
          ? {
              title: targetTitle,
              onClear: changing ? () => setChanging(null) : undefined,
            }
          : undefined
      }
    />
  );

  return (
    <section
      className={`chat-home is-${variant}${dropping ? " is-dropping" : ""}`}
      aria-label="Conversation"
      onDragEnter={(e) => {
        if (!carriesFile(e)) return;
        e.preventDefault();
        overFor.current += 1;
        setDropping(true);
      }}
      onDragOver={(e) => {
        if (!carriesFile(e)) return;
        // Without this the browser keeps its own answer, which is to
        // leave the conversation and open the file on its own.
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(e) => {
        if (!carriesFile(e)) return;
        overFor.current -= 1;
        if (overFor.current <= 0) {
          overFor.current = 0;
          setDropping(false);
        }
      }}
      onDrop={(e) => {
        if (!carriesFile(e)) return;
        e.preventDefault();
        overFor.current = 0;
        setDropping(false);
        const files = Array.from(e.dataTransfer.files);
        if (!files.length) return;
        // One at a time, and said rather than the rest quietly ignored.
        if (files.length > 1)
          setAttachError(
            `${files.length} files were dropped. ${files[0].name} was taken; bring the others one at a time.`,
          );
        void attach(files[0]);
      }}
    >
      <input
        ref={picker}
        type="file"
        // The kinds that are taken, named exactly. "image/*" offered
        // every picture a browser knows, including ones this refuses,
        // so the dialog let somebody choose a file it then called neither
        // a picture nor a workbook.
        accept={`.pdf,application/pdf,${PICTURE_ACCEPT},.xlsx,.csv,.ofx,.qfx,.qbo`}
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void attach(file);
        }}
      />
      {dropping && (
        <div className="chat-drop" aria-hidden="true">
          <div className="chat-drop-card">
            <Paperclip size={18} />
            <strong>Drop it here</strong>
            <span>
              A bill or a statement to check against the workbook, or a
              spreadsheet to bring in.
            </span>
          </div>
        </div>
      )}
      <div className="chat-layout">
        <div className="chat-main">
          {empty ? (
            <Welcome
              data={data}
              workbookName={workbookName}
              composer={side ? null : composer}
              onSuggest={(question, agent) => void send(question, agent)}
              disabled={running || busy}
              reading={liveAuto ? (live?.agent_id ?? "fin") : null}
              firstRead={firstRead ?? null}
              onFirstRead={() => setShowThread(true)}
              routines={routines}
              onRoutine={runRoutine}
              setup={setup}
              brief={brief}
              target={target}
              note={localNote}
              compact={side}
              onWant={onWant}
            />
          ) : (
            <div className="chat-scroll" ref={scroller}>
              <PutBack
                proposals={proposals}
                revision={data.revision}
                onBack={busy ? undefined : onPutBack}
              >
                <ol className="chat-thread" aria-label="Messages">
                  {brief && <li className="chat-turn is-brief">{brief}</li>}
                  {things.map(({ turn, card }) =>
                    card ? (
                      <Thing
                        key={card.id}
                        card={card}
                        fresh={!settled.current!.has(card.id)}
                        onClose={() => onCloseCard?.(card.id)}
                      >
                        {renderCard?.(card)}
                      </Thing>
                    ) : (
                      <Turn
                        key={turn.id}
                        focused={turn.id === focusRun}
                        turn={turn}
                        data={data}
                        model={model}
                        sheets={sheets}
                        workbookName={workbookName}
                        proposals={proposals.filter(
                          (p) => p.run_id === turn.id,
                        )}
                        busy={busy || running}
                        onOpen={onOpen}
                        onOpenDashboard={onOpenDashboard}
                        onDecision={onDecision}
                        onRetry={(q, agent) => void send(q, agent)}
                        onSaveRoutine={onSaveRoutine}
                        onReviewMapping={onReviewMapping}
                        onDashboard={onDashboard}
                      />
                    ),
                  )}
                  {setup && <li className="chat-turn is-setup">{setup}</li>}
                  {(live || asked) && (
                    <LiveTurn
                      data={data}
                      question={live?.question ?? asked ?? ""}
                      agent={
                        live?.agent_id ??
                        calledIn(
                          asked ?? "",
                          agents,
                          (workbooks ?? []).map((book) => book.name),
                        )?.value ??
                        agentMode
                      }
                      quiet={live ? !!live.private : !!onlyMe?.on}
                      events={live?.events ?? []}
                      started={live?.created_at}
                      sheets={sheets}
                      onOpen={onOpen}
                      onStop={onCancel}
                    />
                  )}
                </ol>
              </PutBack>
            </div>
          )}
          {/* One composer, in one place, before and after the first
              question: beside the sheet it is never rebuilt, so what is
              typed and where the caret is stay put. */}
          {(side || !empty) && (
            <div className="chat-dock">
              {!empty && strip}
              {/* One thing at a time: what waits for a yes comes first. */}
              {!empty &&
                !side &&
                !running &&
                target === "imported" &&
                !proposals.some((one) => one.status === "pending") &&
                !cards.some((card) => card.want.kind === "money") && (
                  <BooksNote
                    revision={data.revision}
                    waits
                    onOpen={(want) => onWant?.(want)}
                  />
                )}
              {!empty && !running && routines.length > 0 && (
                <RoutineChips
                  data={data}
                  routines={routines}
                  disabled={busy}
                  onRun={runRoutine}
                  inline
                />
              )}
              {!empty && next.length > 0 && (
                <ul className="chat-next" aria-label="Next steps">
                  {next.map((step) => {
                    const def = agentDef(data, step.agent);
                    return (
                      <li key={step.label}>
                        <button
                          type="button"
                          className={`chat-idea is-next${step.asks ? " is-question" : ""}`}
                          title={step.asks ? step.label : undefined}
                          disabled={busy}
                          style={
                            {
                              "--chat-agent": def ? agentColor(def) : "#f2935f",
                            } as CSSProperties
                          }
                          onClick={() => {
                            if (step.routine) runRoutine(step.routine);
                            else if (step.question)
                              void send(step.question, step.agent);
                            else {
                              if (step.agent !== agentMode)
                                onAgentChange(step.agent);
                              if (step.dashboard) setChanging(step.dashboard);
                              setText(step.draft ?? "");
                              requestAnimationFrame(() =>
                                document
                                  .querySelector<HTMLTextAreaElement>(
                                    ".chat-composer textarea",
                                  )
                                  ?.focus(),
                              );
                            }
                          }}
                        >
                          {def && <AgentFace def={def} size={18} />}
                          <span className="chat-next-label">{step.label}</span>
                          {step.asks && (
                            <em className="chat-next-reply">Reply</em>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {composer}
              {localNote}
            </div>
          )}
        </div>
        {!side && (
          <Outputs
            data={data}
            model={model}
            workbookName={workbookName}
            onOpen={() => onOpen(null)}
            onOpenDashboard={onOpenDashboard}
            onDownloadOriginal={onDownloadOriginal}
          />
        )}
      </div>
    </section>
  );
}

/** Before the first question: the agents, a question, and ideas to start. */
function Welcome({
  data,
  workbookName,
  composer,
  onSuggest,
  disabled,
  reading,
  firstRead,
  onFirstRead,
  routines,
  onRoutine,
  setup,
  brief,
  target,
  note,
  compact = false,
  onWant,
}: {
  onWant?: (want: Want) => void;
  data: WorkspaceData;
  workbookName: string;
  composer: ReactNode;
  onSuggest: (question: string, agent: AgentMode) => void;
  routines: Routine[];
  onRoutine: (routine: Routine) => void;
  setup?: ReactNode;
  brief?: ReactNode;
  target: "imported" | "project";
  note?: ReactNode;
  disabled: boolean;
  /** The agent reading the workbook on its own right now. */
  reading: AgentMode | null;
  firstRead: ThreadRun | null;
  onFirstRead: () => void;
  /** Beside the sheet: smaller, with the composer below. */
  compact?: boolean;
}) {
  const agents = activeAgents(data);
  const fin = agents.find((agent) => agent.id === "fin");
  const rey = agents.find((agent) => agent.id === "reconcile");
  const benji = agents.find((agent) => agent.id === "dashboards");
  const others = agents.filter(
    (agent) =>
      agent.id !== "fin" &&
      agent.id !== "reconcile" &&
      agent.id !== "dashboards",
  );
  const lead = fin ?? agents[0];
  const second = rey ?? agents.find((agent) => agent.id !== lead?.id);
  // A cost report asks about its month; a workbook about itself.
  const ideas = (
    target === "project"
      ? [
          lead && {
            agent: lead,
            label: "What changed this month",
            question:
              "What changed in the cost report this month, and what needs my attention?",
          },
          second && {
            agent: second,
            label: "Check this month's records",
            question:
              "Check this month's cost records against the workbook: what is matched, what is held and why.",
          },
          lead && {
            agent: lead,
            label: "Why is the forecast where it is",
            question:
              "Explain the forecast: which lines drive it, and how it compares with the approved budget.",
          },
          benji && {
            agent: benji,
            label: "Build a dashboard",
            question:
              "Build a dashboard of the cost report: budget against forecast by line, commitments, and unpaid invoices.",
          },
        ]
      : [
          lead && {
            agent: lead,
            label: "Check it for mistakes",
            question:
              "Check this workbook for mistakes. Are all the totals and formulas right?",
          },
          lead && {
            agent: lead,
            label: "Make next month’s version",
            question:
              "Make next month’s version of this workbook, the same way as this one.",
          },
          second && {
            agent: second,
            label: "Trace where the totals come from",
            question:
              "Trace where the main totals in this workbook come from, sheet by sheet.",
          },
          benji && {
            agent: benji,
            label: "Build a dashboard",
            question:
              "Build a dashboard of this workbook's main figures: the headline totals, how they split, and what stands out.",
          },
          ...others.slice(0, 2).map((agent) => ({
            agent,
            label: agent.title ? `${agent.title}` : `Ask ${agent.name}`,
            question:
              agent.description || `What can you do with this workbook?`,
          })),
        ]
  ).filter((idea) => !!idea);
  return (
    <div className="chat-welcome">
      <div className="chat-hero" aria-hidden="true">
        {second && lead ? (
          <>
            <span className="chat-hero-back">
              <AgentFace
                def={second}
                size={compact ? 44 : 76}
                state="working"
              />
            </span>
            <span className="chat-hero-front">
              <AgentFace def={lead} size={compact ? 56 : 96} state="idle" />
            </span>
          </>
        ) : (
          lead && <AgentFace def={lead} size={96} />
        )}
      </div>
      <h1 className="chat-title">
        What are we working on <em>today</em>?
      </h1>
      <p className="chat-subtitle">
        Ask about {workbookName}. Nothing in it changes until you approve.
      </p>
      {composer && <div className="chat-welcome-composer">{composer}</div>}
      {composer && note}
      {setup && <div className="chat-welcome-setup">{setup}</div>}
      {brief && <div className="chat-welcome-setup">{brief}</div>}
      {target === "imported" && (
        <BooksNote revision={data.revision} onOpen={(want) => onWant?.(want)} />
      )}
      {can(data, "commenter") && (
        <RoutineChips
          data={data}
          routines={routines}
          disabled={disabled}
          onRun={onRoutine}
        />
      )}
      {can(data, "commenter") && (
        <ul className="chat-ideas" aria-label="Ideas">
          {ideas.map((idea) => (
            <li key={`${idea.agent.id}-${idea.label}`}>
              <button
                type="button"
                className="chat-idea"
                disabled={disabled}
                style={
                  { "--chat-agent": agentColor(idea.agent) } as CSSProperties
                }
                onClick={() => onSuggest(idea.question, idea.agent.id)}
              >
                <AgentFace def={idea.agent} size={20} />
                <span>{idea.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {(reading || firstRead) && (
        <FirstRead
          data={data}
          workbookName={workbookName}
          reading={reading}
          turn={firstRead}
          onOpen={onFirstRead}
        />
      )}
    </div>
  );
}

/** What an agent made of the workbook on its own, before anyone asked. */
function FirstRead({
  data,
  workbookName,
  reading,
  turn,
  onOpen,
}: {
  data: WorkspaceData;
  workbookName: string;
  reading: AgentMode | null;
  turn: ThreadRun | null;
  onOpen: () => void;
}) {
  const agent = reading ?? turn?.agent_id ?? "fin";
  const def = agentDef(data, agent === "team" ? "fin" : agent);
  const first = (turn?.answer?.summary ?? "").split(/(?<=[.!?])\s/)[0];
  return (
    <button
      type="button"
      className="chat-first-read"
      disabled={!!reading}
      onClick={onOpen}
      style={
        { "--chat-agent": def ? agentColor(def) : "#f2935f" } as CSSProperties
      }
    >
      <AgentFace def={def} size={28} state={reading ? "working" : "done"} />
      <span>
        <strong>
          {reading
            ? `${agentLabel(data, agent)} is reading ${workbookName}…`
            : `${agentLabel(data, agent)} read it when it arrived`}
        </strong>
        {!reading && first && <small>{first}</small>}
      </span>
      {!reading && (
        <span className="chat-first-read-go">
          See what {agentLabel(data, agent)} found
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
        </span>
      )}
    </button>
  );
}

/** Text with its places as chips. */
function Rich({
  text,
  sheets,
  sheet,
  onOpen,
}: {
  text: string;
  sheets: string[];
  sheet: string;
  onOpen: (place: Place) => void;
}) {
  return (
    <>
      {placesIn(text, sheets, sheet).map((part, index) =>
        typeof part === "string" ? (
          <Fragment key={index}>{part}</Fragment>
        ) : (
          <button
            key={index}
            type="button"
            className={`chat-chip is-${part.place.kind}`}
            title={`Open ${part.place.sheet}!${part.place.ref}`}
            onClick={() => onOpen(part.place)}
          >
            {part.text}
          </button>
        ),
      )}
    </>
  );
}

function Turn({
  turn,
  data,
  model,
  sheets,
  workbookName,
  proposals,
  busy,
  onOpen,
  onOpenDashboard,
  onDecision,
  onRetry,
  onSaveRoutine,
  onReviewMapping,
  onDashboard,
  focused = false,
}: {
  focused?: boolean;
  turn: ThreadRun;
  data: WorkspaceData;
  model: Model | null;
  sheets: string[];
  workbookName: string;
  proposals: AgentProposal[];
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onOpenDashboard: (id: string) => void;
  onDecision: (id: string, approve: boolean) => void;
  onRetry: (question: string, agent: AgentMode) => void;
  onSaveRoutine: (draft: RoutineDraft) => Promise<boolean>;
  onReviewMapping?: () => void;
  onDashboard?: () => void;
}) {
  const agent = turn.agent_id ?? "fin";
  // What this run built: dashboards read the workbook live.
  const made = (data.dashboards ?? []).filter((d) => d.runId === turn.id);
  const def = agent === "team" ? agentDef(data, "fin") : agentDef(data, agent);
  const color = def ? agentColor(def) : "#f2935f";
  const answer = turn.answer;
  // Where the answer points: its sources, grouped by sheet. The first sheet
  // is the one the conversation is about.
  const places = (answer?.sources ?? [])
    .map((source) => placeOf(source, sheets))
    .filter((place): place is Place => !!place);
  const sheet = places[0]?.sheet ?? sheets[0] ?? "";
  // The windows onto the sheet: the cells its proposals change, then the
  // ones it cites and names, one window for each sheet (two at most).
  const named = [
    ...proposals.map((p) => placeOf(String(p.payload.cell ?? ""), sheets)),
    ...places,
    ...placesIn(answer?.summary ?? "", sheets, sheet).map((part) =>
      typeof part === "string" ? null : part.place,
    ),
  ].filter(
    (place): place is Place =>
      !!place && (place.kind === "cell" || place.kind === "range"),
  );
  const windows = new Map<string, Place[]>();
  for (const place of named) {
    const list = windows.get(place.sheet) ?? [];
    if (!list.some((p) => p.ref === place.ref)) list.push(place);
    windows.set(place.sheet, list);
  }
  // Put forward by an AI of theirs that is not Tend's. Nobody asked for it
  // here, and what it suggests says what it is.
  const fromOutside = answer?.mode === "outside";
  const paragraphs = fromOutside
    ? []
    : (answer?.summary ?? "").split(/\n{2,}/).filter(Boolean);
  const took = seconds(turn.created_at, turn.finished_at);
  return (
    <li
      className={`chat-turn${focused ? " is-focused" : ""}`}
      id={`turn-${turn.id}`}
    >
      {isAutomaticQuestion(turn.question) ? (
        <p className="chat-auto">
          {agentLabel(data, agent)} checked the workbook on its own
        </p>
      ) : (
        turn.question &&
        !fromOutside && (
          <div className="chat-ask">
            {turn.asked && (
              <span className="chat-ask-who">
                <PersonFace name={turn.asked} size={18} />
                {turn.asked}
              </span>
            )}
            {turn.private && <OnlyYou />}
            {turn.routine && (
              <span className="chat-ask-routine">
                Routine · {turn.routine.title}
              </span>
            )}
            <p>{ownWords(turn.question)}</p>
            {turn.document && (
              <AttachedChip
                name={turn.document.name}
                pages={turn.document.pages}
              />
            )}
          </div>
        )
      )}
      <article
        className="chat-reply"
        style={{ "--chat-agent": color } as CSSProperties}
        aria-label={`${agentLabel(data, agent)}'s reply`}
      >
        <header className="chat-reply-head">
          <AgentFace
            def={agent === "team" ? undefined : def}
            pair={
              agent === "team"
                ? ([agentDef(data, "reconcile"), agentDef(data, "fin")].filter(
                    Boolean,
                  ) as never)
                : undefined
            }
            size={22}
            state={turn.status === "completed" ? "done" : "idle"}
          />
          <strong>{agentLabel(data, agent)}</strong>
          {answer?.mode === "deterministic" && (
            <span className="chat-reply-mode">Local check</span>
          )}
          {fromOutside && (
            <span className="chat-reply-mode">From outside Tend</span>
          )}
          {turn.created_at && (
            <time dateTime={turn.created_at}>
              {time.format(new Date(turn.created_at))}
            </time>
          )}
        </header>
        {turn.events.length > 0 && !fromOutside && (
          <details className="chat-work">
            <summary>
              {turn.status === "completed" && took
                ? `Worked for ${took}`
                : `${turn.events.length} steps`}
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
            </summary>
            <ol>
              {turn.events.map((event, index) => (
                <li key={index} className={`is-${event.status}`}>
                  <Rich
                    text={event.detail || event.name}
                    sheets={sheets}
                    sheet={sheet}
                    onOpen={onOpen}
                  />
                </li>
              ))}
            </ol>
          </details>
        )}
        {answer ? (
          <div className="chat-answer">
            {paragraphs.map((paragraph, index) => (
              <p key={index}>
                <Rich
                  text={paragraph}
                  sheets={sheets}
                  sheet={sheet}
                  onOpen={onOpen}
                />
              </p>
            ))}
            {answer.dashboard && onDashboard && (
              <button
                type="button"
                className="chat-idea is-small"
                disabled={busy}
                onClick={onDashboard}
              >
                Create this overview
              </button>
            )}
            {answer.workbookMapping && onReviewMapping && (
              <button
                type="button"
                className="chat-idea is-small"
                disabled={busy}
                onClick={onReviewMapping}
              >
                Review the cost report setup
              </button>
            )}
            {!!answer.unverified?.length && (
              <p className="chat-note">
                Its own arithmetic, not read from the workbook:{" "}
                {answer.unverified.join(", ")}.
              </p>
            )}
          </div>
        ) : turn.status === "running" ? (
          <p className="chat-note">Still working…</p>
        ) : (
          <div className="chat-failed">
            <p>
              {turn.status === "cancelled"
                ? "Stopped before it finished. Nothing was changed."
                : turn.error || "It couldn’t finish. Nothing was changed."}
            </p>
            {turn.question && !isAutomaticQuestion(turn.question) && (
              <button
                type="button"
                className="chat-text-button"
                disabled={busy}
                onClick={() => onRetry(ownWords(turn.question!), agent)}
              >
                Try again
              </button>
            )}
          </div>
        )}
        {(turn.participants?.length ?? 0) > 1 && (
          <section
            className="chat-participants"
            aria-label="Individual agent findings"
          >
            <h3>Each agent&apos;s findings</h3>
            {turn.participants!.map((p) => (
              <article key={p.agentId}>
                <h4>{agentLabel(data, p.agentId as AgentMode)}</h4>
                <p>
                  <Rich
                    text={p.summary}
                    sheets={sheets}
                    sheet={sheet}
                    onOpen={onOpen}
                  />
                </p>
                {p.questions.length > 0 && (
                  <ul>
                    {p.questions.map((q, index) => (
                      <li key={index}>{q}</li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </section>
        )}
        {turn.document?.comparison && (
          <DocumentCard doc={turn.document} sheets={sheets} onOpen={onOpen} />
        )}
        {made.map((dashboard) => (
          <DashboardCard
            key={dashboard.id}
            model={model}
            dashboard={dashboard}
            workbookName={workbookName}
            onOpen={() => onOpenDashboard(dashboard.id)}
          />
        ))}
        {model &&
          !made.length &&
          !fromOutside &&
          [...windows.values()]
            .slice(0, 2)
            .map((list) => (
              <SheetSnapshot
                key={list[0].sheet}
                model={model}
                workbookName={workbookName}
                places={list.slice(0, 8)}
                color={color}
                onOpen={onOpen}
              />
            ))}
        {places.length > 0 && (
          <div className="chat-sources" aria-label="Sources">
            {places.slice(0, 8).map((place, index) => (
              <button
                key={index}
                type="button"
                className="chat-chip is-source"
                onClick={() => onOpen(place)}
              >
                {place.sheet}!{place.ref}
              </button>
            ))}
          </div>
        )}
        {proposals.map((proposal) => (
          <ProposalCard
            key={proposal.id}
            proposal={proposal}
            data={data}
            sheets={sheets}
            sheet={sheet}
            busy={busy}
            onOpen={onOpen}
            onDecision={onDecision}
          />
        ))}
        {!!answer?.questions?.length && (
          <div className="chat-questions">
            <span>Worth deciding</span>
            <ul>
              {answer.questions.map((question, index) => (
                <li key={index}>
                  <Rich
                    text={question}
                    sheets={sheets}
                    sheet={sheet}
                    onOpen={onOpen}
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
        {answer &&
          can(data, "editor") &&
          !turn.routine &&
          !turn.private &&
          !fromOutside &&
          turn.question &&
          !isAutomaticQuestion(turn.question) && (
            <SaveRoutine
              runId={turn.id}
              question={ownWords(turn.question)}
              agent={agent}
              hadDocument={!!turn.document}
              busy={busy}
              onSave={onSaveRoutine}
            />
          )}
      </article>
    </li>
  );
}

function ProposalCard({
  proposal,
  data,
  sheets,
  sheet,
  busy,
  onOpen,
  onDecision,
}: {
  proposal: AgentProposal;
  data: WorkspaceData;
  sheets: string[];
  sheet: string;
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onDecision: (id: string, approve: boolean) => void;
}) {
  const who = agentLabel(data, proposal.agent_id ?? "fin");
  if (proposal.kind === "edits")
    return (
      <EditsCard
        proposal={proposal}
        who={who}
        stale={outdated(proposal, data)}
        sheets={sheets}
        sheet={sheet}
        busy={busy}
        onOpen={onOpen}
        onDecision={onDecision}
      />
    );
  if (proposal.kind === "format")
    return (
      <FormatCard
        proposal={proposal}
        who={who}
        stale={outdated(proposal, data)}
        sheets={sheets}
        sheet={sheet}
        busy={busy}
        onOpen={onOpen}
        onDecision={onDecision}
      />
    );
  if (proposal.kind === "cleanup")
    return (
      <TidyCard
        proposal={proposal}
        who={who}
        stale={outdated(proposal, data)}
        sheets={sheets}
        sheet={sheet}
        busy={busy}
        onOpen={onOpen}
        onDecision={onDecision}
      />
    );
  if (proposal.kind === "validation")
    return (
      <EntryRulesCard
        proposal={proposal}
        who={who}
        stale={outdated(proposal, data)}
        sheets={sheets}
        sheet={sheet}
        busy={busy}
        onOpen={onOpen}
        onDecision={onDecision}
      />
    );
  if (proposal.kind === "summary")
    return (
      <SummaryCard
        proposal={proposal}
        who={who}
        stale={outdated(proposal, data)}
        sheets={sheets}
        sheet={sheet}
        busy={busy}
        onOpen={onOpen}
        onDecision={onDecision}
      />
    );
  if (proposal.kind === "tie_out")
    return (
      <TieOutCard
        proposal={proposal}
        who={who}
        stale={outdated(proposal, data)}
        sheets={sheets}
        sheet={sheet}
        busy={busy}
        onOpen={onOpen}
        onDecision={onDecision}
      />
    );
  if (proposal.kind === "structure")
    return (
      <StructureCard
        proposal={proposal}
        who={who}
        stale={outdated(proposal, data)}
        sheets={sheets}
        sheet={sheet}
        busy={busy}
        onOpen={onOpen}
        onDecision={onDecision}
      />
    );
  if (proposal.kind === "workbook_copy")
    return (
      <CopyCard
        proposal={proposal}
        who={who}
        stale={outdated(proposal, data)}
        sheets={sheets}
        sheet={sheet}
        busy={busy}
        onOpen={onOpen}
        onDecision={onDecision}
      />
    );
  const cell = String(proposal.payload.cell ?? "");
  const place = placeOf(cell, sheets);
  const stale = outdated(proposal, data);
  // The cost report's own kinds: a formula fix, a vendor remembered under a
  // cost code, a source record matched to one.
  const what =
    proposal.kind === "mapping"
      ? `${who} suggests filing ${String(proposal.payload.vendor || proposal.payload.alias)} under ${String(proposal.payload.code)}`
      : proposal.kind === "record_match"
        ? `${who} suggests setting ${String(proposal.payload.field).replaceAll("_", " ")} to ${String(proposal.payload.value)} on record ${String(proposal.payload.recordId)}`
        : null;
  if (proposal.status !== "pending")
    return (
      <Decided proposal={proposal}>
        {proposal.status === "approved"
          ? what
            ? `Approved. ${what.replace(`${who} suggests `, "").replace(/^./, (c) => c.toUpperCase())}.`
            : `Approved. ${cell || "The change"} now holds ${who}’s fix.`
          : what
            ? `You declined: ${what.replace(`${who} suggests `, "")}.`
            : `You declined ${who}’s change to ${cell || "the workbook"}.`}
      </Decided>
    );
  return (
    <section className="chat-proposal" aria-label={what ?? `Change ${cell}`}>
      <header>
        <span className="chat-proposal-kicker">Needs your approval</span>
        {what ? (
          <strong>{what}</strong>
        ) : (
          <strong>
            {who} suggests changing{" "}
            {place ? (
              <button
                type="button"
                className="chat-chip is-cell"
                onClick={() => onOpen(place)}
              >
                {cell}
              </button>
            ) : (
              cell
            )}
          </strong>
        )}
      </header>
      <p className="chat-proposal-why">
        <Rich
          text={proposal.rationale}
          sheets={sheets}
          sheet={sheet}
          onOpen={(p) => onOpen(p)}
        />
      </p>
      {proposal.kind === "formula" && (
        <dl className="chat-change">
          <div>
            <dt>Now</dt>
            <dd>
              <code>{String(proposal.payload.before || "Empty")}</code>
            </dd>
          </div>
          <div className="is-after">
            <dt>After</dt>
            <dd>
              <code>{String(proposal.payload.formula ?? "")}</code>
            </dd>
          </div>
        </dl>
      )}
      {proposal.kind === "cell" && (
        <dl className="chat-change">
          <div>
            <dt>Now</dt>
            <dd>
              <code>{String(proposal.payload.before || "Empty")}</code>
              <span>{String(proposal.payload.beforeValue ?? "")}</span>
            </dd>
          </div>
          <div className="is-after">
            <dt>After</dt>
            <dd>
              <code>{String(proposal.payload.after ?? "")}</code>
              <span>{String(proposal.payload.afterValue ?? "")}</span>
            </dd>
          </div>
        </dl>
      )}
      {stale && (
        <p className="chat-note chat-proposal-stale">
          The workbook changed since this was suggested. Ask again for a fresh
          one.
        </p>
      )}
      {proposal.conflict_key && (
        <p className="chat-note chat-proposal-conflict">
          The agents proposed different changes to this target. Decline the ones
          you do not want, and ask again before approving.
        </p>
      )}
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          disabled={busy || stale || !!proposal.conflict_key}
          onClick={() => onDecision(proposal.id, true)}
        >
          Approve change
        </button>
        <button
          type="button"
          className="chat-text-button"
          disabled={busy}
          onClick={() => onDecision(proposal.id, false)}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

type Fill = {
  range: string;
  formula: string;
  cells: number;
  sample: { cell: string; content: string; value: string }[];
};

/** A piece of spreadsheet work: fills, new sheets and cells, approved once. */
function EditsCard({
  proposal,
  who,
  stale,
  sheets,
  sheet,
  busy,
  onOpen,
  onDecision,
}: {
  proposal: AgentProposal;
  who: string;
  stale: boolean;
  sheets: string[];
  sheet: string;
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onDecision: (id: string, approve: boolean) => void;
}) {
  const payload = proposal.payload as unknown as {
    title: string;
    changes: CopyChange[];
    fills: Fill[];
    new_sheets: string[];
    cells: number;
  };
  const [all, setAll] = useState(false);
  const changes = payload.changes ?? [];
  const shown = all ? changes : changes.slice(0, 6);
  const chip = (ref: string) => {
    const place = placeOf(ref, sheets);
    return place ? (
      <button
        type="button"
        className="chat-chip is-cell"
        onClick={() => onOpen(place)}
      >
        {ref}
      </button>
    ) : (
      <code>{ref}</code>
    );
  };
  if (proposal.status !== "pending")
    return (
      <Decided proposal={proposal}>
        {proposal.status === "approved"
          ? `Done: ${payload.title}. ${payload.cells} ${payload.cells === 1 ? "cell" : "cells"} changed.`
          : `You chose not to apply ${payload.title}.`}
      </Decided>
    );
  return (
    <section className="chat-proposal is-edits" aria-label={payload.title}>
      <header>
        <span className="chat-proposal-kicker">Needs your approval</span>
        <strong>
          {who}: {payload.title}
        </strong>
        <small className="chat-edits-count">
          {payload.cells} {payload.cells === 1 ? "cell" : "cells"}
          {payload.new_sheets?.length
            ? `, new ${payload.new_sheets.length === 1 ? "sheet" : "sheets"} ${payload.new_sheets.join(", ")}`
            : ""}
        </small>
      </header>
      <p className="chat-proposal-why">
        <Rich
          text={proposal.rationale}
          sheets={sheets}
          sheet={sheet}
          onOpen={(p) => onOpen(p)}
        />
      </p>
      {(payload.fills ?? []).map((fill) => (
        <div key={fill.range} className="chat-fill">
          <span className="chat-fill-head">
            Fills {chip(fill.range)} with <code>{fill.formula}</code>
          </span>
          <span className="chat-fill-sample">
            {fill.sample.map((cell) => (
              <span key={cell.cell}>
                <small>{cell.cell.split("!")[1]}</small>
                {cell.value || "Empty"}
              </span>
            ))}
            {fill.cells > fill.sample.length && (
              <span className="is-more">
                and {fill.cells - fill.sample.length} more
              </span>
            )}
          </span>
        </div>
      ))}
      {changes.length > 0 && (
        <div className="chat-copy-changes">
          <span>
            {changes.length} {changes.length === 1 ? "cell" : "cells"} set
          </span>
          <ul>
            {shown.map((change) => (
              <li key={change.cell}>
                {chip(change.cell)}
                <span className="chat-copy-before">
                  {change.beforeValue || change.before || "Empty"}
                </span>
                <span aria-hidden="true">→</span>
                <span className="chat-copy-after">
                  {change.afterValue || change.after || "Empty"}
                </span>
              </li>
            ))}
          </ul>
          {changes.length > 6 && (
            <button
              type="button"
              className="chat-text-button"
              onClick={() => setAll((value) => !value)}
            >
              {all ? "Show fewer" : `Show all ${changes.length}`}
            </button>
          )}
        </div>
      )}
      {stale && (
        <p className="chat-note">
          The workbook changed since this was suggested. Ask again for a fresh
          one.
        </p>
      )}
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          disabled={busy || stale}
          onClick={() => onDecision(proposal.id, true)}
        >
          Apply changes
        </button>
        <button
          type="button"
          className="chat-text-button"
          disabled={busy}
          onClick={() => onDecision(proposal.id, false)}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

/** Cells tidied: what each step does, and the first few as they change. */
function TidyCard({
  proposal,
  who,
  stale,
  sheets,
  sheet,
  busy,
  onOpen,
  onDecision,
}: {
  proposal: AgentProposal;
  who: string;
  stale: boolean;
  sheets: string[];
  sheet: string;
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onDecision: (id: string, approve: boolean) => void;
}) {
  const payload = proposal.payload as unknown as {
    title: string;
    changed: number;
    steps: {
      range: string;
      did: string;
      changed: number;
      formulas: number;
      samples: { cell: string; before: string; after: string }[];
    }[];
  };
  const steps = payload.steps ?? [];
  const chip = (ref: string) => {
    const place = placeOf(ref.split(":")[0], sheets);
    return place ? (
      <button
        type="button"
        className="chat-chip is-cell"
        onClick={() => onOpen(place)}
      >
        {ref}
      </button>
    ) : (
      <code>{ref}</code>
    );
  };
  if (proposal.status !== "pending")
    return (
      <Decided proposal={proposal}>
        {proposal.status === "approved"
          ? `Done: ${payload.title}. ${payload.changed} ${payload.changed === 1 ? "cell" : "cells"} tidied.`
          : `Nothing was tidied. ${who} won’t suggest that again.`}
      </Decided>
    );
  return (
    <section className="chat-proposal is-format" aria-label={payload.title}>
      <header>
        <span className="chat-proposal-kicker">Needs your approval</span>
        <strong>
          {who}: {payload.title}
        </strong>
        <small className="chat-edits-count">
          {payload.changed} {payload.changed === 1 ? "cell" : "cells"}, formulas
          left as they are
        </small>
      </header>
      <p className="chat-proposal-why">
        <Rich
          text={proposal.rationale}
          sheets={sheets}
          sheet={sheet}
          onOpen={(p) => onOpen(p)}
        />
      </p>
      <ul className="chat-format-looks">
        {steps.map((step) => (
          <li key={`${step.range}:${step.did}`}>
            <span className="chat-format-head">
              {chip(step.range)} {step.did}
              {step.changed === 0 ? ", nothing to change" : ""}
            </span>
            {step.samples?.length > 0 && (
              <ul className="chat-tidy-samples">
                {step.samples.map((sample) => (
                  <li key={sample.cell}>
                    <small>{sample.cell.split("!")[1]}</small>
                    <span className="chat-copy-before">
                      {sample.before || "Empty"}
                    </span>
                    <span aria-hidden="true">→</span>
                    <span className="chat-copy-after">{sample.after}</span>
                  </li>
                ))}
                {step.changed > step.samples.length && (
                  <li className="is-more">
                    <span>and {step.changed - step.samples.length} more</span>
                  </li>
                )}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {stale && (
        <p className="chat-note">
          The workbook changed since this was suggested. Ask again for a fresh
          one.
        </p>
      )}
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          disabled={busy || stale}
          onClick={() => onDecision(proposal.id, true)}
        >
          Tidy them
        </button>
        <button
          type="button"
          className="chat-text-button"
          disabled={busy}
          onClick={() => onDecision(proposal.id, false)}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

/** What a range is allowed to hold, and what already disagrees with it. */
function EntryRulesCard({
  proposal,
  who,
  stale,
  sheets,
  sheet,
  busy,
  onOpen,
  onDecision,
}: {
  proposal: AgentProposal;
  who: string;
  stale: boolean;
  sheets: string[];
  sheet: string;
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onDecision: (id: string, approve: boolean) => void;
}) {
  const payload = proposal.payload as unknown as {
    title: string;
    rules: {
      range: string;
      takes: string;
      cells: number;
      broken: number;
      breaks: { cell: string; value: string; why: string }[];
    }[];
  };
  const rules = payload.rules ?? [];
  const chip = (ref: string) => {
    const place = placeOf(ref.split(":")[0], sheets);
    return place ? (
      <button
        type="button"
        className="chat-chip is-cell"
        onClick={() => onOpen(place)}
      >
        {ref}
      </button>
    ) : (
      <code>{ref}</code>
    );
  };
  if (proposal.status !== "pending")
    return (
      <Decided proposal={proposal}>
        {proposal.status === "approved"
          ? `Done: ${payload.title}.`
          : `No rules were set. ${who} won’t suggest that again.`}
      </Decided>
    );
  return (
    <section className="chat-proposal is-format" aria-label={payload.title}>
      <header>
        <span className="chat-proposal-kicker">Needs your approval</span>
        <strong>
          {who}: {payload.title}
        </strong>
        <small className="chat-edits-count">
          what these cells may hold, from now on
        </small>
      </header>
      <p className="chat-proposal-why">
        <Rich
          text={proposal.rationale}
          sheets={sheets}
          sheet={sheet}
          onOpen={(p) => onOpen(p)}
        />
      </p>
      <ul className="chat-format-looks">
        {rules.map((rule) => (
          <li key={rule.range}>
            <span className="chat-format-head">
              {chip(rule.range)} takes {rule.takes}
            </span>
            {rule.broken > 0 && (
              <>
                <span className="chat-format-head">
                  {rule.broken} {rule.broken === 1 ? "cell" : "cells"} in it
                  {rule.broken === 1 ? " holds" : " hold"} something else today,
                  and {rule.broken === 1 ? "stays" : "stay"} until you change{" "}
                  {rule.broken === 1 ? "it" : "them"}
                </span>
                <span className="chat-fill-sample">
                  {rule.breaks.map((broken) => (
                    <span key={broken.cell}>
                      <small>{broken.cell.split("!")[1]}</small>
                      {broken.value || "Empty"}
                    </span>
                  ))}
                  {rule.broken > rule.breaks.length && (
                    <span className="is-more">
                      and {rule.broken - rule.breaks.length} more
                    </span>
                  )}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      {stale && (
        <p className="chat-note">
          The workbook changed since this was suggested. Ask again for a fresh
          one.
        </p>
      )}
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          disabled={busy || stale}
          onClick={() => onDecision(proposal.id, true)}
        >
          Set the rules
        </button>
        <button
          type="button"
          className="chat-text-button"
          disabled={busy}
          onClick={() => onDecision(proposal.id, false)}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

/** A table summarised the way a pivot table summarises one: where it
 *  goes, its headings, and the first lines as they will read. */
function SummaryCard({
  proposal,
  who,
  stale,
  sheets,
  sheet,
  busy,
  onOpen,
  onDecision,
}: {
  proposal: AgentProposal;
  who: string;
  stale: boolean;
  sheets: string[];
  sheet: string;
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onDecision: (id: string, approve: boolean) => void;
}) {
  const payload = proposal.payload as unknown as {
    title: string;
    sheet: string;
    newSheet: string;
    range: string;
    headings: string[];
    groups: number;
    rows: number;
    shown: { key: string; rows: number; values: string[] }[];
    totals: string[];
  };
  const shown = payload.shown ?? [];
  const headings = payload.headings ?? [];
  if (proposal.status !== "pending")
    return (
      <Decided proposal={proposal}>
        {proposal.status === "approved"
          ? `Done: ${payload.title}, at ${payload.range}.`
          : `No summary was written. ${who} won’t suggest that again.`}
      </Decided>
    );
  const place = placeOf(payload.range.split(":")[0], sheets);
  return (
    <section className="chat-proposal is-summary" aria-label={payload.title}>
      <header>
        <span className="chat-proposal-kicker">Needs your approval</span>
        <strong>
          {who}: {payload.title}
        </strong>
        <small className="chat-edits-count">
          {payload.groups} {payload.groups === 1 ? "line" : "lines"} from{" "}
          {payload.rows} {payload.rows === 1 ? "row" : "rows"}
          {payload.newSheet
            ? `, on a new sheet called ${payload.newSheet}`
            : place
              ? `, at ${payload.range}`
              : ""}
        </small>
      </header>
      <p className="chat-proposal-why">
        <Rich
          text={proposal.rationale}
          sheets={sheets}
          sheet={sheet}
          onOpen={(p) => onOpen(p)}
        />
      </p>
      <table className="chat-summary-preview">
        <thead>
          <tr>
            {headings.map((heading) => (
              <th key={heading}>{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((line) => (
            <tr key={line.key}>
              <td>{line.key}</td>
              <td>{line.rows}</td>
              {line.values.map((value, at) => (
                <td key={headings[at + 2] ?? at}>{value}</td>
              ))}
            </tr>
          ))}
          {payload.groups > shown.length && (
            <tr className="is-more">
              <td colSpan={headings.length}>
                and {payload.groups - shown.length} more
              </td>
            </tr>
          )}
          <tr className="is-total">
            <td>Total</td>
            <td>{payload.rows}</td>
            {(payload.totals ?? []).map((value, at) => (
              <td key={headings[at + 2] ?? at}>{value}</td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="chat-note">
        Every number is a formula over the rows it came from, so it follows them
        as they change.
      </p>
      {stale && (
        <p className="chat-note">
          The workbook changed since this was suggested. Ask again for a fresh
          one.
        </p>
      )}
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          disabled={busy || stale}
          onClick={() => onDecision(proposal.id, true)}
        >
          Write the summary
        </button>
        <button
          type="button"
          className="chat-text-button"
          disabled={busy}
          onClick={() => onDecision(proposal.id, false)}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

/**
 * A reconciliation offered up to be filed. What matters on the card is
 * not that it was done but what it found, so the counts lead and the
 * verdict is in the words the reconciliation itself used.
 */
function TieOutCard({
  proposal,
  who,
  stale,
  sheets,
  sheet,
  busy,
  onOpen,
  onDecision,
}: {
  proposal: AgentProposal;
  who: string;
  stale: boolean;
  sheets: string[];
  sheet: string;
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onDecision: (id: string, approve: boolean) => void;
}) {
  const payload = proposal.payload as unknown as {
    title: string;
    sheet: string;
    newSheet: boolean;
    range: string;
    deposits: number;
    tied: number;
    needsADecision: number;
    unexplained: number;
    said: string[];
  };
  if (proposal.status !== "pending")
    return (
      <Decided proposal={proposal}>
        {proposal.status === "approved"
          ? `Done: ${payload.title}, on ${payload.sheet}.`
          : `Nothing was written down. ${who} won’t suggest that again.`}
      </Decided>
    );
  const place = placeOf(payload.range.split(":")[0], sheets);
  return (
    <section className="chat-proposal is-summary" aria-label={payload.title}>
      <header>
        <span className="chat-proposal-kicker">Needs your approval</span>
        <strong>
          {who}: {payload.title}
        </strong>
        <small className="chat-edits-count">
          {payload.tied} of {payload.deposits}{" "}
          {payload.deposits === 1 ? "deposit ties" : "deposits tie"}
          {payload.needsADecision
            ? `, ${payload.needsADecision} needing you`
            : ""}
          {payload.newSheet
            ? `, on a new sheet called ${payload.sheet}`
            : place
              ? `, on ${payload.sheet}`
              : ""}
        </small>
      </header>
      <p className="chat-proposal-why">
        <Rich
          text={proposal.rationale}
          sheets={sheets}
          sheet={sheet}
          onOpen={(p) => onOpen(p)}
        />
      </p>
      <ul className="chat-tieout-says">
        {(payload.said ?? []).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="chat-note">
        Every amount on it points at the row it came from, so it follows those
        rows as they change and stops tying by itself if one of them does.
      </p>
      {stale && (
        <p className="chat-note">
          The workbook changed since this was suggested. Ask again for a fresh
          one.
        </p>
      )}
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          disabled={busy || stale}
          onClick={() => onDecision(proposal.id, true)}
        >
          Write it down
        </button>
        <button
          type="button"
          className="chat-text-button"
          disabled={busy}
          onClick={() => onDecision(proposal.id, false)}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

/** Rows and columns added or taken out: each step in a line, and what
 *  the rows that go are holding. */
function StructureCard({
  proposal,
  who,
  stale,
  sheets,
  sheet,
  busy,
  onOpen,
  onDecision,
}: {
  proposal: AgentProposal;
  who: string;
  stale: boolean;
  sheets: string[];
  sheet: string;
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onDecision: (id: string, approve: boolean) => void;
}) {
  const payload = proposal.payload as unknown as {
    title: string;
    steps: { what: string; sheet: string }[];
    deletes: {
      where: string;
      holds: { cell: string; value: string }[];
      more: number;
    }[];
    duplicates: {
      range: string;
      removed: number;
      rows: { row: number; first: number; holds: string }[];
    }[];
    removedRows: number;
  };
  const steps = payload.steps ?? [];
  const deletes = (payload.deletes ?? []).filter((d) => d.holds?.length);
  const duplicates = (payload.duplicates ?? []).filter((d) => d.removed);
  if (proposal.status !== "pending")
    return (
      <Decided proposal={proposal}>
        {proposal.status === "approved"
          ? `Done: ${payload.title}.`
          : `Nothing was added or removed. ${who} won’t suggest that again.`}
      </Decided>
    );
  return (
    <section className="chat-proposal is-format" aria-label={payload.title}>
      <header>
        <span className="chat-proposal-kicker">Needs your approval</span>
        <strong>
          {who}: {payload.title}
        </strong>
        {payload.removedRows > 0 && (
          <small className="chat-edits-count">
            {payload.removedRows}{" "}
            {payload.removedRows === 1 ? "row goes" : "rows go"}
          </small>
        )}
      </header>
      <p className="chat-proposal-why">
        <Rich
          text={proposal.rationale}
          sheets={sheets}
          sheet={sheet}
          onOpen={(p) => onOpen(p)}
        />
      </p>
      <ul className="chat-format-looks">
        {steps.map((step) => (
          <li key={`${step.sheet}:${step.what}`}>
            <span className="chat-format-head">
              <code>{step.sheet}</code> {step.what}
            </span>
          </li>
        ))}
        {deletes.map((gone) => (
          <li key={`gone:${gone.where}`}>
            <span className="chat-format-head">{gone.where} holds</span>
            <span className="chat-fill-sample">
              {gone.holds.map((cell) => (
                <span key={cell.cell}>
                  <small>{cell.cell.split("!")[1]}</small>
                  {cell.value}
                </span>
              ))}
              {gone.more > 0 && (
                <span className="is-more">and {gone.more} more</span>
              )}
            </span>
          </li>
        ))}
        {duplicates.map((found) => (
          <li key={`dupe:${found.range}`}>
            <span className="chat-format-head">
              repeats in <code>{found.range}</code>, the first of each stays
            </span>
            <span className="chat-fill-sample">
              {found.rows.map((row) => (
                <span key={row.row}>
                  <small>row {row.row}</small>
                  {row.holds}
                </span>
              ))}
              {found.removed > found.rows.length && (
                <span className="is-more">
                  and {found.removed - found.rows.length} more
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {stale && (
        <p className="chat-note">
          The workbook changed since this was suggested. Ask again for a fresh
          one.
        </p>
      )}
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          disabled={busy || stale}
          onClick={() => onDecision(proposal.id, true)}
        >
          Apply changes
        </button>
        <button
          type="button"
          className="chat-text-button"
          disabled={busy}
          onClick={() => onDecision(proposal.id, false)}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

/** How a range will look: what it wears, and how its first cells read
 *  once it is on. Nothing it holds changes. */
function FormatCard({
  proposal,
  who,
  stale,
  sheets,
  sheet,
  busy,
  onOpen,
  onDecision,
}: {
  proposal: AgentProposal;
  who: string;
  stale: boolean;
  sheets: string[];
  sheet: string;
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onDecision: (id: string, approve: boolean) => void;
}) {
  const payload = proposal.payload as unknown as {
    title: string;
    cells: number;
    looks: {
      range: string;
      change: string;
      cells: number;
      samples: { cell: string; before: string; after: string }[];
    }[];
    rules: { range: string; change: string }[];
  };
  const looks = payload.looks ?? [];
  const rules = payload.rules ?? [];
  const chip = (ref: string) => {
    const place = placeOf(ref.split(":")[0], sheets);
    return place ? (
      <button
        type="button"
        className="chat-chip is-cell"
        onClick={() => onOpen(place)}
      >
        {ref}
      </button>
    ) : (
      <code>{ref}</code>
    );
  };
  if (proposal.status !== "pending")
    return (
      <Decided proposal={proposal}>
        {proposal.status === "approved"
          ? `Done: ${payload.title}.`
          : `You chose not to apply ${payload.title}.`}
      </Decided>
    );
  return (
    <section className="chat-proposal is-format" aria-label={payload.title}>
      <header>
        <span className="chat-proposal-kicker">Needs your approval</span>
        <strong>
          {who}: {payload.title}
        </strong>
        <small className="chat-edits-count">
          the look only, nothing it holds changes
        </small>
      </header>
      <p className="chat-proposal-why">
        <Rich
          text={proposal.rationale}
          sheets={sheets}
          sheet={sheet}
          onOpen={(p) => onOpen(p)}
        />
      </p>
      <ul className="chat-format-looks">
        {looks.map((look) => (
          <li key={look.range}>
            <span className="chat-format-head">
              {chip(look.range)} {look.change}
            </span>
            {look.samples?.length > 0 && (
              <span className="chat-fill-sample">
                {look.samples.map((sample) => (
                  <span key={sample.cell}>
                    <small>{sample.cell.split("!")[1]}</small>
                    {sample.after}
                  </span>
                ))}
              </span>
            )}
          </li>
        ))}
        {rules.map((rule) => (
          <li key={`rule:${rule.range}:${rule.change}`}>
            <span className="chat-format-head">
              {chip(rule.range)} {rule.change}
            </span>
          </li>
        ))}
      </ul>
      {stale && (
        <p className="chat-note">
          The workbook changed since this was suggested. Ask again for a fresh
          one.
        </p>
      )}
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          disabled={busy || stale}
          onClick={() => onDecision(proposal.id, true)}
        >
          Apply the look
        </button>
        <button
          type="button"
          className="chat-text-button"
          disabled={busy}
          onClick={() => onDecision(proposal.id, false)}
        >
          Not now
        </button>
      </div>
    </section>
  );
}

type CopyChange = {
  cell: string;
  before: string;
  beforeValue: string;
  after: string;
  afterValue: string;
};

/** A new workbook made from this one: its name, each change, what clears. */
function CopyCard({
  proposal,
  who,
  stale,
  sheets,
  sheet,
  busy,
  onOpen,
  onDecision,
}: {
  proposal: AgentProposal;
  who: string;
  stale: boolean;
  sheets: string[];
  sheet: string;
  busy: boolean;
  onOpen: (place: Place | null) => void;
  onDecision: (id: string, approve: boolean) => void;
}) {
  const payload = proposal.payload as unknown as {
    name: string;
    from: string;
    changes: CopyChange[];
    clear: string[];
    cleared: number;
  };
  const [all, setAll] = useState(false);
  const changes = payload.changes ?? [];
  const shown = all ? changes : changes.slice(0, 6);
  if (proposal.status !== "pending")
    return (
      <Decided proposal={proposal}>
        {proposal.status === "approved"
          ? `Made ${payload.name}. ${payload.from} is kept in your workbooks.`
          : `You chose not to make ${payload.name}.`}
      </Decided>
    );
  return (
    <section
      className="chat-proposal is-copy"
      aria-label={`Make ${payload.name}`}
    >
      <header>
        <span className="chat-proposal-kicker">Needs your approval</span>
        <strong>
          {who} will make{" "}
          <span className="chat-copy-name">
            <FileSpreadsheet size={14} strokeWidth={1.75} aria-hidden="true" />
            {payload.name}
          </span>{" "}
          from this one
        </strong>
      </header>
      <p className="chat-proposal-why">
        <Rich
          text={proposal.rationale}
          sheets={sheets}
          sheet={sheet}
          onOpen={(p) => onOpen(p)}
        />
      </p>
      {changes.length > 0 && (
        <div className="chat-copy-changes">
          <span>
            {changes.length} {changes.length === 1 ? "change" : "changes"}
          </span>
          <ul>
            {shown.map((change) => {
              const place = placeOf(change.cell, sheets);
              return (
                <li key={change.cell}>
                  {place ? (
                    <button
                      type="button"
                      className="chat-chip is-cell"
                      onClick={() => onOpen(place)}
                    >
                      {change.cell}
                    </button>
                  ) : (
                    <code>{change.cell}</code>
                  )}
                  <span className="chat-copy-before">
                    {change.beforeValue || change.before || "Empty"}
                  </span>
                  <span aria-hidden="true">→</span>
                  <span className="chat-copy-after">
                    {change.afterValue || change.after || "Empty"}
                  </span>
                </li>
              );
            })}
          </ul>
          {changes.length > 6 && (
            <button
              type="button"
              className="chat-text-button"
              onClick={() => setAll((value) => !value)}
            >
              {all ? "Show fewer" : `Show all ${changes.length}`}
            </button>
          )}
        </div>
      )}
      {payload.cleared > 0 && (
        <p className="chat-note">
          Clears {payload.cleared} typed{" "}
          {payload.cleared === 1 ? "entry" : "entries"} in{" "}
          {payload.clear.join(", ")} so the new ones can go in. Formulas stay.
        </p>
      )}
      {stale && (
        <p className="chat-note">
          The workbook changed since this was suggested. Ask again for a fresh
          one.
        </p>
      )}
      <div className="chat-proposal-actions">
        <button
          type="button"
          className="chat-approve"
          disabled={busy || stale}
          onClick={() => onDecision(proposal.id, true)}
        >
          Make {payload.name}
        </button>
        <button
          type="button"
          className="chat-text-button"
          disabled={busy}
          onClick={() => onDecision(proposal.id, false)}
        >
          Not now
        </button>
      </div>
      <p className="chat-note">
        {payload.from} stays exactly as it is, in your workbooks.
      </p>
    </section>
  );
}

/** On a question nobody else sees. */
const OnlyYou = () => (
  <span className="chat-ask-who">
    <Icon name="unseen" size={15} />
    Only you see this
  </span>
);

function LiveTurn({
  data,
  quiet,
  question,
  agent,
  events,
  started,
  sheets,
  onOpen,
  onStop,
}: {
  data: WorkspaceData;
  /** Nobody else sees it. */
  quiet: boolean;
  question: string;
  agent: AgentMode;
  events: { detail: string; name: string }[];
  started?: string;
  sheets: string[];
  onOpen: (place: Place | null) => void;
  onStop: () => void;
}) {
  const def = agent === "team" ? agentDef(data, "fin") : agentDef(data, agent);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const since = started
    ? Math.max(0, Math.round((now - Date.parse(started)) / 1000))
    : 0;
  const latest = events.at(-1);
  // The four before it. Enough to see where it has been, not so many that
  // the question being answered scrolls off the top.
  const done = events.slice(Math.max(0, events.length - 5), -1);
  return (
    <li className="chat-turn">
      {isAutomaticQuestion(question) ? (
        <p className="chat-auto">
          {agentLabel(data, agent)} is checking the workbook on its own
        </p>
      ) : (
        <div className="chat-ask">
          {quiet && <OnlyYou />}
          <p>{question}</p>
        </div>
      )}
      <article
        className="chat-reply is-live"
        style={
          { "--chat-agent": def ? agentColor(def) : "#f2935f" } as CSSProperties
        }
        aria-live="polite"
      >
        <header className="chat-reply-head">
          <AgentFace def={def} size={22} state="working" />
          <strong>{agentLabel(data, agent)}</strong>
          <span className="chat-working">
            Working{since ? ` for ${since}s` : ""}
          </span>
          <button
            type="button"
            className="chat-stop"
            onClick={onStop}
            aria-label="Stop"
          >
            <Square size={10} strokeWidth={0} fill="currentColor" />
            Stop
          </button>
        </header>
        {/* What it has done, not only what it is doing. One line that
            kept replacing itself told you it was alive and nothing else;
            on a run of several minutes you want to see the work pile up,
            and to read what it found two steps ago without waiting for
            the end. The last few, because the whole list belongs in the
            record rather than under the question being asked. */}
        {done.length > 0 && (
          <ol className="chat-live-done">
            {done.map((event, index) => (
              <li key={index}>
                <Rich
                  text={event.detail || event.name}
                  sheets={sheets}
                  sheet={sheets[0] ?? ""}
                  onOpen={onOpen}
                />
              </li>
            ))}
          </ol>
        )}
        <p className="chat-live-step">
          {latest ? (
            <Rich
              text={latest.detail || latest.name}
              sheets={sheets}
              sheet={sheets[0] ?? ""}
              onOpen={onOpen}
            />
          ) : (
            "Reading the workbook…"
          )}
        </p>
      </article>
    </li>
  );
}

function ChatComposer({
  value,
  agents,
  onlyMe,
  quietNote,
  workbooks,
  onChange,
  onSend,
  onStop,
  running,
  disabled,
  placeholder,
  picker,
  onAttach,
  more,
  attachment,
  reading,
  about,
  changing,
}: {
  value: string;
  /** Who can be called with @. */
  agents: AgentOption[];
  onlyMe?: ChatHomeProps["onlyMe"];
  /** What a private question means for this one. */
  quietNote?: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  running: boolean;
  disabled: boolean;
  placeholder: string;
  picker: ReactNode;
  onAttach: () => void;
  /** What else can be had here, after bringing a file. */
  more: MenuItem[];
  /** A document riding with the message, above the text. */
  attachment?: ReactNode;
  /** A document is still being read: sending waits for it. */
  reading?: boolean;
  /** The selected range a question goes with, shown so it is no surprise. */
  about?: string;
  /** The dashboard the question changes, when there is one. */
  changing?: { title: string; onClear?: () => void };
  /** The owner's other workbooks, which @ points at. */
  workbooks?: { id: string; name: string }[];
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  // What is being typed after an @, if anything: the agents and then the
  // workbooks with that in their names are offered, and picking one writes
  // its name in.
  const [typing, setTyping] = useState<{ at: number; text: string } | null>(
    null,
  );
  const [active, setActive] = useState(0);
  const list = useId();
  const starts = typing?.text.toLowerCase() ?? "";
  const offered = typing
    ? [
        ...agents
          .filter((one) => one.label.toLowerCase().includes(starts))
          .slice(0, 6)
          .map((one) => ({
            key: `agent ${one.value}`,
            name: one.label,
            about: one.unavailable ?? one.role,
            agent: one as AgentOption | null,
          })),
        ...(workbooks ?? [])
          .filter((book) => book.name.toLowerCase().includes(starts))
          .slice(0, 4)
          .map((book) => ({
            key: `book ${book.id}`,
            name: book.name,
            about: "Workbook",
            agent: null,
          })),
      ]
    : [];
  useEffect(() => setActive(0), [starts, typing?.at]);
  useEffect(() => {
    if (typing)
      document
        .getElementById(`${list}-${active}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [active, typing, list]);
  const mentioning = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const at = before.lastIndexOf("@");
    if (at < 0 || (at > 0 && /[\w)]/.test(before[at - 1]))) return null;
    const typed = before.slice(at + 1);
    return typed.length > 40 || typed.includes("\n")
      ? null
      : { at, text: typed };
  };
  const mention = (name: string) => {
    if (!typing) return;
    const el = input.current;
    const caret = el?.selectionStart ?? value.length;
    const next = `${value.slice(0, typing.at)}@${name} ${value.slice(caret)}`;
    onChange(next);
    setTyping(null);
    requestAnimationFrame(() => {
      el?.focus();
      const to = typing.at + name.length + 2;
      el?.setSelectionRange(to, to);
    });
  };
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = Math.min(200, el.scrollHeight) + "px";
  }, [value]);
  return (
    <form
      className="chat-composer"
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
    >
      {attachment}
      {about && (
        <span className="chat-about" aria-label={`Asking about ${about}`}>
          About <code>{about}</code>
        </span>
      )}
      {changing && (
        <span
          className="chat-about"
          aria-label={`Changing the dashboard ${changing.title}`}
        >
          Changing <code>{changing.title}</code>
          {changing.onClear && (
            <button
              type="button"
              className="chat-about-clear"
              aria-label="Make a new dashboard instead"
              onClick={changing.onClear}
            >
              ×
            </button>
          )}
        </span>
      )}
      {offered.length > 0 && (
        <ul
          className="chat-mentions"
          role="listbox"
          id={list}
          aria-label="Agents and workbooks"
        >
          {offered.map((one, index) => (
            <li
              key={one.key}
              id={`${list}-${index}`}
              role="option"
              aria-selected={index === active}
              onPointerEnter={() => setActive(index)}
              onMouseDown={(event) => {
                event.preventDefault();
                mention(one.name);
              }}
            >
              {one.agent ? (
                <AgentFace
                  def={one.agent.def}
                  pair={one.agent.pair}
                  size={22}
                />
              ) : (
                <Icon name="sheet" size={18} />
              )}
              <strong>{one.name}</strong>
              <small>{one.about}</small>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={input}
        rows={1}
        value={value}
        placeholder={placeholder}
        aria-label="Message"
        disabled={disabled}
        aria-describedby={quietNote ? `${list}-quiet` : undefined}
        aria-controls={offered.length ? list : undefined}
        aria-activedescendant={offered.length ? `${list}-${active}` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          setTyping(
            mentioning(event.target.value, event.target.selectionStart ?? 0),
          );
        }}
        onBlur={() => setTyping(null)}
        onKeyDown={(event) => {
          if (
            offered.length &&
            (event.key === "ArrowDown" || event.key === "ArrowUp")
          ) {
            event.preventDefault();
            const by = event.key === "ArrowDown" ? 1 : -1;
            setActive((at) => (at + by + offered.length) % offered.length);
            return;
          }
          if (event.key === "Tab" && offered.length && !event.shiftKey) {
            event.preventDefault();
            mention(offered[active].name);
            return;
          }
          if (event.key === "Escape" && typing) {
            event.preventDefault();
            setTyping(null);
            return;
          }
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            // The one that is marked, when one is being named.
            if (offered.length) mention(offered[active].name);
            else onSend();
          }
        }}
      />
      {quietNote && (
        <p className="chat-quiet" id={`${list}-quiet`}>
          {quietNote}
        </p>
      )}
      <div className="chat-composer-row">
        {picker}
        {onlyMe && (
          <button
            type="button"
            className="chat-audience"
            aria-pressed={onlyMe.on}
            title={
              onlyMe.on
                ? "Only you will see it. Press to ask in front of everybody"
                : "Everybody here sees what is asked. Press to ask for yourself"
            }
            onClick={() => onlyMe.set(!onlyMe.on)}
          >
            <Icon name="unseen" size={16} />
            Only me
          </button>
        )}
        <Menu
          label="Add or open something"
          className="chat-icon-button"
          trigger={<Icon name="add" size={18} />}
          items={[
            {
              label: "Attach a file",
              description: "A bill or statement to check, or a workbook",
              icon: "attach",
              onSelect: onAttach,
            },
            ...more,
          ]}
        />
        {running ? (
          <button
            type="button"
            className="chat-send is-stop"
            aria-label="Stop"
            onClick={onStop}
          >
            <Square size={12} strokeWidth={0} fill="currentColor" />
          </button>
        ) : (
          <button
            type="submit"
            className="chat-send"
            aria-label="Send"
            disabled={disabled || reading || !value.trim()}
          >
            <ArrowUp size={17} strokeWidth={2} />
          </button>
        )}
      </div>
    </form>
  );
}

/** What this conversation works on and makes, beside it on wide screens. */
function Outputs({
  data,
  model,
  workbookName,
  onOpen,
  onOpenDashboard,
  onDownloadOriginal,
}: {
  data: WorkspaceData;
  model: Model | null;
  workbookName: string;
  onOpen: () => void;
  onOpenDashboard: (id: string) => void;
  onDownloadOriginal?: () => void;
}) {
  const sheets = model?.getWorksheetsProperties() ?? [];
  return (
    <aside className="chat-outputs" aria-label="Files">
      <h2>Files</h2>
      <button type="button" className="chat-file" onClick={onOpen}>
        <span className="chat-file-thumb" aria-hidden="true">
          {model ? <Thumb model={model} /> : <FileSpreadsheet size={22} />}
        </span>
        <span className="chat-file-text">
          <strong>{workbookName}</strong>
          <small>
            {sheets.length} {sheets.length === 1 ? "sheet" : "sheets"} · Version{" "}
            {data.revision}
          </small>
        </span>
      </button>
      {(data.dashboards ?? [])
        .slice()
        .reverse()
        .map((dashboard) => (
          <button
            key={dashboard.id}
            type="button"
            className="chat-file"
            onClick={() => onOpenDashboard(dashboard.id)}
          >
            <span className="chat-file-thumb is-dashboard" aria-hidden="true">
              <BarChart3 size={20} strokeWidth={1.6} />
            </span>
            <span className="chat-file-text">
              <strong>{dashboard.title}</strong>
              <small>
                Dashboard · {dashboard.charts.length}{" "}
                {dashboard.charts.length === 1 ? "chart" : "charts"}
              </small>
            </span>
          </button>
        ))}
      {data.importedOriginalId && onDownloadOriginal && (
        <button
          type="button"
          className="chat-file is-quiet"
          onClick={onDownloadOriginal}
        >
          <span className="chat-file-thumb is-icon" aria-hidden="true">
            <Download size={16} strokeWidth={1.75} />
          </span>
          <span className="chat-file-text">
            <strong>Original upload</strong>
            <small>As it arrived, untouched</small>
          </span>
        </button>
      )}
    </aside>
  );
}

/** A thumbnail of the first sheet: its first rows, drawn small. */
function Thumb({ model }: { model: Model }) {
  const rows = Array.from({ length: 9 }, (_, i) => i + 1);
  const columns = Array.from({ length: 5 }, (_, i) => i + 1);
  return (
    <span className="chat-thumb">
      {rows.map((row) => (
        <span key={row} className="chat-thumb-row">
          {columns.map((column) => {
            const { style } = model.getCellStyle(0, row, column);
            const value = model.getFormattedCellValue(0, row, column);
            return (
              <span
                key={column}
                className={value ? "is-filled" : undefined}
                style={{
                  background: fillOf(colourOf(model, style.fill.color)),
                  fontWeight: style.font.b ? 700 : undefined,
                }}
              >
                {value.slice(0, 6)}
              </span>
            );
          })}
        </span>
      ))}
    </span>
  );
}
