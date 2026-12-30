/**
 * A local test harness: the agent loop's model calls answered by Claude
 * through the Claude Code CLI on this computer (`claude -p`), so agents can
 * be tried on real and heavy workbooks without spending the app's OpenAI
 * tokens. For local evaluation only; the app itself never uses this.
 *
 * Tool calling is emulated: the instructions, tools, answer schema and the
 * conversation so far go in one prompt, and Claude replies with one JSON
 * object, either tool calls or the final answer. The loop cannot tell the
 * difference, so everything it checks (reads before citing, approvals,
 * limits) is checked the same way.
 *
 * The app sends its tools with strict: true, so the provider cannot return
 * arguments that do not match the schema. Nothing here enforced that, and
 * the difference showed: a run spent two of its six reads on calls that
 * never reached the workbook, failed to find what it was asked for, and
 * was recorded as the agent being unable to do the task. It could do the
 * task. The harness could not pass on the arguments. So arguments are
 * checked here against the tool's own schema and asked for again once,
 * which is the closest this can get to what the app is actually given.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import Ajv from "ajv";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
} from "openai/resources/responses/responses";

export type ClaudeUsage = {
  calls: number;
  input: number;
  output: number;
  ms: number;
};
export const usage: ClaudeUsage = { calls: 0, input: 0, output: 0, ms: 0 };

type Item = Record<string, unknown>;

function text(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .map((part) =>
        typeof part === "object" && part && "text" in part
          ? String((part as { text: unknown }).text)
          : "",
      )
      .join("");
  return "";
}

function transcript(input: ResponseCreateParamsNonStreaming["input"]) {
  const items = (
    typeof input === "string" ? [{ role: "user", content: input }] : input
  ) as Item[];
  const lines: string[] = [];
  for (const item of items) {
    if (item.type === "function_call")
      lines.push(`[you called ${item.name}] ${String(item.arguments)}`);
    else if (item.type === "function_call_output")
      lines.push(`[result] ${String(item.output).slice(0, 20000)}`);
    else if (item.type === "message" || item.role === "assistant")
      lines.push(`[you said] ${text(item.content)}`);
    else if (item.role === "user")
      lines.push(`[request] ${text(item.content)}`);
  }
  return lines.join("\n\n");
}

function tools(params: ResponseCreateParamsNonStreaming) {
  return (params.tools ?? [])
    .map((tool) => {
      const t = tool as {
        name?: string;
        description?: string;
        parameters?: unknown;
      };
      return `- ${t.name}: ${t.description ?? ""}\n  parameters: ${JSON.stringify(t.parameters)}`;
    })
    .join("\n");
}

function prompt(params: ResponseCreateParamsNonStreaming) {
  const format = (params.text?.format ?? {}) as { schema?: unknown };
  const closed = params.tool_choice === "none";
  return [
    "You are connected to tools through a harness. Reply with exactly one JSON object and nothing else: no prose, no code fences.",
    'To use tools: {"tool_calls":[{"name":"<tool>","arguments":{...}}]}. Several calls in one reply are fine, and each call\'s arguments must match that tool\'s parameters exactly, with every listed property present.',
    'To finish: {"answer":{...}} where the answer object matches ANSWER_SCHEMA exactly, with every property present.',
    closed ? "Tools are closed now: finish with an answer." : "",
    "",
    "TOOLS:",
    tools(params),
    "",
    `ANSWER_SCHEMA: ${JSON.stringify(format.schema ?? {})}`,
    "",
    "CONVERSATION SO FAR:",
    transcript(params.input),
  ]
    .filter((line) => line !== null)
    .join("\n");
}

function claude(system: string, body: string, model: string) {
  return new Promise<{ result: string; input: number; output: number }>(
    (resolve, reject) => {
      const child = spawn(
        "claude",
        [
          "-p",
          "--output-format",
          "json",
          "--tools",
          "",
          "--strict-mcp-config",
          "--no-session-persistence",
          "--model",
          model,
          "--system-prompt",
          system,
        ],
        { stdio: ["pipe", "pipe", "pipe"] },
      );
      let out = "",
        err = "";
      child.stdout.on("data", (b) => (out += b));
      child.stderr.on("data", (b) => (err += b));
      child.on("error", reject);
      child.on("close", (code) => {
        try {
          const parsed = JSON.parse(out);
          if (parsed.is_error)
            throw new Error(String(parsed.result).slice(0, 300));
          resolve({
            result: String(parsed.result ?? ""),
            input:
              (parsed.usage?.input_tokens ?? 0) +
              (parsed.usage?.cache_creation_input_tokens ?? 0) +
              (parsed.usage?.cache_read_input_tokens ?? 0),
            output: parsed.usage?.output_tokens ?? 0,
          });
        } catch (e) {
          reject(
            new Error(
              `claude exited ${code}: ${(e as Error).message} ${err.slice(0, 300)} ${out.slice(0, 300)}`,
            ),
          );
        }
      });
      child.stdin.end(body);
    },
  );
}

/** What a strict API would never have sent back. Shallow on purpose: it
 *  exists to close the gap with strict mode, not to re-specify the tools. */
