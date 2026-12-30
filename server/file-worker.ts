import { once } from "node:events";
import { parentPort } from "node:worker_threads";
import { readWorkbook, recordsFromCsv, exportWorkbook } from "./files.js";
import { encode, decode } from "./calculation.js";
import { readPdf } from "./documents.js";
// Everything above is loaded. From here on it is the file that takes time.
const given = once(parentPort!, "message");
parentPort!.postMessage({ ready: true });
try {
  const [task] = await given;
  if (task.kind === "records")
    parentPort!.postMessage({
      result: await recordsFromCsv(Buffer.from(task.data), task.name),
    });
  else if (task.kind === "import") {
    const { model, report, statement } = await readWorkbook(
      Buffer.from(task.data),
      task.name,
    );
    try {
      parentPort!.postMessage({
        result: { bytes: encode(model), report, statement },
      });
    } finally {
      model.free();
    }
  } else if (task.kind === "export") {
    const model = decode(task.bytes);
    try {
      parentPort!.postMessage({
        result: await exportWorkbook(model, task.sheet, task.asItIs),
      });
    } finally {
      model.free();
    }
  } else if (task.kind === "document") {
    parentPort!.postMessage({
      result: await readPdf(new Uint8Array(task.data)),
    });
  } else throw new Error("Unknown file operation.");
} catch (error) {
  parentPort!.postMessage({
    error: error instanceof Error ? error.message : "File conversion failed.",
  });
}
