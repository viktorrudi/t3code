import { replaceTextRange } from "@t3tools/shared/composerTrigger";

export type ComposerPillTrigger = "@" | "#" | "$";

/**
 * What pressing a trigger pill does to the draft: types its character at the caret, swaps an
 * untouched trigger for this one, or takes it back when it is the same. Selected text is kept.
 */
export function toggleComposerTrigger(input: {
  readonly text: string;
  readonly selection: { readonly start: number; readonly end: number };
  readonly trigger: { readonly rangeStart: number; readonly rangeEnd: number } | null;
  readonly character: ComposerPillTrigger;
}): { readonly text: string; readonly cursor: number } {
  const { text, trigger, character } = input;
  if (trigger && trigger.rangeEnd - trigger.rangeStart === 1) {
    return replaceTextRange(
      text,
      trigger.rangeStart,
      trigger.rangeEnd,
      text[trigger.rangeStart] === character ? "" : character,
    );
  }
  const caret = Math.max(0, Math.min(text.length, input.selection.end));
  // The menus open only for a character that starts a word.
  const separator = caret > 0 && !/\s/.test(text[caret - 1]!) ? " " : "";
  return replaceTextRange(text, caret, caret, `${separator}${character}`);
}
