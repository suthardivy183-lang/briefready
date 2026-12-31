"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Code2,
  Download,
  HelpCircle,
  ListChecks,
  PenLine,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type { PendingFieldConflicts } from "@/lib/briefEditSync";
import { useToast } from "@/hooks/useToast";
import { inferDefaultDebtTier, OPEN_DEBT_STATUSES } from "@/lib/decisionDebt";
import {
  generateBriefMarkdown,
  generateBriefPlainText,
  type BriefExportMode,
} from "@/lib/exportBrief";
import {
  TO_BE_CONFIRMED,
  type ChecklistItem,
  type DecisionDebt,
  type DraftBrief,
  type EvidenceItem,
} from "@/types/brief";
import { ToastBanner } from "@/components/ToastBanner";

export type EditableScalarBriefKey =
  | "projectType"
  | "projectGoal"
  | "targetDeadline"
  | "pageOrScopeSize"
  | "contentOwner"
  | "budgetConstraint"
  | "definitionOfDone";

const BRIEF_FIELDS: readonly {
  key: EditableScalarBriefKey;
  label: string;
  multiline?: boolean;
}[] = [
  { key: "projectType", label: "Project Type" },
  { key: "projectGoal", label: "Project Goal", multiline: true },
  { key: "targetDeadline", label: "Target Deadline" },
  { key: "pageOrScopeSize", label: "Deliverable Scope / Size" },
  { key: "contentOwner", label: "Content & Assets" },
  { key: "budgetConstraint", label: "Budget" },
  { key: "definitionOfDone", label: "Definition of Done", multiline: true },
];

interface DraftBriefTabProps {
  draftBrief: DraftBrief;
  items: readonly EvidenceItem[];
  checklist: readonly ChecklistItem[];
  decisionDebt: DecisionDebt;
  manuallyConfirmedFields: ReadonlySet<string>;
  editedBriefFields: ReadonlySet<string>;
  pendingFieldConflicts?: PendingFieldConflicts;
  onUpdateBriefField: (
    key: EditableScalarBriefKey,
    value: string,
    wasPreviouslyTbc: boolean,
  ) => void;
  onResolveFieldConflict?: (
    key: EditableScalarBriefKey,
    action: "apply_client" | "keep_mine",
  ) => void;
  onUpdateConstraints: (constraints: string[]) => void;
  onUpdateExclusions: (exclusions: string[]) => void;
  onToggleChecklistItem: (id: string) => void;
  onUpdateChecklistTask: (id: string, task: string) => void;
  onDeleteChecklistItem: (id: string) => void;
  onAddChecklistItem: (task: string) => void;
}

