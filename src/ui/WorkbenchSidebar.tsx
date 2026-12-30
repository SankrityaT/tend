"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Keys } from "@/components/menus/keys";
import type { WorkspaceData } from "../types";
import type { WorkspaceRoute } from "../navigation";
import { BrandMark } from "./Brand";
import { Icon, type IconName } from "./Icon";
import { Menu, type MenuItem } from "./Menu";
import {
  ContextMenu,
  menuPosition,
  type ContextMenuState,
} from "./ContextMenu";
import "./workbench-sidebar.css";

export type WorkbenchSidebarProps = {
  data: WorkspaceData & { projectWorkbookHidden?: boolean };
  route: WorkspaceRoute;
  projectId: string;
  independent: boolean;
  reviewCount: number;
  /** How many things about the books need a person. Shown beside the
   *  place they are, because a prompt with no visible scope cannot be
   *  judged or trusted. */
  needing?: number;
  onSettings: () => void;
  /** Columns that read like a project's cost ledger, or one already set up. */
  costRules?: boolean;
  running: boolean;
  account: { name: string; sample: boolean; test: boolean };
  /** The workspaces somebody can be in, their own first. None when there is
   *  only that one. */
  places?: { id: string | null; name: string; here: boolean }[];
  onPlace?: (id: string | null) => void;
  mobile: boolean;
  collapsed?: boolean;
  sheets?: { name: string; index: number }[];
  activeSheet?: number;
  onSelectSheet?: (index: number) => void;
  onToggleCollapsed?: () => void;
  onClose: () => void;
  onNavigate: (route: WorkspaceRoute) => void;
  /** Opens the box that finds anything here, or asks an agent. */
  onFind: () => void;
  onOpenWorkbook?: () => void;
  onCreateWorkbook?: () => void;
  onAddRecords: () => void;
  onRules: () => void;
  onGuide: () => void;
  onSignOut: () => void;
  onPrivateWorkspace: () => void;
  /** Right-click actions on a workbook row. */
  onRenameWorkbook?: (
    which: "project" | "imported",
    name: string,
  ) => Promise<boolean>;
  onExportWorkbook?: (independent: boolean) => void;
  /** Which workbooks still have the file they were imported from. */
  originals?: { project: boolean; imported: boolean };
  onDownloadOriginal?: (independent: boolean) => void;
  onDeleteWorkbook?: () => void;
  /** Right-click actions on a sheet row, run by the grid. */
  onSheetAction?: (
    action: "rename" | "add" | "delete",
    index: number,
    name?: string,
  ) => void;
  canEditSheets?: boolean;
  /** Dashboards built from the owner's workbook, listed under it. */
  dashboards?: { id: string; title: string }[];
  activeDashboard?: string;
  onOpenDashboard?: (id: string) => void;
  onRenameDashboard?: (id: string, title: string) => Promise<boolean>;
  onDeleteDashboard?: (id: string) => void;
  /** Routines saved on this workbook's chat, listed under it. */
  routines?: { id: string; title: string; due: boolean }[];
  onRunRoutine?: (id: string) => void;
  onRenameRoutine?: (id: string, title: string) => Promise<boolean>;
  onDeleteRoutine?: (id: string) => void;
};

/** One place in Tend: a row in the open sidebar, an icon in the narrow one. */
type Place = {
  id: string;
  name: string;
  icon: IconName;
  on: boolean;
  /** Something waits there, said as a number. */
  waits?: number;
  /** For whoever can't see the number. */
  says?: string;
  /** An agent is at work there this moment. */
  now?: boolean;
  go: () => void;
};

const LIT =
  "bg-[color-mix(in_oklab,var(--color-ink)_8%,transparent)] text-ink font-medium";
const UNLIT = "text-soft hover:bg-wash hover:text-ink";
const SMALL =
  "grid size-7 shrink-0 place-items-center rounded-lg border-0 bg-transparent p-0 text-dim hover:bg-wash hover:text-ink pointer-coarse:size-11";
const HELPER = `relative ${SMALL}`;

