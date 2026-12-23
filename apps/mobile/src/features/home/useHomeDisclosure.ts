import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

export function useHomeDisclosure(key: string) {
  const initial = !key.startsWith("environment:");
  const expanded = useAtomValue(mobilePreferencesAtom, (result) =>
    AsyncResult.isSuccess(result) ? (result.value.homeDisclosure?.[key] ?? initial) : initial,
  );
  const save = useAtomCommand(saveMobilePreferences);
  const toggle = () => {
    void save({
      transform: ({ homeDisclosure }) => ({
        homeDisclosure: { ...homeDisclosure, [key]: !(homeDisclosure?.[key] ?? initial) },
      }),
    });
  };
  return [expanded, toggle] as const;
}
