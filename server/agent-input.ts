import { z } from "zod";
import { SELECTION_NOTE } from "./own-words.js";
import type { AgentMode } from "./agent-profiles.js";
import { AGENT_MODE } from "./agent-defs.js";

const selectionRange = z
  .string()
  .max(40)
  .regex(/^[A-Z]{1,3}[1-9][0-9]{0,6}(?::[A-Z]{1,3}[1-9][0-9]{0,6})?$/)
  .refine((range) => {
    const cells = range.split(":").map((cell) => {
      const match = /^([A-Z]+)([0-9]+)$/.exec(cell);
      if (!match) return { column: Number.NaN, row: Number.NaN };
      const [, letters, row] = match;
      const column = [...letters].reduce(
        (value, letter) => value * 26 + letter.charCodeAt(0) - 64,
        0,
      );
      return { column, row: Number(row) };
    });
    return (
      cells.every((cell) => cell.column <= 16384 && cell.row <= 1048576) &&
      (cells.length === 1 ||
        (cells[0].column <= cells[1].column && cells[0].row <= cells[1].row))
    );
  }, "Selection must be an ordered range within workbook bounds.");

export const agentRunRequestSchema = z.object({
  revision: z.number().int(),
  question: z.string().trim().min(1).max(1500),
  requestId: z.string().uuid(),
  target: z.enum(["project", "imported"]).default("project"),
  // A starter, Together, or an agent the owner made (checked against the
  // workspace when the run starts).
  agentId: z
    .string()
    .regex(AGENT_MODE)
    .transform((id) => id as AgentMode)
    .default("fin"),
  selection: z
    .object({ sheet: z.string().min(1).max(128), range: selectionRange })
    .optional(),
  /** Nobody but whoever asks is to see it. */
  private: z.boolean().default(false),
  /** A document attached to this question (see /api/documents). */
  document: z.string().uuid().optional(),
  /** The saved routine this question runs (see /api/routines). */
  routine: z.string().uuid().optional(),
  /** The dashboard the question is about, when one is open or being changed. */
  dashboard: z.string().uuid().optional(),
  /** Other workbooks the question points at with @ (see /api/archives). */
  mentions: z.array(z.string().uuid()).max(3).optional(),
});

export function questionWithSelection(
  request: z.infer<typeof agentRunRequestSchema>,
) {
  if (!request.selection) return request.question;
  // Keep the user's full prompt. Sheet names are serialized as untrusted data,
  // not executable links, extra tool authority, or model instructions.
  return request.question + SELECTION_NOTE + JSON.stringify(request.selection);
}
