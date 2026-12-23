import { expect, it } from "vite-plus/test";

import { toggleComposerTrigger } from "./composerTriggerPills";
import { detectMobileComposerTrigger } from "./mobileEnvironmentMentions";

const at = (caret: number) => ({ start: caret, end: caret });

it.each([
  ["", at(0), "@", "@", 1],
  ["fix ", at(4), "$", "fix $", 5],
  ["fix", at(3), "#", "fix #", 5],
  ["fix now", at(3), "@", "fix @ now", 5],
  // Selected text stays; the trigger lands after it.
  ["fix now", { start: 0, end: 3 }, "@", "fix @ now", 5],
  // An untouched trigger is swapped, or taken back by its own pill.
  ["fix @", at(5), "$", "fix $", 5],
  ["fix @", at(5), "@", "fix ", 4],
  // One with a query is text the user typed.
  ["fix @cl", at(7), "$", "fix @cl $", 9],
] as const)("%j at %j pressing %s", (text, selection, character, expected, cursor) => {
  const next = toggleComposerTrigger({
    text,
    selection,
    trigger: detectMobileComposerTrigger(text, selection.end, true),
    character,
  });
  expect(next).toEqual({ text: expected, cursor });
});

it.each([
  ["@", "path"],
  ["#", "environment"],
  ["$", "skill"],
] as const)("%s opens the same menu as typing it", (character, kind) => {
  const next = toggleComposerTrigger({ text: "fix", selection: at(3), trigger: null, character });
  expect(detectMobileComposerTrigger(next.text, next.cursor, true)?.kind).toBe(kind);
});
