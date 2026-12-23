import type { ReactNode } from "react";

export interface SheetProps {
  readonly title: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
  /** Blocks the close button and the swipe, such as while a submit is in flight. */
  readonly dismissDisabled?: boolean;
  /** iOS: opens at full height. A half-height sheet grows with the keyboard, which misplaces focus scrolling. */
  readonly fullHeight?: boolean;
}
