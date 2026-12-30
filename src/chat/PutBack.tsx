import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/buttons/button";
import type { Version } from "../../server/versions";
import type { AgentProposal } from "../types";
import { api } from "../api";
import { Icon } from "../ui/Icon";

/**
 * The way back from something you said yes to, on the card you said it on.
 *
 * It is only there while that work is the last thing that happened to the
 * workbook. After that, taking it out would take out whatever came later as
 * well, and that deserves to be seen first: History shows it.
 */
const Ways = createContext<{
  before: Map<string, string>;
  back?: (version: string) => Promise<boolean>;
}>({ before: new Map() });

export function PutBack({
  proposals,
  revision,
  onBack,
  children,
}: {
  proposals: AgentProposal[];
  revision: number;
  /** Goes back to a version. Resolves false when it was refused. */
  onBack?: (version: string) => Promise<boolean>;
  children: ReactNode;
}) {
  const [versions, setVersions] = useState<Version[]>([]);
  const any = !!onBack && proposals.some((one) => one.status === "approved");
  useEffect(() => {
    if (!any) return;
    let live = true;
    void api<Version[]>("/versions")
      .then((list) => live && setVersions(list))
      // Without them there is no button, and nothing else is different.
      .catch(() => live && setVersions([]));
    return () => {
      live = false;
    };
  }, [any, revision]);
  const value = useMemo(() => {
    const before = new Map<string, string>();
    const [now, last] = any ? versions : [];
    const by = now?.current && now.doer && "agent" in now.doer && now.doer;
    if (by && by.proposal && last) before.set(by.proposal, last.id);
    return { before, back: onBack };
  }, [any, versions, onBack]);
  return <Ways value={value}>{children}</Ways>;
}

/** What became of something an agent suggested, in one line. */
export function Decided({
  proposal,
  children,
}: {
  proposal: AgentProposal;
  children: ReactNode;
}) {
  const { before, back } = useContext(Ways);
  const yes = proposal.status === "approved";
  const last = yes ? before.get(proposal.id) : undefined;
  return (
    <div className={`chat-decided is-${proposal.status}`}>
      {yes ? (
        <span className="chat-decided-mark" aria-hidden="true">
          <Icon name="done" size={12} />
        </span>
      ) : (
        <Icon name="close" size={16} />
      )}
      <span>{children}</span>
      {last && back && (
        <Button
          size="small"
          icon="undo"
          says={{ busy: "Going back", done: "It is back", failed: "Not yet" }}
          onPress={async () => {
            if (!(await back(last))) throw new Error("It was refused.");
          }}
        >
          Put it back
        </Button>
      )}
    </div>
  );
}
