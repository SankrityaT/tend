import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { connect, type Live } from "./live";
import { placed } from "./place";
import type { Message } from "../server/live";

/** The line, while there is anybody else who could be on the other end. */
export function useLive(
  shared: boolean,
  on: {
    hello: () => void;
    lost: () => void;
    message: (message: Message) => void;
  },
): Live | null {
  const [live, setLive] = useState<Live | null>(null);
  const now = useRef(on);
  now.current = on;
  useEffect(() => {
    if (!shared) return;
    // Its own for each page that is opened. Kept in the tab, a copy of the
    // tab would have the same one, and the two would push each other out.
    const tab = crypto.randomUUID();
    const line = connect({
      open: () => new EventSource(placed(`/api/live?tab=${tab}`)),
      post: (at) => api("/live/here", { tab, at }),
      onHello: () => now.current.hello(),
      onLost: () => now.current.lost(),
      onMessage: (message) => now.current.message(message),
    });
    setLive(line);
    return () => {
      line.close();
      setLive(null);
    };
  }, [shared]);
  return live;
}
