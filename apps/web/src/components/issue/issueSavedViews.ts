import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { SavedViewIdentity } from "@t3tools/client-runtime/saved-views";

import type { SavedView, SavedViewsKind } from "../SavedViewsMenu";
import {
  issueListPreferences,
  IssueListPreferencesSchema,
  type IssueListPreferences,
} from "./issueListPreferences";

/** Views belong to Tickets, so the open tab is not part of one. */
const viewPreferences = (preferences: IssueListPreferences): IssueListPreferences =>
  issueListPreferences({ ...preferences, delivery: undefined });

export function issueViewMatches(
  view: SavedView<typeof IssueListPreferencesSchema.Type>,
  preferences: IssueListPreferences,
): boolean {
  const key = (value: IssueListPreferences) => {
    const normalized = viewPreferences(value);
    return JSON.stringify({
      ...normalized,
      label: normalized.label?.toSorted(),
      hideProjects: normalized.hideProjects?.map((pair) => JSON.stringify(pair)).toSorted(),
    });
  };
  return key(view.preferences) === key(preferences);
}

export const ISSUE_SAVED_VIEWS = {
  storageKey: "t3.issues.savedViews",
  schema: Schema.Array(
    Schema.Struct({ ...SavedViewIdentity.fields, preferences: IssueListPreferencesSchema }),
  ),
  empty: [],
  list: "issue",
  placeholder: msg("Issues Assigned to Me"),
  suggestedName: (preferences) =>
    preferences.who === "assigned" ? msg("Issues Assigned to Me") : "",
  normalize: viewPreferences,
  matches: issueViewMatches,
} as const satisfies SavedViewsKind<
  IssueListPreferences,
  typeof IssueListPreferencesSchema.Type,
  unknown
>;