const ajv = new Ajv({ strict: false, allErrors: true });
function wrongArguments(
  params: ResponseCreateParamsNonStreaming,
  calls: { name: string; arguments: unknown }[],
) {
  const wrong: string[] = [];
  for (const call of calls) {
    const tool = (params.tools ?? []).find(
      (t) => t.type === "function" && t.name === call.name,
    ) as { parameters?: Record<string, unknown> } | undefined;
    if (!tool?.parameters) continue;
    const check = ajv.compile(tool.parameters);
    if (!check(call.arguments ?? {}))
      wrong.push(
        `${call.name}: ${(check.errors ?? [])
          .slice(0, 4)
          .map((e) => `${e.instancePath || "/"} ${e.message}`)
          .join("; ")}`,
      );
  }
  return wrong;
}

function json(reply: string) {
  const start = reply.indexOf("{"),
    end = reply.lastIndexOf("}");
  if (start < 0 || end < start)
    throw new Error("Claude did not reply with JSON.");
  return JSON.parse(reply.slice(start, end + 1));
}

export function claudeTransport(
  model = process.env.CLAUDE_EVAL_MODEL ?? "sonnet",
) {
  return async (
    params: ResponseCreateParamsNonStreaming,
  ): Promise<Response> => {
    const started = Date.now();
    let reply = await claude(
      String(params.instructions ?? ""),
      prompt(params),
      model,
    );
    let parsed: {
      tool_calls?: { name: string; arguments: unknown }[];
      answer?: unknown;
    };
    try {
      parsed = json(reply.result);
    } catch {
      // One retry with the reason, as a model would get from a strict API.
      reply = await claude(
        String(params.instructions ?? ""),
        `${prompt(params)}\n\nYour last reply was not one JSON object. Reply again with only the JSON object.`,
        model,
      );
      parsed = json(reply.result);
    }
    // With tools closed, or no calls, the reply must be the answer; a strict
    // API would enforce that shape, so ask once more.
    if (
      !parsed.answer &&
      (params.tool_choice === "none" || !parsed.tool_calls?.length)
    ) {
      reply = await claude(
        String(params.instructions ?? ""),
        `${prompt(params)}\n\nTools are closed. Reply now with only {"answer":{...}} matching ANSWER_SCHEMA, every property present.`,
        model,
      );
      parsed = json(reply.result);
    }
    // Arguments a strict API could not have produced. Asked for again
    // once, the way the two shape problems above already are.
    const badly = parsed.tool_calls?.length
      ? wrongArguments(params, parsed.tool_calls)
      : [];
    if (badly.length) {
      reply = await claude(
        String(params.instructions ?? ""),
        `${prompt(params)}\n\nYour last reply called tools with arguments that do not match their parameters: ${badly.join(" | ")}. Every listed property must be present and of the right type. Reply again with only the JSON object.`,
        model,
      );
      try {
        parsed = json(reply.result);
      } catch {
        // Keep the first attempt rather than losing the turn: the loop
        // will refuse the call and say why, which is what it is for.
      }
    }
    usage.calls++;
    usage.input += reply.input;
    usage.output += reply.output;
    usage.ms += Date.now() - started;
    const calls =
      params.tool_choice === "none" ? [] : (parsed.tool_calls ?? []);
    const output = calls.length
      ? calls.map((call) => ({
          type: "function_call",
          id: `fc_${randomUUID()}`,
          call_id: `call_${randomUUID()}`,
          name: call.name,
          arguments: JSON.stringify(call.arguments ?? {}),
          status: "completed",
        }))
      : [
          {
            type: "message",
            id: `msg_${randomUUID()}`,
            role: "assistant",
            status: "completed",
            content: [
              {
                type: "output_text",
                text: JSON.stringify(parsed.answer ?? {}),
                annotations: [],
              },
            ],
          },
        ];
    return {
      id: `resp_${randomUUID()}`,
      model: `claude-${model}`,
      output,
      output_text: calls.length ? "" : JSON.stringify(parsed.answer ?? {}),
      usage: {
        input_tokens: reply.input,
        output_tokens: reply.output,
        total_tokens: reply.input + reply.output,
      },
    } as unknown as Response;
  };
}