/* The sidebar lies on the page itself, beside the sheet of paper the work is
   on. It has two widths: a column with names, and a rail with only icons.
   Every place in Tend is in it once, and nothing else is a place. */
export function WorkbenchSidebar({
  data,
  route,
  projectId,
  independent,
  reviewCount,
  needing = 0,
  onSettings,
  costRules = false,
  running,
  account,
  places = [],
  onPlace,
  mobile,
  collapsed = false,
  sheets = [],
  activeSheet,
  onSelectSheet,
  onToggleCollapsed,
  onClose,
  onNavigate,
  onFind,
  onOpenWorkbook,
  onCreateWorkbook,
  onAddRecords,
  onRules,
  onGuide,
  onSignOut,
  onPrivateWorkspace,
  onRenameWorkbook,
  onExportWorkbook,
  originals,
  onDownloadOriginal,
  onDeleteWorkbook,
  onSheetAction,
  canEditSheets = false,
  dashboards = [],
  activeDashboard,
  onOpenDashboard,
  onRenameDashboard,
  onDeleteDashboard,
  routines = [],
  onRunRoutine,
  onRenameRoutine,
  onDeleteRoutine,
}: WorkbenchSidebarProps) {
  const [menu, setMenu] = useState<ContextMenuState>(null);
  // One row at a time can be renamed in place.
  const [renaming, setRenaming] = useState<
    | { workbook: "project" | "imported" }
    | { sheet: number }
    | { dashboard: string }
    | { routine: string }
    | null
  >(null);
  const [expanded, setExpanded] = useState({
    project: !independent,
    imported: independent,
  });
  const treeId = useId();
  const project = data.projects.find((item) => item.id === projectId);
  const workbooks = [
    ...(!data.projectWorkbookHidden
      ? [
          {
            id: "project" as const,
            name: data.workbookName?.trim() || "Project workbook",
            independent: false,
          },
        ]
      : []),
    ...(data.importedWorkbook
      ? [
          {
            id: "imported" as const,
            name: data.importedName?.trim() || "Your workbook",
            independent: true,
          },
        ]
      : []),
  ];
  const currentRoute = { ...route, project: projectId, independent };
  type WorkbookEntry = (typeof workbooks)[number];
  function openWorkbookMenu(
    file: WorkbookEntry,
    event: { clientX: number; clientY: number; currentTarget: Element } | null,
    element?: Element | null,
  ) {
    const own = file.independent;
    const hasOriginal = own ? originals?.imported : originals?.project;
    setMenu({
      ...menuPosition(event, element),
      label: `${file.name} actions`,
      returnFocus: (element ?? event?.currentTarget) as HTMLElement | null,
      items: [
        {
          label: "Open",
          icon: <Icon name="next" size={15} />,
          onSelect: () =>
            navigate(
              own
                ? { view: "sheet", independent: true, project: projectId }
                : { view: "sheet", project: projectId },
            ),
        },
        {
          label: "Rename",
          icon: <Icon name="edit" size={15} />,
          disabled: !onRenameWorkbook,
          onSelect: () => setRenaming({ workbook: file.id }),
        },
        "separator",
        {
          label: "Download a copy",
          icon: <Icon name="download" size={15} />,
          hint: ".xlsx",
          disabled: !onExportWorkbook,
          onSelect: () => onExportWorkbook?.(own),
        },
        ...(hasOriginal && onDownloadOriginal
          ? [
              {
                label: "Download the original",
                icon: <Icon name="file" size={15} />,
                onSelect: () => onDownloadOriginal(own),
              },
            ]
          : []),
        ...(own
          ? [
              {
                label: "Replace with another file",
                icon: <Icon name="upload" size={15} />,
                disabled: !onOpenWorkbook,
                onSelect: () => onOpenWorkbook && act(onOpenWorkbook),
              },
              "separator" as const,
              {
                label: "Delete workbook",
                icon: <Icon name="bin" size={15} />,
                danger: true,
                disabled: !onDeleteWorkbook,
                onSelect: () => onDeleteWorkbook?.(),
              },
            ]
          : []),
      ],
    });
  }
  function openSheetMenu(
    sheet: { name: string; index: number },
    event: { clientX: number; clientY: number; currentTarget: Element } | null,
    element?: Element | null,
  ) {
    setMenu({
      ...menuPosition(event, element),
      label: `${sheet.name} actions`,
      returnFocus: (element ?? event?.currentTarget) as HTMLElement | null,
      items: [
        {
          label: "Open",
          icon: <Icon name="sheet" size={15} />,
          disabled: !onSelectSheet,
          onSelect: () => {
            onSelectSheet?.(sheet.index);
            if (mobile) onClose();
          },
        },
        {
          label: "Rename",
          icon: <Icon name="edit" size={15} />,
          disabled: !canEditSheets || !onSheetAction,
          onSelect: () => setRenaming({ sheet: sheet.index }),
        },
        {
          label: "Add a sheet",
          icon: <Icon name="add" size={15} />,
          disabled: !canEditSheets || !onSheetAction,
          onSelect: () => onSheetAction?.("add", sheet.index),
        },
        "separator",
        {
          label: "Delete sheet",
          icon: <Icon name="bin" size={15} />,
          danger: true,
          disabled: !canEditSheets || !onSheetAction || sheets.length <= 1,
          onSelect: () => onSheetAction?.("delete", sheet.index),
        },
      ],
    });
  }
  function openDashboardMenu(
    dashboard: { id: string; title: string },
    event: { clientX: number; clientY: number; currentTarget: Element } | null,
    element?: Element | null,
  ) {
    setMenu({
      ...menuPosition(event, element),
      label: `${dashboard.title} actions`,
      returnFocus: (element ?? event?.currentTarget) as HTMLElement | null,
      items: [
        {
          label: "Open",
          icon: <Icon name="chart" size={15} />,
          disabled: !onOpenDashboard,
          onSelect: () => {
            onOpenDashboard?.(dashboard.id);
            if (mobile) onClose();
          },
        },
        {
          label: "Rename",
          icon: <Icon name="edit" size={15} />,
          disabled: !onRenameDashboard,
          onSelect: () => setRenaming({ dashboard: dashboard.id }),
        },
        "separator",
        {
          label: "Delete dashboard",
          icon: <Icon name="bin" size={15} />,
          danger: true,
          disabled: !onDeleteDashboard,
          onSelect: () => onDeleteDashboard?.(dashboard.id),
        },
      ],
    });
  }
  function openRoutineMenu(
    routine: { id: string; title: string },
    event: { clientX: number; clientY: number; currentTarget: Element } | null,
    element?: Element | null,
  ) {
    setMenu({
      ...menuPosition(event, element),
      label: `${routine.title} actions`,
      returnFocus: (element ?? event?.currentTarget) as HTMLElement | null,
      items: [
        {
          label: "Run",
          icon: <Icon name="again" size={15} />,
          disabled: !onRunRoutine,
          onSelect: () => {
            onRunRoutine?.(routine.id);
            if (mobile) onClose();
          },
        },
        {
          label: "Rename",
          icon: <Icon name="edit" size={15} />,
          disabled: !onRenameRoutine,
          onSelect: () => setRenaming({ routine: routine.id }),
        },
        "separator",
        {
          label: "Delete routine",
          icon: <Icon name="bin" size={15} />,
          danger: true,
          disabled: !onDeleteRoutine,
          onSelect: () => onDeleteRoutine?.(routine.id),
        },
      ],
    });
  }
  const navigate = (next: WorkspaceRoute) => {
    onNavigate(next);
    if (mobile) onClose();
  };
  const act = (callback: () => void) => {
    callback();
    if (mobile) onClose();
  };
  useEffect(() => {
    setExpanded((current) => ({
      ...current,
      [independent ? "imported" : "project"]: true,
    }));
  }, [independent]);

  const to = (view: WorkspaceRoute["view"]) => () =>
    navigate({
      ...currentRoute,
      view,
      filter: undefined,
      dashboard: undefined,
      tab: view === "history" ? "reports" : undefined,
    });
  // Two places, for a workbook of one's own: where you ask, and what it is
  // about. Closing a month, the accounts, the versions, the agents: all of
  // that is asked for in the first, and comes to where you are.
  const views: Place[] = [
    {
      id: "home",
      name: "Home",
      icon: "chat",
      on: route.view === "home",
      now: running && !route.report,
      waits: (independent && needing) || undefined,
      says: `${needing} to look at`,
      go: to("home"),
    },
    {
      id: "sheet",
      name: "Sheet",
      icon: "sheet",
      on: route.view === "sheet",
      go: to("sheet"),
    },
    ...(independent
      ? []
      : [
          {
            id: "overview",
            name: "Overview",
            icon: "chart" as const,
            on: route.view === "overview",
            go: to("overview"),
          },
          {
            id: "review",
            name: "Monthly review",
            icon: "list" as const,
            on: route.view === "review",
            waits: route.report ? undefined : reviewCount || undefined,
            says: `${reviewCount} to look at`,
            go: to("review"),
          },
          {
            id: "history",
            name: "History",
            icon: "history" as const,
            on: route.view === "history",
            go: to("history"),
          },
        ]),
  ];
  const accountItems: MenuItem[] = [
    ...places.map((one) => ({
      label: one.name,
      icon: "people" as const,
      on: one.here,
      onSelect: () => {
        if (!one.here) act(() => onPlace?.(one.id));
      },
    })),
    {
      label: "Settings",
      icon: "tune",
      parts: places.length > 0,
      onSelect: () => act(onSettings),
    },
    { label: "Help", icon: "question", onSelect: () => act(onGuide) },
    ...(account.sample
      ? [
          {
            label: "Create a private workspace",
            icon: "add" as const,
            onSelect: () => act(onPrivateWorkspace),
          },
        ]
      : []),
    {
      label: "Sign out",
      icon: "next",
      parts: true,
      onSelect: () => act(onSignOut),
    },
  ];
  const accountName = account.sample
    ? "Sample workspace"
    : account.name || "Your workspace";
  const accountKind = account.sample
    ? "Made-up numbers"
    : account.test
      ? "Local test session"
      : (places.find((one) => one.here && one.id)?.name ?? "Private account");
  const initial = (
    <span
      className="grid size-7 shrink-0 place-items-center rounded-lg bg-bubble text-[13px] font-semibold text-ink"
      aria-hidden="true"
    >
      {accountName.slice(0, 1).toUpperCase()}
    </span>
  );

  if (collapsed && !mobile) {
    const button = (place: Place) => (
      <button
        key={place.id}
        type="button"
        data-lively
        className={`relative grid size-10 place-items-center rounded-[10px] border-0 p-0 ${place.on ? LIT : `bg-transparent ${UNLIT}`}`}
        aria-label={place.waits ? `${place.name}, ${place.says}` : place.name}
        title={place.name}
        aria-current={place.on ? "page" : undefined}
        onClick={place.go}
      >
        <Icon name={place.icon} size={18} />
        {place.now && <Now className="absolute top-1.5 right-1.5" />}
        {!!place.waits && (
          <span
            className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-ink px-1 text-[11px] leading-none font-semibold text-page tabular-nums"
            aria-hidden="true"
          >
            {place.waits}
          </span>
        )}
      </button>
    );
    return (
      <aside
        className="flex h-full min-h-0 w-full min-w-0 flex-col items-center gap-0.5 py-3 text-ink"
        aria-label="Workspace navigation"
        data-collapsed="true"
      >
        <button
          type="button"
          className="mb-1 grid size-10 place-items-center rounded-[10px] border-0 bg-transparent p-0 text-ink hover:bg-wash"
          aria-label="Expand navigation"
          title="Expand navigation"
          onClick={onToggleCollapsed}
        >
          <BrandMark size={24} />
        </button>
        <button
          type="button"
          data-lively
          className="mb-3 grid size-10 place-items-center rounded-[10px] border-0 bg-transparent p-0 text-soft hover:bg-wash hover:text-ink"
          aria-label="Find or ask"
          title="Find or ask"
          data-keys="mod+K"
          onClick={onFind}
        >
          <Icon name="search" size={18} />
        </button>
        <nav aria-label="Workspace views" className="grid gap-0.5">
          {views.map(button)}
        </nav>
        <div className="mt-auto">
          <Menu
            label="Workspace account"
            align="start"
            className="grid size-10 place-items-center rounded-[10px] border-0 bg-transparent p-0 hover:bg-wash"
            trigger={initial}
            items={accountItems}
          />
        </div>
      </aside>
    );
  }

  const high = mobile ? "min-h-11" : "min-h-8";
  const row = (place: Place) => (
    <button
      key={place.id}
      type="button"
      data-lively
      className={`flex w-full min-w-0 items-center gap-2.5 rounded-lg border-0 px-2 text-left text-[14px] leading-5 ${high} ${place.on ? LIT : `bg-transparent ${UNLIT}`}`}
      aria-label={place.waits ? `${place.name}, ${place.says}` : undefined}
      aria-current={place.on ? "page" : undefined}
      onClick={place.go}
    >
      <Icon name={place.icon} size={17} />
      <span className="min-w-0 flex-1 truncate">{place.name}</span>
      {place.now && (
        <span className="flex items-center gap-1.5 text-[12px] font-normal text-hot-ink">
          <Now /> Working
        </span>
      )}
      {!!place.waits && (
        <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-ink px-1.5 text-[11px] leading-none font-semibold text-page tabular-nums">
          {place.waits}
        </span>
      )}
    </button>
  );
  /** A sheet, a dashboard or a routine, hanging from its workbook. */
  const twig = (
    key: string,
    one: {
      icon: IconName;
      name: string;
      label: string;
      on?: boolean;
      off?: boolean;
      end?: ReactNode;
      go: () => void;
      menu: (
        event: {
          clientX: number;
          clientY: number;
          currentTarget: Element;
        } | null,
        element?: Element | null,
      ) => void;
    },
    editing: ReactNode,
  ) => (
    <li key={key} className="twig relative py-px">
      {editing || (
        <button
          type="button"
          className={`flex w-full min-w-0 items-center gap-2 rounded-lg border-0 px-1.5 text-left text-[13px] leading-5 disabled:opacity-60 ${mobile ? "min-h-11" : "min-h-7"} ${one.on ? LIT : `bg-transparent ${UNLIT}`}`}
          title={one.name}
          aria-label={one.label}
          aria-current={one.on ? "page" : undefined}
          disabled={one.off}
          onContextMenu={(event) => {
            event.preventDefault();
            one.menu(event);
          }}
          onKeyDown={(event) => {
            if (
              event.key === "ContextMenu" ||
              (event.shiftKey && event.key === "F10")
            ) {
              event.preventDefault();
              one.menu(null, event.currentTarget);
            }
          }}
          onClick={() => {
            one.go();
            if (mobile) onClose();
          }}
        >
          <Icon name={one.icon} size={14} />
          <span className="min-w-0 flex-1 truncate">{one.name}</span>
          {one.end}
        </button>
      )}
    </li>
  );

  return (
    <aside
      className={`flex h-full min-h-0 w-full min-w-0 flex-col text-ink ${mobile ? "bg-page" : ""}`}
      aria-label="Workspace navigation"
      data-collapsed="false"
    >
      <header className="flex h-14 shrink-0 items-center justify-between pr-2 pl-4">
        <span className="flex items-center gap-2 text-[16px] font-semibold tracking-[-0.02em]">
          <BrandMark size={22} />
          Tend
        </span>
        {mobile ? (
          <button
            type="button"
            className={HELPER}
            aria-label="Close navigation"
            onClick={onClose}
          >
            <Icon name="close" size={16} />
          </button>
        ) : (
          onToggleCollapsed && (
            <button
              type="button"
              className={HELPER}
              aria-label="Collapse navigation"
              title="Collapse navigation"
              onClick={onToggleCollapsed}
            >
              <Icon name="panel" size={16} />
            </button>
          )
        )}
      </header>
      <div className="px-2 pb-3">
        <button
          type="button"
          data-lively
          className={`flex w-full items-center gap-2.5 rounded-[10px] border-0 bg-well px-2.5 text-left text-[14px] text-dim shadow-well hover:text-ink ${mobile ? "h-11" : "h-9"}`}
          aria-label="Find or ask"
          onClick={() => act(onFind)}
        >
          <Icon name="search" size={16} />
          <span className="flex-1">Find or ask</span>
          {!mobile && <Keys keys="mod+K" />}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-2 pb-4">
        <nav aria-label="Workspace views" className="grid gap-0.5">
          {views.map(row)}
        </nav>
        <nav aria-label="Workbooks and data">
          <div className="mt-5 mb-1 flex h-7 items-center gap-1 pl-2">
            <span className="flex-1 text-[12px] text-dim">Workbooks</span>
            {onOpenWorkbook && (
              <button
                type="button"
                data-lively
                className={HELPER}
                aria-label="Import workbook"
                title="Bring in a file"
                onClick={() => act(onOpenWorkbook)}
              >
                <Icon name="upload" size={15} />
              </button>
            )}
            {onCreateWorkbook && (
              <button
                type="button"
                data-lively
                className={HELPER}
                aria-label="New workbook"
                title="New workbook"
                onClick={() => act(onCreateWorkbook)}
              >
                <Icon name="add" size={15} />
              </button>
            )}
          </div>
          <ul
            className="m-0 grid list-none grid-cols-1 gap-0.5 p-0"
            aria-label="Saved workbooks"
          >
            {workbooks.map((file) => {
              const active = file.independent === independent;
              const children = active ? sheets : [];
              const boards = active && file.independent ? dashboards : [];
              const saved = active && file.independent ? routines : [];
              const full = children.length + boards.length + saved.length > 0;
              const open = full && expanded[file.id];
              const childrenId = `${treeId}-${file.id}`;
              return (
                <li key={file.id}>
                  <div
                    className={`group/row relative flex min-w-0 items-center rounded-lg hover:bg-wash ${high} ${active ? "text-ink" : "text-soft"}`}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      openWorkbookMenu(file, event);
                    }}
                  >
                    {renaming &&
                    "workbook" in renaming &&
                    renaming.workbook === file.id ? (
                      <RenameField
                        label={`Rename ${file.name}`}
                        value={file.name}
                        onDone={async (name) => {
                          if (name && name !== file.name && onRenameWorkbook) {
                            if (!(await onRenameWorkbook(file.id, name)))
                              return false;
                          }
                          setRenaming(null);
                          return true;
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border-0 bg-transparent pr-1 pl-2 text-left text-[14px] leading-5 group-hover/row:pr-8 group-has-[[aria-haspopup=menu]:focus-visible]/row:pr-8 group-has-[[aria-haspopup=menu][aria-expanded=true]]/row:pr-8 pointer-coarse:pr-12 ${high} ${active ? "font-medium" : ""}`}
                        title={file.name}
                        aria-label={`Open ${file.name}`}
                        aria-current={
                          active &&
                          route.view === "sheet" &&
                          (!full || !onSelectSheet)
                            ? "page"
                            : undefined
                        }
                        onKeyDown={(event) => {
                          if (
                            event.key === "ContextMenu" ||
                            (event.shiftKey && event.key === "F10")
                          ) {
                            event.preventDefault();
                            openWorkbookMenu(file, null, event.currentTarget);
                          }
                        }}
                        onClick={() =>
                          navigate(
                            file.independent
                              ? {
                                  view: "sheet",
                                  independent: true,
                                  project: projectId,
                                }
                              : { view: "sheet", project: projectId },
                          )
                        }
                      >
                        <Icon name="file" size={17} />
                        <span className="min-w-0 truncate">{file.name}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={`${SMALL} absolute top-1/2 -translate-y-1/2 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100 ${full ? "right-7 pointer-coarse:right-11" : "right-0"}`}
                      aria-label={`More actions for ${file.name}`}
                      aria-haspopup="menu"
                      aria-expanded={menu?.label === `${file.name} actions`}
                      onClick={(event) =>
                        openWorkbookMenu(file, null, event.currentTarget)
                      }
                    >
                      <Icon name="more" size={15} />
                    </button>
                    {full && (
                      <button
                        type="button"
                        className={HELPER}
                        aria-expanded={open}
                        aria-controls={childrenId}
                        aria-label={`${open ? "Collapse" : "Expand"} ${file.name}`}
                        onClick={() =>
                          setExpanded((current) => ({
                            ...current,
                            [file.id]: !current[file.id],
                          }))
                        }
                      >
                        <span
                          className={`transition-transform duration-200 ease-out motion-reduce:transition-none ${open ? "" : "-rotate-90"}`}
                        >
                          <Icon name="fold" size={13} />
                        </span>
                      </button>
                    )}
                  </div>
                  {open && (
                    <ul
                      className="m-0 list-none py-0.5 pr-0 pl-[26px]"
                      id={childrenId}
                      aria-label={`Inside ${file.name}`}
                    >
                      {children.map((sheet) =>
                        twig(
                          `sheet-${sheet.index}`,
                          {
                            icon: "sheet",
                            name: sheet.name,
                            label: `Open sheet ${sheet.name}`,
                            on:
                              route.view === "sheet" &&
                              sheet.index === activeSheet,
                            off: !onSelectSheet,
                            go: () => onSelectSheet?.(sheet.index),
                            menu: (event, element) =>
                              openSheetMenu(sheet, event, element),
                          },
                          renaming &&
                            "sheet" in renaming &&
                            renaming.sheet === sheet.index && (
                              <RenameField
                                label={`Rename sheet ${sheet.name}`}
                                value={sheet.name}
                                maxLength={31}
                                onDone={async (name) => {
                                  if (name && name !== sheet.name)
                                    onSheetAction?.(
                                      "rename",
                                      sheet.index,
                                      name,
                                    );
                                  setRenaming(null);
                                  return true;
                                }}
                              />
                            ),
                        ),
                      )}
                      {boards.map((board) =>
                        twig(
                          `board-${board.id}`,
                          {
                            icon: "chart",
                            name: board.title,
                            label: `Open dashboard ${board.title}`,
                            on:
                              route.view === "dashboard" &&
                              activeDashboard === board.id,
                            go: () => onOpenDashboard?.(board.id),
                            menu: (event, element) =>
                              openDashboardMenu(board, event, element),
                          },
                          renaming &&
                            "dashboard" in renaming &&
                            renaming.dashboard === board.id && (
                              <RenameField
                                label={`Rename dashboard ${board.title}`}
                                value={board.title}
                                maxLength={80}
                                onDone={async (name) => {
                                  const ok =
                                    !name ||
                                    name === board.title ||
                                    (await onRenameDashboard?.(
                                      board.id,
                                      name,
                                    )) !== false;
                                  if (ok) setRenaming(null);
                                  return ok;
                                }}
                              />
                            ),
                        ),
                      )}
                      {saved.map((routine) =>
                        twig(
                          `routine-${routine.id}`,
                          {
                            icon: "again",
                            name: routine.title,
                            label: `Run routine ${routine.title}${routine.due ? ", due this month" : ""}`,
                            end: routine.due && (
                              <span className="shrink-0 rounded-full bg-bubble px-1.5 text-[11px] leading-4 font-medium text-soft">
                                Due
                              </span>
                            ),
                            go: () => onRunRoutine?.(routine.id),
                            menu: (event, element) =>
                              openRoutineMenu(routine, event, element),
                          },
                          renaming &&
                            "routine" in renaming &&
                            renaming.routine === routine.id && (
                              <RenameField
                                label={`Rename routine ${routine.title}`}
                                value={routine.title}
                                maxLength={60}
                                onDone={async (name) => {
                                  const ok =
                                    !name ||
                                    name === routine.title ||
                                    (await onRenameRoutine?.(
                                      routine.id,
                                      name,
                                    )) !== false;
                                  if (ok) setRenaming(null);
                                  return ok;
                                }}
                              />
                            ),
                        ),
                      )}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          {!workbooks.length && (
            <p className="mx-2 my-2 text-[13px] text-dim" role="status">
              Your workbooks will be here.
            </p>
          )}
          {!data.projectWorkbookHidden && data.projects.length > 1 && (
            <div className="mt-2">
              <Menu
                label="Choose project workbook"
                align="start"
                wide
                className={`flex w-full min-w-0 items-center gap-2.5 rounded-lg border-0 bg-transparent px-2 text-left text-[14px] text-soft hover:bg-wash hover:text-ink ${high}`}
                trigger={
                  <>
                    <Icon name="folder" size={17} />
                    <span className="min-w-0 flex-1 truncate">
                      {independent
                        ? "Choose a project"
                        : (project?.name ?? projectId)}
                    </span>
                    <Icon name="fold" size={13} />
                  </>
                }
                items={data.projects.map((item) => ({
                  label: item.name,
                  description: item.id,
                  icon: "folder",
                  onSelect: () => navigate({ view: "sheet", project: item.id }),
                }))}
              />
            </div>
          )}
          {(!independent || costRules) && (
            <div className="mt-5 grid gap-0.5">
              <span className="mb-1 pl-2 text-[12px] text-dim">
                Cost report
              </span>
              {row({
                id: "records",
                name: "Add records",
                icon: "add",
                on: false,
                go: () => act(onAddRecords),
              })}
              {row({
                id: "rules",
                name: "Rules & assumptions",
                icon: "tune",
                on: false,
                go: () => act(onRules),
              })}
            </div>
          )}
        </nav>
      </div>
      <footer className="shrink-0 px-2 pt-1 pb-2">
        <Menu
          label="Workspace account"
          align="start"
          wide
          className="flex min-h-12 w-full min-w-0 items-center gap-2.5 rounded-[10px] border-0 bg-transparent px-2 text-left hover:bg-wash"
          trigger={
            <>
              {initial}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] leading-[18px] font-medium text-ink">
                  {accountName}
                </span>
                <span className="block truncate text-[12px] leading-4 text-dim">
                  {accountKind}
                </span>
              </span>
              <span className="text-dim">
                <Icon name="more" size={15} />
              </span>
            </>
          }
          items={accountItems}
        />
      </footer>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </aside>
  );
}

/** Something is happening here this moment. The one thing that is hot. */
function Now({ className = "" }: { className?: string }) {
  return (
    <span
      className={`tend-now size-1.5 rounded-full bg-hot ${className}`}
      aria-hidden="true"
    />
  );
}

/** Renaming in place: Enter or leaving the field saves, Escape cancels. */
function RenameField({
  label,
  value,
  maxLength = 120,
  className = "",
  onDone,
}: {
  label: string;
  value: string;
  maxLength?: number;
  className?: string;
  /** Resolves false to keep the field open (the name was refused). */
  onDone: (name: string | null) => Promise<boolean>;
}) {
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  // Focus once the menu that opened this has let go of focus.
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const finish = async (name: string | null) => {
    if (done.current) return;
    done.current = true;
    if (!(await onDone(name))) {
      done.current = false;
      field.current?.focus();
    }
  };
  return (
    <input
      ref={field}
      className={`mx-1 min-w-0 flex-1 rounded-md border-0 bg-well px-1.5 py-1 text-[13px] text-ink shadow-[0_0_0_1.5px_var(--color-ink)] outline-none ${className}`}
      aria-label={label}
      defaultValue={value}
      maxLength={maxLength}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void finish(event.currentTarget.value.trim());
        } else if (event.key === "Escape") {
          event.preventDefault();
          void finish(null);
        }
      }}
      onBlur={(event) => void finish(event.currentTarget.value.trim())}
    />
  );
}
