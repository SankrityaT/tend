import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";

/**
 * Twenty seconds are for the file: one that takes longer is not one this can
 * open. Loading what reads it is our own work, and how long that takes is a
 * matter of how busy the computer is, so it has a clock of its own.
 */
const TO_START = 90_000;
const TO_CONVERT = 20_000;
let active = 0;
type Task = {
  kind: "import" | "records" | "export" | "document";
  data?: Uint8Array;
  name?: string;
  bytes?: string;
  sheet?: number;
  /** For an export: with its mistakes, for safekeeping. */
  asItIs?: boolean;
};

/** For work nobody is waiting at a button for: two at once is all there is,
 *  so it lets the others go first, and is only refused after two minutes. */
export async function fileJobInTurn<T>(task: Task): Promise<T> {
  for (let waited = 0; active >= AT_ONCE && waited < 120_000; waited += 200)
    await new Promise((go) => setTimeout(go, 200));
  return fileJob<T>(task);
}

type Started = { worker: Worker; ready: Promise<void> };
/** How many may work at once, and so how many are worth having ready. */
const AT_ONCE = 2;
/** Loaded, and waiting. Loading takes seconds on a busy computer, and nobody
 *  should sit through it each time they open a file or approve a report.
 *  Each is used once: what is in one file never meets the next. */
let spares: Started[] = [];
let keeping = false;
export function keepReady() {
  keeping = true;
  // One after another. Loading them together makes both of them late.
  if (spares.length + active >= AT_ONCE) return;
  const next = start();
  spares.push(next);
  void next.ready.then(keepReady);
}
function start(): Started {
  const worker = new Worker(new URL("./file-worker.ts", import.meta.url), {
    resourceLimits: { maxOldGenerationSizeMb: 256 },
    env: {
      PATH: process.env.PATH ?? "",
      NODE_ENV: process.env.NODE_ENV ?? "development",
      // Without these Windows calls its temporary folder "undefined",
      // and one of that name appears wherever this was started.
      TEMP: tmpdir(),
      TMP: tmpdir(),
      TMPDIR: tmpdir(),
    },
  });
  // Waiting for a file is no reason to keep the whole program running.
  worker.unref();
  const ready = new Promise<void>((go) =>
    worker.once("message", (message) => message.ready && go()),
  );
  // One that dies while it waits is not the one to hand a file to.
  const lost = () => {
    spares = spares.filter((one) => one.worker !== worker);
  };
  worker.on("error", lost);
  worker.on("exit", lost);
  return { worker, ready };
}

export async function fileJob<T>(task: Task): Promise<T> {
  if (active >= AT_ONCE)
    throw new Error(
      "Two file operations are already running. Try again when one finishes.",
    );
  active++;
  try {
    return await new Promise<T>((resolve, reject) => {
      const { worker, ready } = spares.shift() ?? start();
      worker.ref();
      let done = false;
      const finish = (error?: Error, result?: T) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        void worker.terminate();
        if (error) reject(error);
        else resolve(result as T);
      };
      const giveUpAfter = (ms: number, why: string) =>
        setTimeout(() => finish(new Error(why)), ms);
      let timer = giveUpAfter(
        TO_START,
        "This computer is too busy to open files just now. Nothing was changed. Try again in a moment.",
      );
      worker.on("message", (message) => {
        if (message.ready) return;
        if (message.error) finish(new Error(message.error));
        else finish(undefined, message.result);
      });
      void ready.then(() => {
        if (done) return;
        clearTimeout(timer);
        timer = giveUpAfter(
          TO_CONVERT,
          "This file took more than 20 seconds to convert, which is as long as Tend tries. Nothing was changed.",
        );
        worker.postMessage(task);
      });
      worker.on("error", (error) => finish(error));
      worker.on("exit", (code) => {
        if (!done)
          finish(new Error(`File worker stopped before completing (${code}).`));
      });
    });
  } finally {
    active--;
    // Another in its place, now that it is out of the way.
    if (keeping) keepReady();
  }
}
