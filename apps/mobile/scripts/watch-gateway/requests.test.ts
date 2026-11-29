import { describe, expect, it } from "vite-plus/test";
import { pendingRequests, responseCommand } from "./requests.ts";

const at = new Date(0) as never;
function projection(kind: "user_input" | "command", capability: "live" | "message") {
  return {
    runtimeRequests: [
      {
        id: "req",
        kind,
        status: "pending",
        responseCapability:
          capability === "live" ? { type: "live", providerSessionId: "s" } : { type: "message" },
        createdAt: at,
      },
    ],
    turnItems: [
      kind === "user_input"
        ? {
            type: "user_input_request",
            requestId: "req",
            questions: [
              {
                id: "pick",
                header: "Pick",
                question: "Which?",
                options: [
                  { label: "A", description: "a", value: "a" },
                  { label: "B", description: "b" },
                ],
                multiSelect: true,
              },
              {
                id: "note",
                header: "Note",
                question: "Anything?",
                options: [],
                required: false,
              },
            ],
          }
        : {
            type: "approval_request",
            requestId: "req",
            requestKind: "command",
            prompt: "rm -rf build",
            options: [{ decision: "accept", label: "Yes" }],
          },
    ],
  } as never;
}

describe("Watch answers to pending requests", () => {
  it("only sends offered approval decisions", () => {
    const [request] = pendingRequests(projection("command", "live"));
    expect(request).toMatchObject({ kind: "approval", detail: "rm -rf build", canAnswer: true });
    expect(responseCommand(request, { decision: "accept" })).toEqual({
      type: "runtime-request.respond",
      decision: "accept",
    });
    expect(() => responseCommand(request, { decision: "acceptForSession" })).toThrow();
    expect(() => responseCommand(undefined, { decision: "accept" })).toThrow();
  });
  it("answers options by value or label, multi-select, custom text and optional questions", () => {
    const [request] = pendingRequests(projection("user_input", "live"));
    expect(responseCommand(request, { answers: { pick: ["a", "B", "a"] } })).toEqual({
      type: "runtime-request.respond",
      answers: { pick: ["a", "B"], note: "" },
    });
    expect(responseCommand(request, { answers: { pick: "Something else", note: "hi" } })).toEqual({
      type: "runtime-request.respond",
      answers: { pick: "Something else", note: "hi" },
    });
    expect(() => responseCommand(request, { answers: {} })).toThrow();
    expect(() => responseCommand(request, { dismiss: true })).toThrow();
  });
  it("dismisses questions answered by a later message", () => {
    const [request] = pendingRequests(projection("user_input", "message"));
    expect(responseCommand(request, { dismiss: true })).toEqual({
      type: "thread.user-input.dismiss",
    });
  });
});
