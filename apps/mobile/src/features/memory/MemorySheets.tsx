import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  MemoryProjectSlug,
  type MemoryDomain,
  type MemoryEdit,
  type MemoryEntry,
  type MemoryKind,
  type MemorySnapshot,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { useGT, useLocale } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { Sheet } from "../../components/ui/Sheet";
import { PickerField, RuleBudget, ScopeIcon, type MemoryScopeChoice } from "./MemoryControls";
import { bindingKey, projectScope, scopeFor } from "@t3tools/client-runtime/memory";

const isProjectSlug = Schema.is(MemoryProjectSlug);

interface SheetFormProps {
  readonly snapshot: MemorySnapshot;
  readonly scopes: readonly MemoryScopeChoice[];
  readonly error: string | null;
  readonly busy: boolean;
  /** Saving is off, such as while offline; the draft stays. */
  readonly locked: boolean;
  readonly onClose: () => void;
  readonly save: (edit: MemoryEdit) => void;
}

function Field(props: {
  readonly label: string;
  readonly hint?: string;
  readonly children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <Text textRole="footnote" className="px-1 font-t3-medium text-foreground-muted">
        {props.label}
      </Text>
      {props.children}
      {props.hint ? (
        <Text textRole="caption" className="px-1 text-foreground-muted">
          {props.hint}
        </Text>
      ) : null}
    </View>
  );
}

function FormSheet(
  props: Pick<SheetFormProps, "error" | "busy" | "locked" | "onClose" | "save"> & {
    readonly title: string;
    readonly dirty: boolean;
    readonly edit: MemoryEdit | null;
    readonly children: ReactNode;
  },
) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { edit } = props;
  const cancel = () => {
    if (!props.dirty) {
      props.onClose();
      return;
    }
    Dialog.confirm({
      title: gt("Discard changes?"),
      cancelText: gt("Keep editing"),
      confirmText: gt("Discard"),
      destructive: true,
      onConfirm: props.onClose,
    });
  };
  return (
    // A swipe must not throw away a draft, so once something changed only Cancel leaves.
    <Sheet title={props.title} onClose={props.onClose} dismissDisabled={props.busy || props.dirty}>
      <ScrollView
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 px-5 pt-3"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
      >
        {props.children}
        {props.error ? <ErrorBanner message={props.error} /> : null}
        <View className="gap-1">
          <Button
            fullWidth
            tone="primary"
            label={gt("Save")}
            loading={props.busy}
            disabled={props.locked || edit === null}
            onPress={() => {
              if (edit) props.save(edit);
            }}
          />
          <Button
            fullWidth
            tone="text"
            label={gt("Cancel")}
            disabled={props.busy}
            onPress={cancel}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");

/** An optional calendar date, stored as `YYYY-MM-DD` and picked in local time. */
function DateField(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [year, month, day] = props.value.split("-").map(Number);
  const date = year && month && day ? new Date(year, month - 1, day, 12) : null;
  const pick = (next: Date) =>
    props.onChange(`${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}`);
  const label = date
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date)
    : gt("Add date");
  return (
    <Field label={props.label}>
      <View className="flex-row items-center gap-2">
        <Button
          size="compact"
          icon="calendar.badge.clock"
          label={label}
          accessibilityLabel={`${props.label}, ${label}`}
          onPress={() => {
            if (!date) pick(new Date());
            setOpen((value) => !value);
          }}
        />
        {date ? (
          <Button
            size="compact"
            tone="text"
            label={gt("Clear")}
            accessibilityLabel={gt("Clear review date")}
            onPress={() => {
              props.onChange("");
              setOpen(false);
            }}
          />
        ) : null}
      </View>
      {open && date ? (
        <DateTimePicker
          value={date}
          mode="date"
          display={Platform.OS === "ios" ? "spinner" : "default"}
          onDismiss={() => setOpen(false)}
          onValueChange={(_, selected) => {
            // Android shows a dialog that closes on pick; iOS stays inline.
            if (Platform.OS === "android") setOpen(false);
            pick(selected);
          }}
        />
      ) : null}
    </Field>
  );
}

