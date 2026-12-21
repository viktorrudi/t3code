import { AuthSettingsWriteScope, resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { EnvironmentMachineIcon } from "~/components/EnvironmentMachineIcon";
import { SettingsRow } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useUpdateEnvironmentSettings } from "~/hooks/useSettings";
import { useEnvironments, type EnvironmentPresentation } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";

function StorePath({ environment }: { environment: EnvironmentPresentation }) {
  const gt = useGT();
  const { environmentId, serverConfig, label } = environment;
  const update = useUpdateEnvironmentSettings(environmentId);
  const writable = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const saved = serverConfig?.settings.memoryStorePath ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const disabled =
    !serverConfig || !writable || environment.connection.phase !== "connected" || saving;
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || draft === null || draft.trim() === saved) return;
        setSaving(true);
        update(
          { memoryStorePath: draft.trim() },
          {
            onFailed: () => setSaving(false),
            onSaved: () => {
              setSaving(false);
              setDraft(null);
            },
          },
        );
      }}
    >
      <label className="flex items-center gap-2 text-sm" htmlFor={`memory-path-${environmentId}`}>
        <EnvironmentMachineIcon
          kind={resolveEnvironmentMachineKind(serverConfig)}
          className="size-4"
        />
        {label}
      </label>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input
            id={`memory-path-${environmentId}`}
            placeholder="~/Documents/Repositories/memory-store"
            value={draft ?? saved}
            disabled={disabled}
            onChange={(event) => setDraft(event.target.value)}
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          disabled={disabled || draft === null || draft.trim() === saved}
        >
          {gt("Save")}
        </Button>
      </div>
    </form>
  );
}

export function MemoryStoreSettings() {
  const gt = useGT();
  const { environments } = useEnvironments();
  return (
    <SettingsRow
      id="memory-store-path"
      title={gt("Memory store path")}
      description={gt("Leave blank to use the default checkout on that machine.")}
    >
      <div className="flex flex-col gap-3">
        {environments.map((environment) => (
          <StorePath key={environment.environmentId} environment={environment} />
        ))}
      </div>
    </SettingsRow>
  );
}
