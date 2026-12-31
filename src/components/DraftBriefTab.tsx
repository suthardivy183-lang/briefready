"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Copy,
  Download,
  FileText,
  HelpCircle,
  ListChecks,
  PenLine,
  Plus,
  Printer,
  QrCode,
  Quote,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { PendingFieldConflicts } from "@/lib/briefEditSync";
import { cn } from "@/lib/cn";
import { useToast } from "@/hooks/useToast";
import {
  buildShareableBriefUrl,
  computeScopeFingerprint,
  normalizeBriefSignOffPayload,
} from "@/lib/briefSignOffLink";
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
import { QrShareModal } from "@/components/QrShareModal";
import { ToastBanner } from "@/components/ToastBanner";
import {
  AnimatedDisclosure,
  EDITORIAL_EASE,
  EDITORIAL_SPRING,
  LiquidGlassButton,
  NumberTicker,
  Reveal,
  SlidingGlassTabs,
  SpotlightCard,
  StaggerItem,
  StaggerList,
  type SlidingGlassTabItem,
  type SpotlightCardAccent,
} from "@/components/ui";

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
  code: string;
  multiline?: boolean;
}[] = [
  { key: "projectType", label: "Project Type", code: "01" },
  { key: "projectGoal", label: "Project Goal", code: "02", multiline: true },
  { key: "targetDeadline", label: "Target Deadline", code: "03" },
  { key: "pageOrScopeSize", label: "Deliverable Scope / Size", code: "04" },
  { key: "contentOwner", label: "Content & Assets", code: "05" },
  { key: "budgetConstraint", label: "Budget", code: "06" },
  {
    key: "definitionOfDone",
    label: "Definition of Done",
    code: "07",
    multiline: true,
  },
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
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [signOffUrl, setSignOffUrl] = useState("");

  const { toastMessage, showToast } = useToast();

  const scopeFingerprint = useMemo(
    () =>
      computeScopeFingerprint(
        normalizeBriefSignOffPayload({
          draftBrief,
          items,
          checklist,
          decisionDebt,
          generatedAt: "1970-01-01T00:00:00.000Z",
        }),
      ),
    [draftBrief, items, checklist, decisionDebt],
  );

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
  const completedTaskCount = useMemo(
    () => checklist.filter((entry) => entry.done).length,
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

  const scalarFieldStats = useMemo(() => {
    let tbcCount = 0;
    for (const field of BRIEF_FIELDS) {
      if (draftBrief[field.key].trim() === TO_BE_CONFIRMED) {
        tbcCount += 1;
      }
    }
    return {
      confirmedCount: BRIEF_FIELDS.length - tbcCount,
      tbcCount,
    };
  }, [draftBrief]);

  const readinessSummary = useMemo(() => {
    const { estimationBlockers, implementationBlockers } = decisionDebt;
    if (estimationBlockers > 0) {
      return {
        tone: "conflict" as const,
        accent: "crimson" as SpotlightCardAccent,
        badgeLabel: "Blocked for Fixed Quote",
        icon: ShieldAlert,
        lampClass:
          "status-lamp status-lamp-pulse bg-red-600 text-red-500/65 shadow-[0_0_8px_rgba(220,38,38,0.65)]",
        text: `${estimationBlockers} key ${estimationBlockers === 1 ? "detail needs" : "details need"} confirmation before quoting a fixed price.`,
      };
    }
    if (implementationBlockers > 0) {
      return {
        tone: "unclear" as const,
        accent: "amber" as SpotlightCardAccent,
        badgeLabel: "Indicative Estimate Ready",
        icon: AlertTriangle,
        lampClass:
          "status-lamp status-lamp-pulse bg-amber-500 text-amber-500/60 shadow-[0_0_8px_rgba(245,158,11,0.55)]",
        text: `Ready for a ballpark estimate — ${implementationBlockers} ${implementationBlockers === 1 ? "detail" : "details"} left before kickoff.`,
      };
    }
    return {
      tone: "confirmed" as const,
      accent: "emerald" as SpotlightCardAccent,
      badgeLabel: "Ready to Quote & Share",
      icon: CheckCircle2,
      lampClass:
        "status-lamp bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]",
      text: "Ready to share — all core estimation and build details are verified.",
    };
  }, [decisionDebt]);

  const exportModeTabs = useMemo<
    ReadonlyArray<SlidingGlassTabItem<BriefExportMode>>
  >(
    () => [
      {
        id: "client_brief",
        label: "Plain Client Brief",
        icon: <FileText className="h-3.5 w-3.5" />,
      },
      {
        id: "developer_ears",
        label: "Developer EARS Spec",
        icon: <Code2 className="h-3.5 w-3.5" />,
        badge:
          confirmedEarsItems.length > 0 ? confirmedEarsItems.length : undefined,
        badgeTone: "emerald",
      },
    ],
    [confirmedEarsItems.length],
  );

  const debtTiers = useMemo(
    () => [
      {
        id: "tier-1",
        tierLabel: "Tier 1",
        weightLabel: "×3",
        title: "Estimation Blockers",
        subtitle: "Blocks fixed-price quoting",
        count: decisionDebt.estimationBlockers,
        items: debtBuckets.tier1,
        accent: "crimson" as SpotlightCardAccent,
        clearText: "Clear to quote",
        numberColor:
          decisionDebt.estimationBlockers > 0
            ? "text-conflict-text"
            : "text-confirmed-text",
        pillTone:
          "border-conflict-border/80 bg-conflict-bg/85 text-conflict-text",
        eyebrowTone:
          decisionDebt.estimationBlockers > 0
            ? "border-conflict-border bg-conflict-bg text-conflict-text"
            : "border-confirmed-border bg-confirmed-bg text-confirmed-text",
      },
      {
        id: "tier-2",
        tierLabel: "Tier 2",
        weightLabel: "×2",
        title: "Implementation Blockers",
        subtitle: "Clarify before sprint kickoff",
        count: decisionDebt.implementationBlockers,
        items: debtBuckets.tier2,
        accent: "amber" as SpotlightCardAccent,
        clearText: "Clear to build",
        numberColor:
          decisionDebt.implementationBlockers > 0
            ? "text-unclear-text"
            : "text-confirmed-text",
        pillTone: "border-unclear-border/85 bg-unclear-bg/90 text-unclear-text",
        eyebrowTone:
          decisionDebt.implementationBlockers > 0
            ? "border-unclear-border bg-unclear-bg text-unclear-text"
            : "border-confirmed-border bg-confirmed-bg text-confirmed-text",
      },
      {
        id: "tier-3",
        tierLabel: "Tier 3",
        weightLabel: "×1",
        title: "Design Deferrables",
        subtitle: "Safe to align during kickoff",
        count: decisionDebt.designDeferrables,
        items: debtBuckets.tier3,
        accent: "neutral" as SpotlightCardAccent,
        clearText: "No open notes",
        numberColor:
          decisionDebt.designDeferrables > 0
            ? "text-ink-primary"
            : "text-ink-muted",
        pillTone:
          "border-border-subtle bg-surface-subtle/90 text-ink-secondary",
        eyebrowTone: "border-border-strong bg-surface-subtle text-ink-secondary",
      },
    ],
    [decisionDebt, debtBuckets],
  );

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
      showToast("Copied plain text brief to clipboard!");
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
      showToast("Copied Markdown brief to clipboard!");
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

  const handlePrintBrief = () => {
    window.print();
  };

  const handleOpenSignOffModal = () => {
    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "https://briefready.app";
    const url = buildShareableBriefUrl(
      origin,
      {
        draftBrief,
        items,
        checklist,
        decisionDebt,
      },
      { maxUrlLength: 2250 },
    );
    setSignOffUrl(url);
    setIsQrModalOpen(true);
  };

  const ReadinessIcon = readinessSummary.icon;

  const renderChecklistRow = (item: ChecklistItem) => {
    const isEditingTask = editingChecklistId === item.id;
    const isHumanAdded =
      item.source === "human" || item.id.startsWith("chk-custom-");
    const isConfirmedItem = item.status === "confirmed";

    return (
      <motion.li
        key={item.id}
        layout="position"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6, transition: { duration: 0.16 } }}
        transition={{ duration: 0.24, ease: EDITORIAL_EASE }}
        className={cn(
          "group flex items-start gap-3 rounded-xl border px-3.5 py-2.5 transition-colors duration-200",
          item.done
            ? "border-border-subtle/70 bg-canvas/45"
            : isConfirmedItem
              ? "border-border-subtle bg-white/80 hover:border-border-strong hover:bg-white"
              : "border-dashed border-missing-border/75 bg-missing-bg/20 hover:border-missing-border hover:bg-missing-bg/35",
        )}
      >
        {/* Tactile Emerald Spring Checkbox */}
        <label className="relative mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            checked={item.done}
            onChange={() => onToggleChecklistItem(item.id)}
            aria-label={item.task}
            className="peer sr-only"
          />
          <motion.span
            whileTap={{ scale: 0.88 }}
            transition={EDITORIAL_SPRING}
            aria-hidden="true"
            className={cn(
              "flex h-[18px] w-[18px] items-center justify-center rounded-md border transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-obsidian peer-focus-visible:ring-offset-2",
              item.done
                ? "border-emerald-600 bg-gradient-to-b from-emerald-500 to-emerald-700 text-white shadow-[0_2px_6px_rgba(4,120,87,0.35),inset_0_1px_0_rgba(255,255,255,0.35)]"
                : "border-border-strong bg-white shadow-[inset_0_1px_2px_rgba(20,21,23,0.06)] group-hover:border-obsidian/45",
            )}
          >
            <AnimatePresence initial={false}>
              {item.done ? (
                <motion.span
                  key="check-icon"
                  initial={{ scale: 0.35, opacity: 0, rotate: -14 }}
                  animate={{ scale: 1, opacity: 1, rotate: 0 }}
                  exit={{ scale: 0.35, opacity: 0 }}
                  transition={EDITORIAL_SPRING}
                  className="inline-flex items-center justify-center"
                >
                  <Check className="h-3 w-3" strokeWidth={3} />
                </motion.span>
              ) : null}
            </AnimatePresence>
          </motion.span>
        </label>

        <div className="min-w-0 flex-1 space-y-1.5">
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
              className="w-full rounded-lg border border-obsidian/40 bg-surface px-2.5 py-1 text-xs text-ink-primary shadow-2xs focus:outline-none focus:ring-2 focus:ring-obsidian/15"
            />
          ) : (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <button
                type="button"
                onClick={() => startChecklistEdit(item)}
                title="Click to edit deliverable"
                className={cn(
                  "cursor-pointer text-left text-xs font-medium leading-snug transition-colors hover:underline",
                  item.done
                    ? "text-ink-muted line-through decoration-ink-muted/70"
                    : "text-ink-primary",
                )}
              >
                {item.task}
              </button>

              {/* Provenance Pill: Added by you vs Confirmed (+ quote) vs To be confirmed */}
              {isHumanAdded ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
                  <PenLine className="h-2.5 w-2.5" aria-hidden="true" />
                  Added by you
                </span>
              ) : isConfirmedItem ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-confirmed-border bg-confirmed-bg/90 px-2 py-0.5 font-mono text-[10px] font-medium text-confirmed-text">
                  <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                  Confirmed
                </span>
              ) : (
                <span className="print-tbc-stamp inline-flex items-center gap-1 rounded-full border border-dashed border-missing-border bg-missing-bg/85 px-2 py-0.5 font-mono text-[10px] font-medium text-missing-accent">
                  <HelpCircle className="h-2.5 w-2.5" aria-hidden="true" />
                  To be confirmed
                </span>
              )}
            </div>
          )}

          {!isEditingTask &&
            !isHumanAdded &&
            isConfirmedItem &&
            item.sourceQuote &&
            item.sourceQuote.trim().length > 0 && (
              <p
                title={item.sourceQuote}
                className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border-subtle/85 bg-canvas/85 px-2 py-0.5 font-mono text-[10.5px] leading-4 text-ink-secondary"
              >
                <Quote
                  className="h-2.5 w-2.5 shrink-0 text-confirmed-text/80"
                  aria-hidden="true"
                />
                <span className="truncate">
                  &ldquo;{item.sourceQuote}&rdquo;
                </span>
              </p>
            )}
        </div>

        <button
          type="button"
          onClick={() => onDeleteChecklistItem(item.id)}
          aria-label={`Delete ${item.task}`}
          className="no-print cursor-pointer rounded-lg p-1.5 text-ink-muted opacity-70 transition-all hover:bg-conflict-bg hover:text-conflict-text group-hover:opacity-100"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </motion.li>
    );
  };

  return (
    <div className="space-y-5">
      <ToastBanner message={toastMessage} />

      <QrShareModal
        open={isQrModalOpen}
        onClose={() => setIsQrModalOpen(false)}
        url={signOffUrl}
        title="Verified Brief Sign-Off Link"
        subtitle="Share or scan so your client can review confirmed scope, exclusions, and copy a timestamped approval receipt."
        badgeText="Zero-DB Scope Sign-Off · #b= Hash"
      />

      {/* Print-only Swiss Contract Dossier Masthead */}
      <div className="hidden items-end justify-between border-b-2 border-[#141517] pb-3 print:flex">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#52525B]">
            BriefReady · Zero-Assumption Scope Dossier
          </p>
          <p className="mt-0.5 font-serif text-xl text-[#141517]">
            {draftBrief.projectType.trim() &&
            draftBrief.projectType.trim() !== TO_BE_CONFIRMED
              ? draftBrief.projectType.trim()
              : "Verified Project Brief"}
          </p>
        </div>
        <div className="text-right font-mono text-[10.5px] text-[#3E4147]">
          <p className="font-semibold text-[#141517]">
            Scope ID: {scopeFingerprint}
          </p>
          <p>{readinessSummary.badgeLabel}</p>
        </div>
      </div>

      {/* 1. Readiness Banner & Human Review Ribbon */}
      <Reveal y={8}>
        <SpotlightCard
          as="section"
          accent={readinessSummary.accent}
          className="print-card overflow-hidden"
        >
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5",
              readinessSummary.tone === "conflict" && "bg-conflict-bg/45",
              readinessSummary.tone === "unclear" && "bg-unclear-bg/45",
              readinessSummary.tone === "confirmed" && "bg-confirmed-bg/45",
            )}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className={cn(
                  "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border bg-white/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-sm",
                  readinessSummary.tone === "conflict" &&
                    "border-conflict-border text-conflict-text",
                  readinessSummary.tone === "unclear" &&
                    "border-unclear-border text-unclear-text",
                  readinessSummary.tone === "confirmed" &&
                    "border-confirmed-border text-confirmed-text",
                )}
              >
                <ReadinessIcon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={readinessSummary.lampClass} aria-hidden="true" />
                  <span
                    className={cn(
                      "font-mono text-[10px] font-semibold uppercase tracking-[0.12em]",
                      readinessSummary.tone === "conflict" &&
                        "text-conflict-text",
                      readinessSummary.tone === "unclear" &&
                        "text-unclear-text",
                      readinessSummary.tone === "confirmed" &&
                        "text-confirmed-text",
                    )}
                  >
                    {readinessSummary.badgeLabel}
                  </span>
                </div>
                <p className="mt-0.5 text-xs font-semibold leading-snug text-ink-primary sm:text-[13px]">
                  {readinessSummary.text}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-obsidian/10 bg-white/85 px-2.5 py-1 font-mono text-[11px] font-medium text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]">
                <span className="text-ink-muted">Debt</span>
                <NumberTicker
                  value={decisionDebt.totalDebtPoints}
                  className={cn(
                    "font-semibold",
                    decisionDebt.totalDebtPoints === 0
                      ? "text-confirmed-text"
                      : decisionDebt.estimationBlockers > 0
                        ? "text-conflict-text"
                        : "text-unclear-text",
                  )}
                  suffix=" pts"
                />
              </span>
            </div>
          </div>

          {/* Archival Human Review Ribbon */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle/80 bg-white/75 px-4 py-2 text-[11px] text-ink-secondary backdrop-blur-md sm:px-5">
            <span className="no-print inline-flex items-center gap-1.5 font-medium">
              <Sparkles
                className="h-3 w-3 shrink-0 text-ink-muted"
                aria-hidden="true"
              />
              Draft — Review and edit before sharing with your client.
            </span>
            <span className="font-mono text-[10px] text-ink-muted">
              {scalarFieldStats.confirmedCount}/{BRIEF_FIELDS.length} fields
              populated · {scalarFieldStats.tbcCount} TBC · Scope{" "}
              {scopeFingerprint}
            </span>
          </div>
        </SpotlightCard>
      </Reveal>

      {/* 2. Decision Debt 3-Tier Bento Strip (Strictly 3 Tiers, NEVER a vanity % bar) */}
      <StaggerList
        className="grid gap-3 sm:grid-cols-3"
        stagger={0.06}
        delayChildren={0.03}
      >
        {debtTiers.map((tier) => (
          <StaggerItem key={tier.id} className="h-full">
            <SpotlightCard
              as="article"
              accent={tier.accent}
              className="print-card flex h-full flex-col justify-between p-4"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold",
                      tier.eyebrowTone,
                    )}
                  >
                    <span>{tier.tierLabel}</span>
                    <span className="opacity-70">{tier.weightLabel}</span>
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                    {tier.count === 0 ? "Clear" : "Open"}
                  </span>
                </div>

                <div className="mt-3 flex items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-ink-primary">
                      {tier.title}
                    </h3>
                    <p className="mt-0.5 text-[11px] text-ink-muted">
                      {tier.subtitle}
                    </p>
                  </div>
                  <NumberTicker
                    value={tier.count}
                    className={cn(
                      "font-serif text-4xl leading-none tracking-tight",
                      tier.numberColor,
                    )}
                  />
                </div>
              </div>

              <div className="mt-3.5 border-t border-border-subtle/75 pt-2.5">
                {tier.items.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {tier.items.slice(0, 3).map((item) => (
                      <span
                        key={item.id}
                        title={item.title}
                        className={cn(
                          "inline-flex max-w-full items-center truncate rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium",
                          tier.pillTone,
                        )}
                      >
                        <span className="truncate">{item.title}</span>
                      </span>
                    ))}
                    {tier.items.length > 3 && (
                      <span className="inline-flex items-center rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
                        +{tier.items.length - 3} more
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-medium text-confirmed-text">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    {tier.clearText}
                  </span>
                )}
              </div>
            </SpotlightCard>
          </StaggerItem>
        ))}
      </StaggerList>

      {/* 3. Dual-Mode Spec Switch & Tactile Liquid Glass Export Dock */}
      <Reveal y={8} delay={0.06} className="no-print">
        <SpotlightCard
          as="section"
          accent="neutral"
          className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:px-4"
        >
          <SlidingGlassTabs
            items={exportModeTabs}
            value={specMode}
            onChange={setSpecMode}
            layoutId="brief-export-mode"
            ariaLabel="Brief export format"
            variant="pill"
          />

          <div className="flex flex-wrap items-center gap-2">
            <LiquidGlassButton
              variant="emerald"
              size="sm"
              iconLeft={<QrCode className="h-3.5 w-3.5" />}
              onClick={handleOpenSignOffModal}
            >
              Client Sign-Off Link &amp; QR
            </LiquidGlassButton>
            <LiquidGlassButton
              variant="glass"
              size="sm"
              iconLeft={<Printer className="h-3.5 w-3.5" />}
              onClick={handlePrintBrief}
            >
              Print / Save PDF
            </LiquidGlassButton>
            <LiquidGlassButton
              variant="obsidian"
              size="sm"
              iconLeft={<ClipboardCopy className="h-3.5 w-3.5" />}
              onClick={handleCopyMarkdown}
            >
              Copy Brief (Markdown)
            </LiquidGlassButton>
            <LiquidGlassButton
              variant="glass"
              size="sm"
              iconLeft={<Copy className="h-3.5 w-3.5" />}
              onClick={handleCopyPlainText}
            >
              Copy Plain Text
            </LiquidGlassButton>
            <LiquidGlassButton
              variant="glass"
              size="sm"
              iconLeft={<Download className="h-3.5 w-3.5" />}
              onClick={handleDownloadMarkdown}
            >
              Download .md
            </LiquidGlassButton>
          </div>
        </SpotlightCard>
      </Reveal>

      {/* Optional Developer EARS Spec Preview Panel */}
      <AnimatedDisclosure open={specMode === "developer_ears"}>
        <section className="print-ears-panel print-card relative isolate overflow-hidden rounded-2xl border border-slate-800 bg-gradient-to-b from-[#161920] to-[#0D0F13] p-5 text-slate-100 shadow-[0_14px_38px_-16px_rgba(13,15,19,0.75),inset_0_1px_0_rgba(255,255,255,0.12)]">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/45 to-transparent"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h3 className="font-mono text-xs font-semibold text-white">
                Developer EARS Acceptance Criteria (Confirmed Only)
              </h3>
            </div>
            <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 font-mono text-[10px] text-emerald-300">
              Cursor · Kiro · Spec Kit Ready
            </span>
          </div>

          {confirmedEarsItems.length === 0 ? (
            <p className="mt-3 font-mono text-xs text-slate-400">
              No confirmed EARS criteria yet. Unconfirmed features are strictly
              excluded.
            </p>
          ) : (
            <ul className="mt-3.5 space-y-2.5">
              {confirmedEarsItems.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5 backdrop-blur-sm"
                >
                  <p className="text-xs font-semibold text-white">
                    {item.title}
                  </p>
                  <p className="mt-1.5 font-mono text-xs leading-relaxed text-emerald-300">
                    {item.earsCriterion}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </AnimatedDisclosure>

      {/* 4. Archival Editable Draft Brief Sheet (Executive Swiss Contract Dossier) */}
      <Reveal y={10} delay={0.08}>
        <SpotlightCard
          as="section"
          elevated
          accent="neutral"
          className="print-card"
        >
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border-subtle bg-gradient-to-b from-canvas/90 to-canvas/55 px-5 py-4 sm:px-6">
            <div>
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                Archival Scope Dossier · Human-Editable Contract Sheet
              </p>
              <h3 className="mt-1 font-serif text-2xl leading-tight text-ink-primary sm:text-[26px]">
                Project Scope Brief
              </h3>
            </div>
            <span className="no-print inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-white/85 px-2.5 py-1 font-mono text-[10.5px] text-ink-muted shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
              <PenLine className="h-3 w-3" aria-hidden="true" />
              Click any row to edit
            </span>
          </div>

          <div className="divide-y divide-border-subtle/80">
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
              const pendingConflictValue = pendingFieldConflicts[field.key];

              return (
                <div
                  key={field.key}
                  className="print-row grid gap-2 px-5 py-3.5 transition-colors hover:bg-canvas/35 sm:grid-cols-12 sm:items-start sm:gap-4 sm:px-6"
                >
                  {/* Left Swiss Label & Provenance Column */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 sm:col-span-4 sm:flex-col sm:items-start">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] font-medium text-ink-muted/80">
                        {field.code}
                      </span>
                      <span className="text-xs font-semibold text-ink-secondary">
                        {field.label}
                      </span>
                    </div>

                    {isManuallyConfirmed && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-confirmed-border bg-confirmed-bg/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-confirmed-text shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
                        <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                        Manually Confirmed
                      </span>
                    )}
                    {isHumanEdited && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-subtle px-2 py-0.5 font-mono text-[10px] font-medium text-ink-secondary">
                        <PenLine className="h-2.5 w-2.5" aria-hidden="true" />
                        Manually edited
                      </span>
                    )}
                  </div>

                  {/* Right Value / Inline Editor / Conflict Pill Column */}
                  <div className="min-w-0 sm:col-span-8">
                    {isEditing ? (
                      <div className="space-y-1.5">
                        {field.multiline ? (
                          <textarea
                            autoFocus
                            rows={2}
                            value={fieldDraft}
                            placeholder={`Enter ${field.label.toLowerCase()}...`}
                            onChange={(event) =>
                              setFieldDraft(event.target.value)
                            }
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
                            className="w-full rounded-xl border border-obsidian/45 bg-surface px-3.5 py-2 text-xs leading-relaxed text-ink-primary shadow-xs focus:outline-none focus:ring-2 focus:ring-obsidian/15"
                          />
                        ) : (
                          <input
                            autoFocus
                            type="text"
                            value={fieldDraft}
                            placeholder={`Enter ${field.label.toLowerCase()}...`}
                            onChange={(event) =>
                              setFieldDraft(event.target.value)
                            }
                            onBlur={() => commitFieldEdit(field.key)}
                            onKeyDown={(event) => {
                              if (
                                event.key === "Enter" ||
                                event.key === "Escape"
                              ) {
                                event.preventDefault();
                                commitFieldEdit(field.key);
                              }
                            }}
                            className="w-full rounded-xl border border-obsidian/45 bg-surface px-3.5 py-2 text-xs text-ink-primary shadow-xs focus:outline-none focus:ring-2 focus:ring-obsidian/15"
                          />
                        )}
                        <p className="font-mono text-[10px] text-ink-muted">
                          {field.multiline
                            ? "Click outside or press ⌘↵ to save · Leave empty to restore [ To be confirmed ]"
                            : "Press Enter or click outside to save · Leave empty to restore [ To be confirmed ]"}
                        </p>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => startFieldEdit(field.key)}
                        className={cn(
                          "group flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all duration-200",
                          isTbc
                            ? "border-dashed border-missing-border bg-missing-bg/35 hover:border-missing-accent/80 hover:bg-missing-bg/55"
                            : "border-transparent bg-canvas/55 hover:border-border-strong hover:bg-white hover:shadow-[0_2px_8px_-4px_rgba(20,21,23,0.12)]",
                        )}
                      >
                        {isTbc ? (
                          <span className="print-tbc-stamp inline-flex items-center gap-1.5 rounded-md border border-dashed border-missing-border/90 bg-white/80 px-2 py-0.5 font-mono text-[11.5px] font-semibold tracking-tight text-missing-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                            <HelpCircle
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            [ To be confirmed ]
                          </span>
                        ) : (
                          <span className="text-[13px] leading-relaxed text-ink-primary">
                            {value}
                          </span>
                        )}
                        <span className="no-print inline-flex shrink-0 items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 font-mono text-[10px] text-ink-muted opacity-0 transition-all group-hover:border-border-subtle group-hover:bg-surface group-hover:opacity-100">
                          <PenLine className="h-3 w-3" aria-hidden="true" />
                          Edit
                        </span>
                      </button>
                    )}

                    {/* Non-destructive "New client evidence available" conflict pill */}
                    <AnimatePresence initial={false}>
                      {pendingConflictValue && onResolveFieldConflict ? (
                        <motion.div
                          key={`conflict-${field.key}`}
                          role="status"
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.22, ease: EDITORIAL_EASE }}
                          className="no-print mt-2.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-unclear-border bg-gradient-to-r from-unclear-bg/95 to-amber-50/70 px-3.5 py-2.5 text-[11.5px] text-unclear-text shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="font-semibold">
                              New client evidence available:
                            </span>{" "}
                            <strong className="font-mono text-ink-primary">
                              &ldquo;{pendingConflictValue}&rdquo;
                            </strong>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <LiquidGlassButton
                              variant="obsidian"
                              size="xs"
                              onClick={() =>
                                onResolveFieldConflict(
                                  field.key,
                                  "apply_client",
                                )
                              }
                            >
                              Apply
                            </LiquidGlassButton>
                            <LiquidGlassButton
                              variant="glass"
                              size="xs"
                              onClick={() =>
                                onResolveFieldConflict(field.key, "keep_mine")
                              }
                            >
                              Keep mine
                            </LiquidGlassButton>
                          </div>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </div>
                </div>
              );
            })}
          </div>
        </SpotlightCard>
      </Reveal>

      {/* 5. Editable Deliverables Checklist */}
      <Reveal y={10} delay={0.1}>
        <SpotlightCard
          as="section"
          accent="neutral"
          className="print-card space-y-4 p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle/80 pb-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-border-subtle bg-canvas text-ink-secondary">
                <ListChecks className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <h3 className="font-serif text-xl leading-none text-ink-primary">
                  Deliverables Checklist
                </h3>
                <p className="no-print mt-0.5 text-[11px] text-ink-muted">
                  Click any deliverable to edit · Confirmed items stay locked to
                  evidence
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas/85 px-2.5 py-1 font-mono text-[11px] font-medium text-ink-secondary">
              <NumberTicker value={completedTaskCount} />
              <span className="text-ink-muted">/</span>
              <NumberTicker value={checklist.length} />
              <span className="text-ink-muted">done</span>
            </span>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-confirmed-text">
                Included Deliverables ({confirmedTasks.length})
              </p>
            </div>
            {confirmedTasks.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border-subtle bg-canvas/50 px-3.5 py-3 text-xs text-ink-muted">
                No confirmed deliverables yet. Add one below or clarify scope
                with the client.
              </p>
            ) : (
              <ul className="space-y-2">
                <AnimatePresence initial={false}>
                  {confirmedTasks.map(renderChecklistRow)}
                </AnimatePresence>
              </ul>
            )}
          </div>

          {openTasks.length > 0 && (
            <div className="space-y-2.5 border-t border-border-subtle/80 pt-4">
              <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-missing-accent">
                Still To Confirm ({openTasks.length})
              </p>
              <ul className="space-y-2">
                <AnimatePresence initial={false}>
                  {openTasks.map(renderChecklistRow)}
                </AnimatePresence>
              </ul>
            </div>
          )}

          <form
            onSubmit={handleAddDeliverable}
            className="no-print flex flex-wrap items-center gap-2 border-t border-border-subtle/80 pt-4 sm:flex-nowrap"
          >
            <input
              type="text"
              value={newDeliverable}
              onChange={(event) => setNewDeliverable(event.target.value)}
              placeholder="Add a deliverable or milestone..."
              className="min-w-0 flex-1 rounded-xl border border-border-subtle bg-canvas/85 px-3.5 py-2 text-xs text-ink-primary placeholder:text-ink-muted focus:border-obsidian/40 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-obsidian/10"
            />
            <LiquidGlassButton
              type="submit"
              variant="glass"
              size="sm"
              disabled={!newDeliverable.trim()}
              iconLeft={<Plus className="h-3.5 w-3.5" />}
            >
              Add deliverable
            </LiquidGlassButton>
          </form>
        </SpotlightCard>
      </Reveal>

      {/* 6. Out-of-Scope Exclusions Shield & Confirmed Constraints */}
      <Reveal y={10} delay={0.12}>
        <div className="grid gap-4 md:grid-cols-2">
          {/* Dedicated Indigo Scope-Protection Shield */}
          <SpotlightCard
            as="section"
            accent="indigo"
            className="print-card print-excluded-card flex flex-col justify-between bg-excluded-bg/35 p-5"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-excluded-border bg-white/85 text-excluded-text shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                    <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-excluded-text">
                      Out of Scope
                    </h3>
                    <p className="font-mono text-[10px] text-indigo-700/75">
                      Scope-creep boundary shield
                    </p>
                  </div>
                </div>
                <span className="rounded-full border border-excluded-border bg-white/85 px-2 py-0.5 font-mono text-[10px] font-semibold text-excluded-text">
                  <NumberTicker
                    value={draftBrief.outOfScopeExclusions.length}
                  />
                </span>
              </div>

              {draftBrief.outOfScopeExclusions.length > 0 ? (
                <ul className="mt-3.5 space-y-2">
                  <AnimatePresence initial={false}>
                    {draftBrief.outOfScopeExclusions.map((exclusion, idx) => {
                      const duplicateOccurrence =
                        draftBrief.outOfScopeExclusions
                          .slice(0, idx)
                          .filter((entry) => entry === exclusion).length;
                      return (
                      <motion.li
                        key={`exclusion-${exclusion}-${duplicateOccurrence}`}
                        layout="position"
                        initial={{ opacity: 0, y: 6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{
                          opacity: 0,
                          x: -8,
                          transition: { duration: 0.16 },
                        }}
                        transition={{ duration: 0.22, ease: EDITORIAL_EASE }}
                        className="group flex items-center justify-between gap-2 rounded-xl border border-excluded-border/90 bg-white/90 px-3 py-2 text-xs text-excluded-text shadow-[0_1px_2px_rgba(67,56,202,0.05),inset_0_1px_0_rgba(255,255,255,0.95)]"
                      >
                        <span className="print-excluded-item line-through decoration-indigo-400/90 decoration-[1.5px]">
                          {exclusion}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveExclusionAt(idx)}
                          aria-label={`Remove exclusion ${exclusion}`}
                          className="no-print cursor-pointer rounded-md p-1 text-indigo-400 transition-colors hover:bg-conflict-bg hover:text-conflict-text"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </motion.li>
                      );
                    })}
                  </AnimatePresence>
                </ul>
              ) : (
                <p className="mt-3.5 rounded-xl border border-dashed border-excluded-border/80 bg-white/60 px-3 py-2.5 text-xs text-indigo-900/65">
                  No exclusions locked yet. Add explicit boundaries to prevent
                  unpaid scope creep.
                </p>
              )}
            </div>

            <form
              onSubmit={handleAddExclusion}
              className="no-print mt-4 flex flex-wrap gap-2 sm:flex-nowrap"
            >
              <input
                type="text"
                value={newExclusion}
                onChange={(event) => setNewExclusion(event.target.value)}
                placeholder='e.g. "No online payments in Phase 1"'
                className="min-w-0 flex-1 rounded-xl border border-excluded-border bg-white/90 px-3 py-1.5 text-xs text-ink-primary placeholder:text-indigo-900/45 focus:border-excluded-text focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              />
              <LiquidGlassButton
                type="submit"
                variant="glass"
                size="sm"
                disabled={!newExclusion.trim()}
                iconLeft={<Plus className="h-3.5 w-3.5 text-excluded-text" />}
                className="border-excluded-border text-excluded-text"
              >
                Add exclusion
              </LiquidGlassButton>
            </form>
          </SpotlightCard>

          {/* Confirmed Technical & Project Constraints */}
          <SpotlightCard
            as="section"
            accent="emerald"
            className="print-card flex flex-col justify-between p-5"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-confirmed-border bg-confirmed-bg/80 text-confirmed-text">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-ink-primary">
                      Confirmed Constraints
                    </h3>
                    <p className="font-mono text-[10px] text-ink-muted">
                      Agreed guardrails &amp; platform rules
                    </p>
                  </div>
                </div>
                <span className="rounded-full border border-confirmed-border bg-confirmed-bg/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-confirmed-text">
                  <NumberTicker
                    value={draftBrief.confirmedConstraints.length}
                  />
                </span>
              </div>

              {draftBrief.confirmedConstraints.length > 0 ? (
                <ul className="mt-3.5 space-y-2">
                  <AnimatePresence initial={false}>
                    {draftBrief.confirmedConstraints.map((constraint, idx) => (
                      <motion.li
                        key={`constraint-${idx}`}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{
                          opacity: 0,
                          x: -8,
                          transition: { duration: 0.16 },
                        }}
                        transition={{ duration: 0.22, ease: EDITORIAL_EASE }}
                        className="flex items-center gap-2 rounded-xl border border-confirmed-border/75 bg-confirmed-bg/35 px-3 py-1.5 transition-colors focus-within:border-confirmed-text/50 focus-within:bg-white"
                      >
                        <input
                          type="text"
                          value={constraint}
                          aria-label={`Constraint ${idx + 1}`}
                          onChange={(event) =>
                            handleUpdateConstraintAt(idx, event.target.value)
                          }
                          className="min-w-0 flex-1 bg-transparent text-xs text-ink-primary focus:outline-none print:hidden"
                        />
                        <span className="hidden text-xs text-ink-primary print:inline">
                          {constraint}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveConstraintAt(idx)}
                          aria-label={`Remove constraint ${constraint}`}
                          className="no-print cursor-pointer rounded-md p-1 text-ink-muted transition-colors hover:bg-conflict-bg hover:text-conflict-text"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              ) : (
                <p className="mt-3.5 rounded-xl border border-dashed border-border-subtle bg-canvas/55 px-3 py-2.5 text-xs text-ink-muted">
                  No technical or business constraints captured yet.
                </p>
              )}
            </div>

            <form
              onSubmit={handleAddConstraint}
              className="no-print mt-4 flex flex-wrap gap-2 sm:flex-nowrap"
            >
              <input
                type="text"
                value={newConstraint}
                onChange={(event) => setNewConstraint(event.target.value)}
                placeholder='e.g. "Deploy to client Vercel account"'
                className="min-w-0 flex-1 rounded-xl border border-border-subtle bg-canvas/85 px-3 py-1.5 text-xs text-ink-primary placeholder:text-ink-muted focus:border-obsidian/40 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-obsidian/10"
              />
              <LiquidGlassButton
                type="submit"
                variant="glass"
                size="sm"
                disabled={!newConstraint.trim()}
                iconLeft={<Plus className="h-3.5 w-3.5" />}
              >
                Add constraint
              </LiquidGlassButton>
            </form>
          </SpotlightCard>
        </div>
      </Reveal>
    </div>
  );
}