export function MemoryEditorSheet({
  entry,
  initialScope,
  onReview,
  snapshot,
  scopes,
  ...props
}: SheetFormProps & {
  readonly entry: MemoryEntry | null;
  readonly initialScope: string;
  readonly onReview: () => void;
}) {
  const gt = useGT();
  const [scope, setScope] = useState(entry ? (scopeFor(entry) ?? "") : initialScope);
  const [kind, setKind] = useState<MemoryKind>(entry?.kind ?? "note");
  const [text, setText] = useState(entry?.text ?? "");
  const [why, setWhy] = useState(entry?.why ?? "");
  const [revisit, setRevisit] = useState(entry?.revisit ?? "");
  const [until, setUntil] = useState(entry?.until ?? "");
  // The version this draft was last compared with.
  const [reviewed, setReviewed] = useState(entry);
  const latest = entry ? snapshot.entries.find((item) => item.id === entry.id) : null;
  const changed = !props.busy && entry !== null && !Equal.equals(reviewed, latest);
  const dirty =
    scope !== (reviewed ? (scopeFor(reviewed) ?? "") : initialScope) ||
    kind !== (reviewed?.kind ?? "note") ||
    text !== (reviewed?.text ?? "") ||
    why !== (reviewed?.why ?? "") ||
    revisit !== (reviewed?.revisit ?? "") ||
    until !== (reviewed?.until ?? "");
  // Take the latest value of each field the draft left alone; keep what was typed.
  const review = (version: MemoryEntry) => {
    if (!reviewed) return;
    if (scope === (scopeFor(reviewed) ?? "")) setScope(scopeFor(version) ?? "");
    if (kind === reviewed.kind) setKind(version.kind);
    if (text === reviewed.text) setText(version.text);
    if (why === (reviewed.why ?? "")) setWhy(version.why ?? "");
    if (revisit === (reviewed.revisit ?? "")) setRevisit(version.revisit ?? "");
    if (until === (reviewed.until ?? "")) setUntil(version.until ?? "");
    setReviewed(version);
    onReview();
  };
  const choice = scopes.find((item) => item.value === scope);
  const fields = { scope, kind, text: text.trim() };
  const edit: MemoryEdit | null =
    changed || !fields.text || !choice
      ? null
      : entry
        ? {
            type: "update",
            id: entry.id,
            ...fields,
            why: why.trim() || null,
            revisit: revisit.trim() || null,
            until: until || null,
          }
        : { type: "create", ...fields, ...(why.trim() ? { why: why.trim() } : {}) };

  return (
    <FormSheet
      {...props}
      error={changed ? null : props.error}
      title={entry ? gt("Edit memory") : gt("New memory")}
      dirty={dirty}
      edit={edit}
    >
      {changed ? (
        <View className="gap-3 rounded-2xl border border-warning-border bg-warning p-3.5">
          <Text
            accessibilityRole="alert"
            textRole="footnote"
            className="font-t3-medium text-warning-foreground"
          >
            {latest
              ? gt("This memory changed on another device. Your draft is kept.")
              : gt("This memory no longer exists. Copy anything you want to keep.")}
          </Text>
          {latest ? (
            <>
              <View className="gap-1">
                <Text textRole="caption" className="text-warning-foreground">
                  {[
                    gt("Latest version"),
                    scopes.find((item) => item.value === scopeFor(latest))?.label,
                    latest.kind === "rule" ? gt("Rule") : gt("Note"),
                    latest.until,
                    latest.revisit,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <Text selectable textRole="footnote">
                  {latest.text}
                </Text>
                {latest.why ? (
                  <Text selectable textRole="footnote" className="text-foreground-muted">
                    {latest.why}
                  </Text>
                ) : null}
              </View>
              <Button
                size="compact"
                label={gt("Continue with my draft")}
                onPress={() => review(latest)}
              />
            </>
          ) : null}
        </View>
      ) : null}
      <Field label={gt("Decision")}>
        <TextInput
          accessibilityLabel={gt("Decision")}
          multiline
          maxLength={1000}
          value={text}
          onChangeText={setText}
          editable={!props.busy}
          textAlignVertical="top"
          style={{ minHeight: 104 }}
        />
      </Field>
      <Field label={gt("Project")}>
        <PickerField
          label={gt("Project")}
          placeholder={gt("Choose a project")}
          choices={scopes}
          value={scope}
          icon={<ScopeIcon scope={choice} size={20} />}
          onChange={setScope}
        />
      </Field>
      <Field
        label={gt("Kind")}
        hint={
          kind === "rule"
            ? gt("Agents get this rule on every turn")
            : gt("Agents find it when they search")
        }
      >
        <SegmentedControl<MemoryKind>
          options={[
            { value: "note", label: gt("Note") },
            { value: "rule", label: gt("Rule") },
          ]}
          selected={kind}
          onSelect={setKind}
        />
        {kind === "rule" ? <RuleBudget snapshot={snapshot} scopes={scopes} scope={scope} /> : null}
      </Field>
      <Field label={gt("Reason")}>
        <TextInput
          accessibilityLabel={gt("Reason")}
          multiline
          maxLength={500}
          value={why}
          onChangeText={setWhy}
          editable={!props.busy}
        />
      </Field>
      {entry ? (
        <>
          <Field label={gt("Review when")}>
            <TextInput
              accessibilityLabel={gt("Review when")}
              multiline
              maxLength={500}
              value={revisit}
              onChangeText={setRevisit}
              editable={!props.busy}
            />
          </Field>
          <DateField label={gt("Review date")} value={until} onChange={setUntil} />
        </>
      ) : null}
    </FormSheet>
  );
}

const slugFor = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 64)
    .replace(/^-+|-+$/g, "");

export function BindProjectSheet({
  unbound,
  snapshot,
  scopes,
  ...props
}: SheetFormProps & { readonly unbound: readonly EnvironmentProject[] }) {
  const gt = useGT();
  // The project itself, so the draft survives while its environment reconnects.
  const [projectId, setProjectId] = useState(unbound[0] ? bindingKey(unbound[0]) : "");
  const project = unbound.find((item) => bindingKey(item) === projectId);
  const [target, setTarget] = useState("");
  const [domain, setDomain] = useState<MemoryDomain | "">("");
  const [customSlug, setCustomSlug] = useState<string | null>(null);
  const existing = snapshot.projects.find((item) => projectScope(item) === target);
  const slug = customSlug ?? slugFor(project?.title ?? "");
  const repository = project?.repositoryIdentity?.canonicalKey;
  const duplicate = !target && snapshot.projects.some((item) => item.slug === slug);
  const selectedDomain = existing?.domain ?? domain;
  const edit: MemoryEdit | null =
    !selectedDomain || !project || (target ? !existing : duplicate || !isProjectSlug(slug))
      ? null
      : {
          type: "bindProject",
          slug: existing?.slug ?? slug,
          title: existing?.title ?? project.title,
          domain: selectedDomain,
          ...(repository ? { repository } : { projectTitle: project.title }),
        };

  return (
    <FormSheet
      {...props}
      title={gt("Bind project")}
      dirty={target !== "" || domain !== "" || customSlug !== null}
      edit={edit}
    >
      <Field label={gt("T3 project")} hint={repository ?? undefined}>
        <PickerField
          label={gt("T3 project")}
          placeholder={gt("Choose a project")}
          choices={unbound.map((item) => ({ value: bindingKey(item), label: item.title }))}
          value={projectId}
          icon={
            project ? (
              <ScopeIcon scope={{ value: "", label: project.title, project }} size={20} />
            ) : null
          }
          onChange={(key) => {
            setProjectId(key);
            setTarget("");
            setDomain("");
            setCustomSlug(null);
          }}
        />
      </Field>
      <Field label={gt("Memory project")}>
        <PickerField
          label={gt("Memory project")}
          placeholder={gt("Choose a project")}
          choices={[
            { value: "", label: gt("New memory project") },
            ...scopes.filter((item) => !item.value.endsWith("/_all")),
          ]}
          value={target}
          icon={
            target ? (
              <ScopeIcon scope={scopes.find((item) => item.value === target)} size={20} />
            ) : undefined
          }
          onChange={setTarget}
        />
      </Field>
      {target ? null : (
        <>
          <Field
            label={gt("Domain")}
            hint={gt("Work projects also get work rules. Personal projects never do.")}
          >
            <SegmentedControl<MemoryDomain | "">
              options={[
                { value: "personal", label: gt("Personal") },
                { value: "work", label: gt("Work") },
              ]}
              selected={domain}
              onSelect={setDomain}
            />
          </Field>
          <Field
            label={gt("Project slug")}
            hint={
              duplicate
                ? gt("Choose the existing project or use a different slug.")
                : gt("Lowercase letters, digits and hyphens only.")
            }
          >
            <TextInput
              accessibilityLabel={gt("Project slug")}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              maxLength={64}
              value={slug}
              onChangeText={setCustomSlug}
              editable={!props.busy}
            />
          </Field>
        </>
      )}
    </FormSheet>
  );
}