export function DraftBriefTab({
  draftBrief,
  items,
  checklist,
  decisionDebt,
  manuallyConfirmedFields,
  editedBriefFields,
  pendingFieldConflicts = {},
  onUpdateBriefField,
  onResolveFieldConflict,
  onUpdateConstraints,
  onUpdateExclusions,
  onToggleChecklistItem,
  onUpdateChecklistTask,
  onDeleteChecklistItem,
  onAddChecklistItem,
}: DraftBriefTabProps) {
  const [specMode, setSpecMode] = useState<BriefExportMode>("client_brief");
  const [showDebtBreakdown, setShowDebtBreakdown] = useState(false);

  const [editingField, setEditingField] =
    useState<EditableScalarBriefKey | null>(null);
  const [fieldDraft, setFieldDraft] = useState("");
  const [editingWasTbc, setEditingWasTbc] = useState(false);

  const [newConstraint, setNewConstraint] = useState("");
  const [newExclusion, setNewExclusion] = useState("");
  const [newDeliverable, setNewDeliverable] = useState("");

  const [editingChecklistId, setEditingChecklistId] = useState<string | null>(
    null,
  );
  const [checklistDraft, setChecklistDraft] = useState("");

  const { toastMessage, showToast } = useToast();

  const debtBuckets = useMemo(() => {
    const tier1: EvidenceItem[] = [];
    const tier2: EvidenceItem[] = [];
    const tier3: EvidenceItem[] = [];

    for (const item of items) {
      if (!OPEN_DEBT_STATUSES.has(item.status)) continue;
      const tier = item.debtTier ?? inferDefaultDebtTier(item.category);
      if (tier === 1) tier1.push(item);
      else if (tier === 2) tier2.push(item);
      else tier3.push(item);
    }

    return { tier1, tier2, tier3 };
  }, [items]);

  const confirmedTasks = useMemo(
    () => checklist.filter((entry) => entry.status === "confirmed"),
    [checklist],
  );
  const openTasks = useMemo(
    () => checklist.filter((entry) => entry.status !== "confirmed"),
    [checklist],
  );

  const confirmedEarsItems = useMemo(
    () =>
      items.filter(
        (item) =>
          item.status === "confirmed" &&
          item.earsCriterion !== null &&
          item.earsCriterion.trim().length > 0,
      ),
    [items],
  );

  const readinessSummary = useMemo(() => {
    const { estimationBlockers, implementationBlockers } = decisionDebt;
    if (estimationBlockers > 0) {
      return {
        tone: "conflict" as const,
        icon: ShieldAlert,
        text: `${estimationBlockers} key ${estimationBlockers === 1 ? "detail needs" : "details need"} confirmation before quoting a fixed price.`,
      };
    }
    if (implementationBlockers > 0) {
      return {
        tone: "unclear" as const,
        icon: AlertTriangle,
        text: `Ready for a ballpark estimate — ${implementationBlockers} ${implementationBlockers === 1 ? "detail" : "details"} left before kickoff.`,
      };
    }
    return {
      tone: "confirmed" as const,
      icon: CheckCircle2,
      text: "Ready to share — all core details are verified.",
    };
  }, [decisionDebt]);

  const startFieldEdit = (key: EditableScalarBriefKey) => {
    const currentVal = draftBrief[key];
    const isTbc = currentVal.trim() === TO_BE_CONFIRMED;
    setEditingField(key);
    setEditingWasTbc(isTbc);
    setFieldDraft(isTbc ? "" : currentVal);
  };

  const commitFieldEdit = (key: EditableScalarBriefKey) => {
    const trimmed = fieldDraft.trim();
    const nextValue = trimmed.length > 0 ? trimmed : TO_BE_CONFIRMED;
    onUpdateBriefField(key, nextValue, editingWasTbc);
    setEditingField(null);
  };

  const handleAddConstraint = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newConstraint.trim();
    if (!trimmed) return;
    if (!draftBrief.confirmedConstraints.includes(trimmed)) {
      onUpdateConstraints([...draftBrief.confirmedConstraints, trimmed]);
    }
    setNewConstraint("");
  };

  const handleUpdateConstraintAt = (index: number, value: string) => {
    onUpdateConstraints(
      draftBrief.confirmedConstraints.map((item, idx) =>
        idx === index ? value : item,
      ),
    );
  };

  const handleRemoveConstraintAt = (index: number) => {
    onUpdateConstraints(
      draftBrief.confirmedConstraints.filter((_, idx) => idx !== index),
    );
  };

  const handleAddExclusion = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newExclusion.trim();
    if (!trimmed) return;
    if (!draftBrief.outOfScopeExclusions.includes(trimmed)) {
      onUpdateExclusions([...draftBrief.outOfScopeExclusions, trimmed]);
    }
    setNewExclusion("");
  };

  const handleRemoveExclusionAt = (index: number) => {
    onUpdateExclusions(
      draftBrief.outOfScopeExclusions.filter((_, idx) => idx !== index),
    );
  };

  const handleAddDeliverable = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newDeliverable.trim();
    if (!trimmed) return;
    onAddChecklistItem(trimmed);
    setNewDeliverable("");
  };

  const startChecklistEdit = (item: ChecklistItem) => {
    setEditingChecklistId(item.id);
    setChecklistDraft(item.task);
  };

  const commitChecklistEdit = (item: ChecklistItem) => {
    const trimmed = checklistDraft.trim();
    if (trimmed.length > 0 && trimmed !== item.task) {
      onUpdateChecklistTask(item.id, trimmed);
    }
    setEditingChecklistId(null);
  };

  const handleCopyPlainText = async () => {
    const plain = generateBriefPlainText({
      draftBrief,
      items,
      checklist,
      decisionDebt,
      mode: specMode,
    });
    try {
      await navigator.clipboard.writeText(plain);
      showToast("Copied to clipboard!");
    } catch {
      showToast("Clipboard unavailable in this browser context.");
    }
  };

  const handleCopyMarkdown = async () => {
    const markdown = generateBriefMarkdown({
      draftBrief,
      items,
      checklist,
      decisionDebt,
      mode: specMode,
    });
    try {
      await navigator.clipboard.writeText(markdown);
      showToast("Copied Markdown to clipboard!");
    } catch {
      showToast("Clipboard unavailable in this browser context.");
    }
  };

  const handleDownloadMarkdown = () => {
    const markdown = generateBriefMarkdown({
      draftBrief,
      items,
      checklist,
      decisionDebt,
      mode: specMode,
    });
    const filename =
      specMode === "developer_ears"
        ? "briefready-dev-spec.md"
        : "briefready-brief.md";

    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(`Downloaded ${filename}`);
  };

  const ReadinessIcon = readinessSummary.icon;

  const renderChecklistRow = (item: ChecklistItem) => {
    const isEditingTask = editingChecklistId === item.id;
    const isHumanAdded =
      item.source === "human" || item.id.startsWith("chk-custom-");
    return (
      <li
        key={item.id}
        className="flex items-start gap-3 rounded-xl border border-border-subtle bg-canvas/60 px-3.5 py-2.5"
      >
        <input
          type="checkbox"
          checked={item.done}
          onChange={() => onToggleChecklistItem(item.id)}
          aria-label={item.task}
          className="mt-0.5 h-4 w-4 cursor-pointer rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
        />

        <div className="min-w-0 flex-1">
          {isEditingTask ? (
            <input
              autoFocus
              type="text"
              value={checklistDraft}
              onChange={(event) => setChecklistDraft(event.target.value)}
              onBlur={() => commitChecklistEdit(item)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === "Escape") {
                  event.preventDefault();
                  commitChecklistEdit(item);
                }
              }}
              className="w-full rounded-lg border border-slate-400 bg-surface px-2.5 py-1 text-xs text-ink-primary focus:outline-none"
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => startChecklistEdit(item)}
                title="Click to edit"
                className={`cursor-pointer text-left text-xs font-medium hover:underline ${
                  item.done
                    ? "text-ink-muted line-through"
                    : "text-ink-primary"
                }`}
              >
                {item.task}
              </button>
              {isHumanAdded && (
                <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-ink-secondary">
                  <PenLine className="h-2.5 w-2.5" aria-hidden="true" />
                  Added by you
                </span>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onDeleteChecklistItem(item.id)}
          aria-label={`Delete ${item.task}`}
          className="cursor-pointer rounded-md p-1 text-ink-muted transition-colors hover:bg-surface hover:text-conflict-text"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </li>
    );
  };

  return (
    <div className="space-y-5">
      <ToastBanner message={toastMessage} />

      {/* Calm Readiness Bar + Optional Expandable Breakdown */}
      <section className="space-y-2.5">
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs ${
            readinessSummary.tone === "conflict"
              ? "border-conflict-border bg-conflict-bg/60 text-conflict-text"
              : readinessSummary.tone === "unclear"
                ? "border-unclear-border bg-unclear-bg/60 text-unclear-text"
                : "border-confirmed-border bg-confirmed-bg/60 text-confirmed-text"
          }`}
        >
          <span className="inline-flex items-center gap-2 font-semibold">
            <ReadinessIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{readinessSummary.text}</span>
          </span>

          <button
            type="button"
            aria-expanded={showDebtBreakdown}
            onClick={() => setShowDebtBreakdown((prev) => !prev)}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium underline underline-offset-2 opacity-85 hover:opacity-100"
          >
            {showDebtBreakdown ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {showDebtBreakdown ? "Hide breakdown" : "See breakdown"}
          </button>
        </div>

        {showDebtBreakdown && (
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-conflict-border bg-surface p-3.5">
              <p className="text-[11px] font-semibold text-conflict-text">
                Before Quoting ({decisionDebt.estimationBlockers})
              </p>
              <ul className="mt-1.5 space-y-1 text-[11px] text-ink-secondary">
                {debtBuckets.tier1.length > 0 ? (
                  debtBuckets.tier1.map((item) => (
                    <li key={item.id} className="truncate">
                      · {item.title}
                    </li>
                  ))
                ) : (
                  <li className="text-confirmed-text">All clear</li>
                )}
              </ul>
            </div>

            <div className="rounded-xl border border-unclear-border bg-surface p-3.5">
              <p className="text-[11px] font-semibold text-unclear-text">
                Before Kickoff ({decisionDebt.implementationBlockers})
              </p>
              <ul className="mt-1.5 space-y-1 text-[11px] text-ink-secondary">
                {debtBuckets.tier2.length > 0 ? (
                  debtBuckets.tier2.map((item) => (
                    <li key={item.id} className="truncate">
                      · {item.title}
                    </li>
                  ))
                ) : (
                  <li className="text-confirmed-text">All clear</li>
                )}
              </ul>
            </div>

            <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
              <p className="text-[11px] font-semibold text-ink-secondary">
                Design Preferences ({decisionDebt.designDeferrables})
              </p>
              <ul className="mt-1.5 space-y-1 text-[11px] text-ink-secondary">
                {debtBuckets.tier3.length > 0 ? (
                  debtBuckets.tier3.map((item) => (
                    <li key={item.id} className="truncate">
                      · {item.title}
                    </li>
                  ))
                ) : (
                  <li className="text-ink-muted">None</li>
                )}
              </ul>
            </div>
          </div>
        )}
      </section>

      {/* Simple Export Toolbar */}
      <section className="editorial-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyPlainText}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-obsidian px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-obsidian-hover"
          >
            <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
            Copy for WhatsApp / Email
          </button>
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-ink-primary"
          >
            Copy Markdown
          </button>
          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-surface-subtle hover:text-ink-primary"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download .md
          </button>
        </div>

        <button
          type="button"
          aria-pressed={specMode === "developer_ears"}
          onClick={() =>
            setSpecMode((prev) =>
              prev === "client_brief" ? "developer_ears" : "client_brief",
            )
          }
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 ${
            specMode === "developer_ears"
              ? "border-obsidian bg-obsidian text-white"
              : "border-border-subtle bg-canvas text-ink-muted hover:text-ink-primary"
          }`}
        >
          <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
          Developer EARS Spec
        </button>
      </section>

      {/* Editorial Sign-Off Contract Brief Sheet */}
      <section className="editorial-sheet overflow-hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border-subtle bg-canvas/75 px-5 py-4 sm:px-6">
          <div>
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-ink-muted">
              Draft — Review Before Sharing
            </p>
            <h3 className="mt-0.5 font-serif text-2xl leading-tight text-ink-primary">
              Project Scope Brief
            </h3>
          </div>
          <span className="font-mono text-[11px] text-ink-muted">
            Click any field to edit
          </span>
        </div>

        <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
          {BRIEF_FIELDS.map((field) => {
            const value = draftBrief[field.key];
            const isTbc = value.trim() === TO_BE_CONFIRMED;
            const isEditing = editingField === field.key;
            const isManuallyConfirmed =
              !isTbc && manuallyConfirmedFields.has(field.key);
            const isHumanEdited =
              !isTbc &&
              !isManuallyConfirmed &&
              editedBriefFields.has(field.key);

            return (
              <div
                key={field.key}
                className={field.multiline ? "sm:col-span-2" : undefined}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-secondary">
                    {field.label}
                  </span>
                  {isManuallyConfirmed && (
                    <span className="text-[10px] font-medium text-confirmed-text">
                      Confirmed by you
                    </span>
                  )}
                  {isHumanEdited && (
                    <span className="text-[10px] font-medium text-ink-muted">
                      Edited
                    </span>
                  )}
                </div>

                {isEditing ? (
                  field.multiline ? (
                    <textarea
                      autoFocus
                      rows={2}
                      value={fieldDraft}
                      placeholder={`Enter ${field.label.toLowerCase()}...`}
                      onChange={(event) => setFieldDraft(event.target.value)}
                      onBlur={() => commitFieldEdit(field.key)}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Escape" ||
                          ((event.metaKey || event.ctrlKey) &&
                            event.key === "Enter")
                        ) {
                          event.preventDefault();
                          commitFieldEdit(field.key);
                        }
                      }}
                      className="w-full rounded-xl border border-slate-400 bg-surface px-3 py-2 text-xs leading-relaxed text-ink-primary focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    />
                  ) : (
                    <input
                      autoFocus
                      type="text"
                      value={fieldDraft}
                      placeholder={`Enter ${field.label.toLowerCase()}...`}
                      onChange={(event) => setFieldDraft(event.target.value)}
                      onBlur={() => commitFieldEdit(field.key)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === "Escape") {
                          event.preventDefault();
                          commitFieldEdit(field.key);
                        }
                      }}
                      className="w-full rounded-xl border border-slate-400 bg-surface px-3 py-2 text-xs text-ink-primary focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    />
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => startFieldEdit(field.key)}
                    className={`group flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                      isTbc
                        ? "border-dashed border-missing-border bg-missing-bg/30 hover:border-missing-accent hover:bg-missing-bg/50"
                        : "border-border-subtle bg-canvas/70 hover:border-border-strong hover:bg-surface"
                    }`}
                  >
                    {isTbc ? (
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-missing-accent">
                        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        To be confirmed
                      </span>
                    ) : (
                      <span className="text-xs leading-relaxed text-ink-primary">
                        {value}
                      </span>
                    )}
                    <PenLine
                      className="h-3.5 w-3.5 shrink-0 text-ink-muted opacity-0 transition-opacity group-hover:opacity-100"
                      aria-hidden="true"
                    />
                  </button>
                )}

                {pendingFieldConflicts[field.key] && onResolveFieldConflict && (
                  <div
                    role="status"
                    className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-unclear-border bg-unclear-bg/70 px-3 py-2 text-[11px] text-unclear-text"
                  >
                    <span>
                      New client evidence:{" "}
                      <strong className="font-mono text-ink-primary">
                        &ldquo;{pendingFieldConflicts[field.key]}&rdquo;
                      </strong>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onResolveFieldConflict(field.key, "apply_client")
                        }
                        className="cursor-pointer rounded-md bg-obsidian px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-obsidian-hover"
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onResolveFieldConflict(field.key, "keep_mine")
                        }
                        className="cursor-pointer rounded-md border border-unclear-border bg-surface px-2 py-0.5 text-[10px] font-semibold text-ink-primary hover:bg-surface-subtle"
                      >
                        Keep mine
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Optional Developer EARS Spec Preview Panel */}
      {specMode === "developer_ears" && (
        <section className="rounded-2xl border border-slate-800 bg-slate-950 p-5 text-slate-100 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h3 className="font-mono text-xs font-semibold text-white">
                Developer EARS Acceptance Criteria (Confirmed Only)
              </h3>
            </div>
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] text-emerald-300">
              Cursor · Kiro · Spec Kit Ready
            </span>
          </div>

          {confirmedEarsItems.length === 0 ? (
            <p className="mt-3 font-mono text-xs text-slate-400">
              No confirmed EARS criteria yet. Unconfirmed features are strictly
              excluded.
            </p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {confirmedEarsItems.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/90 p-3"
                >
                  <p className="text-xs font-semibold text-white">
                    {item.title}
                  </p>
                  <p className="mt-1 font-mono text-xs leading-relaxed text-emerald-300">
                    {item.earsCriterion}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Clean Split Checklist: Included Deliverables vs Still To Confirm */}
      <section className="editorial-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ListChecks
              className="h-4 w-4 text-ink-muted"
              aria-hidden="true"
            />
            <h3 className="text-sm font-semibold text-ink-primary">
              Deliverables Checklist
            </h3>
          </div>
          <span className="font-mono text-xs text-ink-muted">
            {checklist.filter((item) => item.done).length}/{checklist.length}{" "}
            done
          </span>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-confirmed-text">
            Included Deliverables ({confirmedTasks.length})
          </p>
          {confirmedTasks.length === 0 ? (
            <p className="text-xs text-ink-muted">
              No confirmed deliverables yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {confirmedTasks.map(renderChecklistRow)}
            </ul>
          )}
        </div>

        {openTasks.length > 0 && (
          <div className="space-y-2 border-t border-border-subtle pt-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-missing-accent">
              Still To Confirm ({openTasks.length})
            </p>
            <ul className="space-y-2">{openTasks.map(renderChecklistRow)}</ul>
          </div>
        )}

        <form onSubmit={handleAddDeliverable} className="flex gap-2 pt-1">
          <input
            type="text"
            value={newDeliverable}
            onChange={(event) => setNewDeliverable(event.target.value)}
            placeholder="Add a deliverable or task..."
            className="min-w-0 flex-1 rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted focus:border-slate-400 focus:bg-surface focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newDeliverable.trim()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs font-semibold text-ink-primary hover:border-border-strong hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add
          </button>
        </form>
      </section>

      {/* Out of Scope (Scope Protection) + Confirmed Constraints */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="flex flex-col justify-between rounded-2xl border border-excluded-border bg-excluded-bg/30 p-5">
          <div>
            <div className="flex items-center gap-2">
              <Ban
                className="h-4 w-4 text-excluded-text"
                aria-hidden="true"
              />
              <h3 className="text-sm font-semibold text-excluded-text">
                Out of Scope
              </h3>
            </div>

            {draftBrief.outOfScopeExclusions.length > 0 && (
              <ul className="mt-3 space-y-2">
                {draftBrief.outOfScopeExclusions.map((exclusion, idx) => (
                  <li
                    key={`exclusion-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-xl border border-excluded-border bg-surface px-3 py-2 text-xs text-excluded-text"
                  >
                    <span className="line-through decoration-indigo-400">
                      {exclusion}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveExclusionAt(idx)}
                      aria-label={`Remove exclusion ${exclusion}`}
                      className="cursor-pointer rounded p-1 text-indigo-400 hover:bg-excluded-bg hover:text-conflict-text"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={handleAddExclusion} className="mt-4 flex gap-2">
            <input
              type="text"
              value={newExclusion}
              onChange={(event) => setNewExclusion(event.target.value)}
              placeholder='e.g. "No online payments in Phase 1"'
              className="min-w-0 flex-1 rounded-lg border border-excluded-border bg-surface px-3 py-1.5 text-xs text-ink-primary placeholder:text-indigo-900/45 focus:border-excluded-text focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newExclusion.trim()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:bg-indigo-300"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add
            </button>
          </form>
        </section>

        <section className="editorial-card flex flex-col justify-between p-5">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck
                className="h-4 w-4 text-confirmed-text"
                aria-hidden="true"
              />
              <h3 className="text-sm font-semibold text-ink-primary">
                Constraints
              </h3>
            </div>

            {draftBrief.confirmedConstraints.length > 0 && (
              <ul className="mt-3 space-y-2">
                {draftBrief.confirmedConstraints.map((constraint, idx) => (
                  <li
                    key={`constraint-${idx}`}
                    className="flex items-center gap-2 rounded-xl border border-confirmed-border/70 bg-confirmed-bg/30 px-2.5 py-1.5"
                  >
                    <input
                      type="text"
                      value={constraint}
                      aria-label={`Constraint ${idx + 1}`}
                      onChange={(event) =>
                        handleUpdateConstraintAt(idx, event.target.value)
                      }
                      className="min-w-0 flex-1 bg-transparent text-xs text-ink-primary focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveConstraintAt(idx)}
                      aria-label={`Remove constraint ${constraint}`}
                      className="cursor-pointer rounded p-1 text-ink-muted hover:bg-surface hover:text-conflict-text"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <form onSubmit={handleAddConstraint} className="mt-4 flex gap-2">
            <input
              type="text"
              value={newConstraint}
              onChange={(event) => setNewConstraint(event.target.value)}
              placeholder='e.g. "Deploy to client Vercel account"'
              className="min-w-0 flex-1 rounded-lg border border-border-subtle bg-canvas px-3 py-1.5 text-xs text-ink-primary placeholder:text-ink-muted focus:border-slate-400 focus:bg-surface focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newConstraint.trim()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-border-strong hover:bg-surface-subtle hover:text-ink-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
