import { useEffect, useLayoutEffect, useRef, useState } from "react";
import init, { Model } from "@ironcalc/wasm";
const wasmUrl = "/wasm/ironcalc-0.8.4.wasm";
import { from64, bytes64 } from "./api";
let initialized: Promise<unknown> | null = null,
  ready = false;
export function useWorkbook(
  bytes: string | null | undefined,
  enabled: boolean,
  initialSheet: number,
  /** Which run of changes these bytes are in, and how far. */
  edits?: { doc: string; seq: number },
  /**
   * Others are typing in it too. Then this copy is kept up to date change by
   * change, and new bytes are only news of what is in it already. It is
   * opened again for another run of changes, or for another number.
   */
  together: number | null = null,
) {
  const [model, setModel] = useState<Model | null>(null),
    [dirty, setDirty] = useState(false),
    [error, setError] = useState(""),
    [generation, setGeneration] = useState(0),
    [resetKey, setResetKey] = useState(0);
  const ref = useRef<Model | null>(null);
  const preferredSheet = useRef(initialSheet);
  preferredSheet.current = initialSheet;
  const dirtyRef = useRef(false);
  const loaded = useRef<{
    bytes: string;
    reset: number;
    from: { doc: string; seq: number } | null;
    together: number | null;
  } | null>(null);
  const doc = edits?.doc;
  const live = useRef(false);
  live.current = together !== null;
  /** What is open is what there is to show. */
  const current = () => {
    const has = loaded.current;
    if (!has || has.reset !== resetKey) return false;
    return together !== null && has.together !== null
      ? has.together === together && has.from?.doc === doc
      : has.bytes === bytes;
  };
  /** The sheet it was last told to start on. Told the same again, it leaves
   *  whoever is in it where they are. */
  const started = useRef(initialSheet);
  // Before the page is drawn, so that a newer copy of what is open takes its
  // place without an empty moment in between.
  useLayoutEffect(() => {
    if (!bytes || !enabled) {
      setModel(null);
      return;
    }
    if (ref.current && current()) {
      // From here on others type in it, and it goes on from where it is.
      if (together !== null && loaded.current!.together === null)
        loaded.current = {
          ...loaded.current!,
          from: edits ?? null,
          together,
        };
      if (together === null) loaded.current!.together = null;
      setModel(ref.current);
      return;
    }
    let disposed = false;
    let instance: Model | null = null;
    setError("");
    initialized ??= init({ module_or_path: wasmUrl }).catch((error) => {
      initialized = null;
      throw error;
    });
    const load = () => {
      if (disposed) return;
      instance = Model.from_bytes(from64(bytes), "en");
      instance.setSelectedSheet(
        Math.max(
          0,
          Math.min(
            preferredSheet.current,
            instance.getWorksheetsProperties().length - 1,
          ),
        ),
      );
      started.current = preferredSheet.current;
      instance.flushSendQueue();
      const previous = ref.current;
      ref.current = instance;
      loaded.current = {
        bytes,
        reset: resetKey,
        from: edits ?? null,
        together,
      };
      setModel(instance);
      dirtyRef.current = false;
      setDirty(false);
      setGeneration((g) => g + 1);
      if (previous && previous !== instance)
        setTimeout(() => previous.free(), 0);
    };
    const failed = (e: unknown) => {
      if (!disposed) setError(String(e));
    };
    if (ready)
      try {
        load();
      } catch (e) {
        failed(e);
      }
    else
      initialized
        .then(() => {
          ready = true;
          load();
        })
        .catch(failed);
    return () => {
      disposed = true;
    };
  }, [bytes, enabled, resetKey, doc, together]);
  useEffect(
    () => () => {
      const old = ref.current;
      ref.current = null;
      loaded.current = null;
      if (old) setTimeout(() => old.free(), 0);
    },
    [],
  );
  useEffect(() => {
    const active = ref.current;
    if (!active || !current()) return;
    if (started.current === initialSheet) return;
    started.current = initialSheet;
    const selected = Math.max(
      0,
      Math.min(initialSheet, active.getWorksheetsProperties().length - 1),
    );
    if (active.getSelectedSheet() !== selected) {
      active.setSelectedSheet(selected);
      setGeneration((g) => g + 1);
    }
  }, [initialSheet, bytes]);
  useEffect(() => {
    const timer = setInterval(() => {
      const m = ref.current;
      // Then what it has to say is listened to somewhere else.
      if (m && !live.current && m.flushSendQueue().length > 2) {
        dirtyRef.current = true;
        setDirty(true);
      }
    }, 180);
    return () => clearInterval(timer);
  }, []);
  function hasUnsaved() {
    if (live.current) return false;
    const pending = (ref.current?.flushSendQueue().length ?? 0) > 2;
    if (pending) {
      dirtyRef.current = true;
      setDirty(true);
    }
    return dirtyRef.current || pending;
  }
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (live.current) return;
      if (dirtyRef.current || (ref.current?.flushSendQueue().length ?? 0) > 2) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  function select(sheet: string, row: number, column: number) {
    const m = ref.current;
    if (!m) return;
    const sh = m.getWorksheetsProperties().findIndex((s) => s.name === sheet);
    if (sh < 0) return;
    m.setSelectedSheet(sh);
    m.setSelectedCell(row, column);
    setGeneration((g) => g + 1);
  }
  return {
    model: enabled && current() ? model : null,
    /** Where the copy that is open started from. */
    from:
      together !== null && loaded.current?.together === null
        ? (edits ?? null)
        : (loaded.current?.from ?? null),
    generation,
    dirty,
    error,
    hasUnsaved,
    select,
    serialize: () => {
      if (!ref.current) throw new Error("Spreadsheet is still opening.");
      return bytes64(ref.current.toBytes());
    },
    markSaved: (acknowledgedBytes?: string) => {
      if (acknowledgedBytes && ref.current)
        loaded.current = {
          ...loaded.current!,
          bytes: acknowledgedBytes,
          reset: resetKey,
        };
      dirtyRef.current = false;
      ref.current?.flushSendQueue();
      setDirty(false);
    },
    markChanged: () => {
      if (live.current) return;
      dirtyRef.current = true;
      setDirty(true);
    },
    discard: () => {
      dirtyRef.current = false;
      ref.current?.flushSendQueue();
      setDirty(false);
      setResetKey((k) => k + 1);
    },
    retry: () => setResetKey((k) => k + 1),
  };
}
