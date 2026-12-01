import { describe, expect, it } from "vite-plus/test";
import { carriesImage, messages } from "./messages.ts";

let position = 0;
const agent = (id: string, runId: string, phase?: string) =>
  ({
    position: position++,
    item: { type: "assistant_message", id, runId, text: id, ...(phase ? { phase } : {}) },
  }) as never;
const user = (id: string, attachments: { type: string; id: string }[] = []) =>
  ({ position: position++, item: { type: "user_message", id, text: id, attachments } }) as never;

const kinds = (items: never[], running: string | null = null) =>
  messages(items, running).map((m) => [m.id, "kind" in m ? m.kind : m.role]);

describe("messages", () => {
  it("marks each run's answer so the Watch skips commentary between tool calls", () => {
    expect(
      kinds(
        [
          user("ask"),
          agent("c1", "r1", "commentary"),
          agent("c2", "r1", "commentary"),
          agent("final", "r1", "final_answer"),
          user("again"),
          agent("note", "r2"),
          agent("answer", "r2"),
          agent("live-note", "r3"),
          agent("live-codex", "r4", "commentary"),
        ],
        "r3",
      ),
    ).toEqual([
      ["ask", "You"],
      ["c1", "commentary"],
      ["c2", "commentary"],
      ["final", "answer"],
      ["again", "You"],
      ["note", "commentary"],
      ["answer", "answer"],
      // A running run has no answer yet, whichever provider.
      ["live-note", "commentary"],
      ["live-codex", "commentary"],
    ]);
  });

  it("serves only images a message in the chat carries", () => {
    const items = [
      user("ask", [{ type: "image", id: "thread-a-1" }]),
      {
        type: "assistant_message",
        id: "a",
        attachments: [{ type: "image", id: "thread-a-2" }],
      },
    ].map((i) => ("item" in i ? i.item : i)) as never[];
    expect(carriesImage(items, "thread-a-1")).toBe(true);
    expect(carriesImage(items, "thread-a-2")).toBe(true);
    expect(carriesImage(items, "thread-b-1")).toBe(false);
  });
});
