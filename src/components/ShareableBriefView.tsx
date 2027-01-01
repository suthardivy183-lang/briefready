"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  FileWarning,
  Fingerprint,
  HelpCircle,
  ListChecks,
  Lock,
  Printer,
  Quote,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { copyToClipboard } from "@/lib/copyToClipboard";
import { useToast } from "@/hooks/useToast";
import {
  buildSignOffReceiptText,
  computeScopeFingerprint,
  decodeBriefSignOffPayload,
} from "@/lib/briefSignOffLink";
import {
  TO_BE_CONFIRMED,
  type ItemCategory,
  type ReadinessStatus,
} from "@/types/brief";
import { BrandMark } from "@/components/BrandMark";
import { CATEGORY_LABELS, StatusBadge } from "@/components/StatusBadge";
import { ToastBanner } from "@/components/ToastBanner";
import {
  AnimatedDisclosure,
  LiquidGlassButton,
  NumberTicker,
  Reveal,
  SpotlightCard,
  StaggerItem,
  StaggerList,
  type SpotlightCardAccent,
} from "@/components/ui";

const BRIEF_FIELDS = [
  { key: "projectType", label: "Project Type", code: "01" },
  { key: "projectGoal", label: "Project Goal", code: "02" },
  { key: "targetDeadline", label: "Target Deadline", code: "03" },
  { key: "pageOrScopeSize", label: "Deliverable Scope / Size", code: "04" },
  { key: "contentOwner", label: "Content & Assets", code: "05" },
  { key: "budgetConstraint", label: "Budget", code: "06" },
  { key: "definitionOfDone", label: "Definition of Done", code: "07" },
] as const;

function subscribeHash(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function getHashSnapshot(): string {
  return typeof window === "undefined" ? "" : window.location.hash;
}

function getServerHashSnapshot(): string {
  return "";
}

function formatReadableTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return `${parsed.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

function formatCategoryLabel(category: string): string {
  if (category in CATEGORY_LABELS) {
    return CATEGORY_LABELS[category as ItemCategory];
  }
  return category.charAt(0).toUpperCase() + category.slice(1);
}

interface ReadinessVisual {
  accent: SpotlightCardAccent;
  statusType: "conflict" | "unclear" | "confirmed";
  badgeLabel: string;
  headline: string;
  detail: string;
  bgTint: string;
  iconBoxClass: string;
  lampClass: string;
  icon: typeof ShieldAlert;
}

function getReadinessVisual(
  status: ReadinessStatus,
  estimationBlockers: number,
  implementationBlockers: number,
  tbcScalarCount: number,
): ReadinessVisual {
  if (status === "BLOCKED_FOR_ESTIMATION") {
    return {
      accent: "crimson",
      statusType: "conflict",
      badgeLabel: "Blocked for Fixed Quote",
      headline:
        "Open “To be confirmed” fields are NOT yet finalized for fixed pricing.",
      detail: `${estimationBlockers} estimation ${estimationBlockers === 1 ? "blocker remains" : "blockers remain"}${tbcScalarCount > 0 ? ` and ${tbcScalarCount} brief ${tbcScalarCount === 1 ? "field is" : "fields are"} still marked To be confirmed` : ""}. Review the confirmed scope below and settle open items before locking final pricing.`,
      bgTint: "bg-conflict-bg/45",
      iconBoxClass: "border-conflict-border text-conflict-text",
      lampClass:
        "status-lamp status-lamp-pulse bg-red-600 text-red-500/65 shadow-[0_0_8px_rgba(220,38,38,0.65)]",
      icon: ShieldAlert,
    };
  }

  if (status === "READY_FOR_INDICATIVE_ESTIMATE") {
    return {
      accent: "amber",
      statusType: "unclear",
      badgeLabel: "Indicative Estimate Ready",
      headline:
        "Ready for a ballpark estimate — a few pre-kickoff details remain open.",
      detail: `${implementationBlockers} implementation ${implementationBlockers === 1 ? "detail needs" : "details need"} alignment before sprint kickoff. Any fields stamped To be confirmed are not yet finalized.`,
      bgTint: "bg-unclear-bg/45",
      iconBoxClass: "border-unclear-border text-unclear-text",
      lampClass:
        "status-lamp status-lamp-pulse bg-amber-500 text-amber-500/60 shadow-[0_0_8px_rgba(245,158,11,0.55)]",
      icon: AlertTriangle,
    };
  }

  return {
    accent: "emerald",
    statusType: "confirmed",
    badgeLabel: "Ready for Scope Sign-Off",
    headline: "All core estimation and kickoff details are verified.",
    detail:
      "Every confirmed requirement and exclusion below is grounded in verbatim client evidence with zero invented assumptions.",
    bgTint: "bg-confirmed-bg/45",
    iconBoxClass: "border-confirmed-border text-confirmed-text",
    lampClass:
      "status-lamp bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]",
    icon: CheckCircle2,
  };
}

export function ShareableBriefView() {
  const hash = useSyncExternalStore(
    subscribeHash,
    getHashSnapshot,
    getServerHashSnapshot,
  );
  const payload = useMemo(() => decodeBriefSignOffPayload(hash), [hash]);

  const [clientName, setClientName] = useState("");
  const [approvedAtIso, setApprovedAtIso] = useState<string | null>(null);
  const [justCopied, setJustCopied] = useState(false);
  const [isAppendixOpen, setIsAppendixOpen] = useState(true);
  const { toastMessage, showToast } = useToast();

  const fingerprint = useMemo(
    () => (payload ? computeScopeFingerprint(payload) : null),
    [payload],
  );

  const scalarStats = useMemo(() => {
    if (!payload) {
      return { confirmedCount: 0, tbcCount: 0 };
    }
    let tbcCount = 0;
    for (const field of BRIEF_FIELDS) {
      const value = payload.draftBrief[field.key].trim();
      if (value.length === 0 || value === TO_BE_CONFIRMED) {
        tbcCount += 1;
      }
    }
    return {
      confirmedCount: BRIEF_FIELDS.length - tbcCount,
      tbcCount,
    };
  }, [payload]);

  const confirmedChecklist = useMemo(
    () =>
      payload
        ? payload.checklist.filter((entry) => entry.status === "confirmed")
        : [],
    [payload],
  );

  const openChecklist = useMemo(
    () =>
      payload ? payload.checklist.filter((entry) => entry.status !== "confirmed") : [],
    [payload],
  );

  const receiptPreview = useMemo(() => {
    if (!payload || !approvedAtIso) return null;
    return buildSignOffReceiptText(payload, clientName, approvedAtIso);
  }, [payload, clientName, approvedAtIso]);

  const handleApproveAndCopy = async () => {
    if (!payload) return;
    const timestampIso = new Date().toISOString();
    setApprovedAtIso(timestampIso);
    const receiptText = buildSignOffReceiptText(
      payload,
      clientName,
      timestampIso,
    );

    const copied = await copyToClipboard(receiptText);
    if (copied) {
      setJustCopied(true);
      window.setTimeout(() => setJustCopied(false), 2200);
      showToast("Sign-off receipt copied! Paste it into WhatsApp or Email.");
    } else {
      showToast("Receipt generated below — copy manually if clipboard is blocked.");
    }
  };

  const handleCopyExistingReceipt = async () => {
    if (!receiptPreview) return;
    const copied = await copyToClipboard(receiptPreview);
    if (copied) {
      setJustCopied(true);
      window.setTimeout(() => setJustCopied(false), 2200);
      showToast("Sign-off receipt copied to clipboard!");
    } else {
      showToast("Clipboard unavailable in this browser context.");
    }
  };

  if (!payload || !fingerprint) {
    return (
      <div className="intake-backdrop relative flex min-h-screen flex-col overflow-x-clip">
        <div
          aria-hidden="true"
          className="editorial-grain pointer-events-none fixed inset-0 z-0"
        />

        <header className="liquid-glass-topbar no-print">
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-5 py-3">
            <Link href="/" className="transition-opacity hover:opacity-85">
              <BrandMark />
            </Link>
            <span className="inline-flex items-center gap-2 rounded-full border border-obsidian/10 bg-white/74 px-3 py-1 font-mono text-[11px] font-medium text-ink-secondary shadow-[inset_0_1px_0_rgba(255,255,255,0.92)] backdrop-blur-md">
              <Lock
                className="h-3 w-3 text-confirmed-text"
                aria-hidden="true"
              />
              Zero-DB Brief Sign-Off
            </span>
          </div>
        </header>

        <main className="relative z-10 mx-auto flex w-full max-w-lg flex-1 items-center justify-center px-5 py-12">
          <Reveal className="w-full">
            <SpotlightCard
              as="section"
              elevated
              borderBeam
              accent="rose"
              className="w-full space-y-5 rounded-3xl p-7 text-center"
            >
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-missing-border/90 bg-gradient-to-b from-white to-missing-bg text-missing-accent shadow-[0_4px_14px_-4px_rgba(190,18,60,0.2),inset_0_1px_0_rgba(255,255,255,0.95)]">
                <FileWarning className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h1 className="font-serif text-[1.85rem] leading-tight text-ink-primary">
                  Invalid or incomplete brief link
                </h1>
                <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                  BriefReady stores verified sign-off briefs directly inside the
                  URL hash fragment so nothing is ever saved to a database. This
                  link appears missing, truncated, or corrupted. Ask your
                  freelancer for a fresh link, or return to BriefReady.
                </p>
              </div>
              <Link
                href="/"
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/16 bg-gradient-to-b from-[#262A31] via-[#15171B] to-[#0D0F12] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(0,0,0,0.25),0_10px_24px_-10px_rgba(20,21,23,0.6),inset_0_1px_0.5px_rgba(255,255,255,0.3)] transition-transform duration-150 hover:-translate-y-0.5"
              >
                Return to BriefReady
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </SpotlightCard>
          </Reveal>
        </main>
      </div>
    );
  }

  const readiness = getReadinessVisual(
    payload.readinessStatus,
    payload.decisionDebt.estimationBlockers,
    payload.decisionDebt.implementationBlockers,
    scalarStats.tbcCount,
  );
  const ReadinessIcon = readiness.icon;
  const formattedGeneratedAt = formatReadableTimestamp(payload.generatedAt);
  const briefTitle =
    payload.draftBrief.projectType.trim() !== "" &&
    payload.draftBrief.projectType.trim() !== TO_BE_CONFIRMED
      ? payload.draftBrief.projectType.trim()
      : "Verified Project Brief";
  const openTbcTotal = scalarStats.tbcCount + openChecklist.length;

  return (
    <div className="workspace-backdrop relative flex min-h-screen flex-col overflow-x-clip">
      <div
        aria-hidden="true"
        className="editorial-grain pointer-events-none fixed inset-0 z-0"
      />
      <ToastBanner message={toastMessage} />

      {/* Top Archival Optical Glass Bar (Hidden on Print) */}
      <header className="liquid-glass-topbar no-print">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/" className="transition-opacity hover:opacity-85">
            <BrandMark />
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <span
              title="Deterministic Scope Fingerprint — shared between freelancer and client"
              className="inline-flex items-center gap-1.5 rounded-full border border-obsidian/12 bg-white/85 px-3 py-1 font-mono text-[11px] font-semibold tracking-tight text-ink-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]"
            >
              <Fingerprint
                className="h-3.5 w-3.5 text-confirmed-text"
                aria-hidden="true"
              />
              {fingerprint}
            </span>

            <LiquidGlassButton
              variant="glass"
              size="sm"
              onClick={() => window.print()}
              iconLeft={<Printer className="h-3.5 w-3.5" />}
            >
              Print / Save PDF
            </LiquidGlassButton>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-4xl flex-1 space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        {/* Print-only Swiss Contract Masthead */}
        <div className="hidden items-end justify-between border-b-2 border-[#141517] pb-3 print:flex">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#52525B]">
              BriefReady · Zero-Assumption Scope Dossier
            </p>
            <p className="mt-0.5 font-serif text-xl text-[#141517]">
              Verified Project Brief
            </p>
          </div>
          <div className="text-right font-mono text-[10.5px] text-[#3E4147]">
            <p className="font-semibold text-[#141517]">
              Scope ID: {fingerprint}
            </p>
            <p>Generated: {formattedGeneratedAt}</p>
          </div>
        </div>

        {/* Document Masthead */}
        <Reveal y={8}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                Verified Project Brief · Read-Only Client Sign-Off Dossier
              </p>
              <h1 className="mt-1 font-serif text-3xl leading-tight text-ink-primary sm:text-[2.25rem]">
                {briefTitle}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-white/85 px-2.5 py-1 font-mono text-[11px] font-semibold text-ink-primary">
                <Fingerprint
                  className="h-3 w-3 text-confirmed-text"
                  aria-hidden="true"
                />
                {fingerprint}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-white/80 px-2.5 py-1 font-mono text-[10.5px] text-ink-muted">
                {formattedGeneratedAt}
              </span>
            </div>
          </div>
        </Reveal>

        {/* Honest Readiness Status Banner */}
        <Reveal y={8} delay={0.04}>
          <SpotlightCard
            as="section"
            accent={readiness.accent}
            className="print-card overflow-hidden"
          >
            <div
              className={cn(
                "flex flex-wrap items-start justify-between gap-4 px-5 py-4 sm:px-6",
                readiness.bgTint,
              )}
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span
                  className={cn(
                    "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border bg-white/88 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]",
                    readiness.iconBoxClass,
                  )}
                >
                  <ReadinessIcon className="h-4.5 w-4.5" aria-hidden="true" />
                </span>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      status={readiness.statusType}
                      labelOverride={readiness.badgeLabel}
                    />
                  </div>
                  <p className="text-sm font-semibold leading-snug text-ink-primary">
                    {readiness.headline}
                  </p>
                  <p className="text-xs leading-relaxed text-ink-secondary">
                    {readiness.detail}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:flex-col sm:items-end">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-obsidian/10 bg-white/90 px-2.5 py-1 font-mono text-[11px] font-medium text-ink-secondary">
                  <span className="text-ink-muted">Decision Debt</span>
                  <NumberTicker
                    value={payload.decisionDebt.totalDebtPoints}
                    suffix=" pts"
                    className={cn(
                      "font-semibold",
                      payload.decisionDebt.totalDebtPoints === 0
                        ? "text-confirmed-text"
                        : payload.decisionDebt.estimationBlockers > 0
                          ? "text-conflict-text"
                          : "text-unclear-text",
                    )}
                  />
                </span>
                <span className="font-mono text-[10px] text-ink-muted">
                  T1: {payload.decisionDebt.estimationBlockers} · T2:{" "}
                  {payload.decisionDebt.implementationBlockers} · T3:{" "}
                  {payload.decisionDebt.designDeferrables}
                </span>
              </div>
            </div>
          </SpotlightCard>
        </Reveal>

        {/* Executive Overview Card (All 7 Brief Fields) */}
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
                  Section 01 · Executive Overview
                </p>
                <h2 className="mt-1 font-serif text-2xl leading-tight text-ink-primary">
                  Project Scope Summary
                </h2>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-white/85 px-2.5 py-1 font-mono text-[10.5px] text-ink-secondary">
                {scalarStats.confirmedCount}/{BRIEF_FIELDS.length} fields
                confirmed
                {scalarStats.tbcCount > 0
                  ? ` · ${scalarStats.tbcCount} TBC`
                  : ""}
              </span>
            </div>

            <div className="divide-y divide-border-subtle/80">
              {BRIEF_FIELDS.map((field) => {
                const raw = payload.draftBrief[field.key].trim();
                const isTbc = raw.length === 0 || raw === TO_BE_CONFIRMED;

                return (
                  <div
                    key={field.key}
                    className="print-row grid gap-2 px-5 py-3.5 sm:grid-cols-12 sm:items-start sm:gap-4 sm:px-6"
                  >
                    <div className="flex items-center gap-2 pt-0.5 sm:col-span-4">
                      <span className="font-mono text-[10px] font-medium text-ink-muted/85">
                        {field.code}
                      </span>
                      <span className="text-xs font-semibold text-ink-secondary">
                        {field.label}
                      </span>
                    </div>

                    <div className="min-w-0 sm:col-span-8">
                      {isTbc ? (
                        <span className="print-tbc-stamp inline-flex items-center gap-1.5 rounded-md border border-dashed border-missing-border bg-missing-bg/70 px-2.5 py-1 font-mono text-[11.5px] font-semibold tracking-tight text-missing-accent">
                          <HelpCircle
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          [ To be confirmed ]
                        </span>
                      ) : (
                        <p className="text-[13px] leading-relaxed text-ink-primary">
                          {raw}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {payload.draftBrief.confirmedConstraints.length > 0 && (
              <div className="border-t border-border-subtle bg-confirmed-bg/25 px-5 py-4 sm:px-6">
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    className="h-4 w-4 text-confirmed-text"
                    aria-hidden="true"
                  />
                  <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-confirmed-text">
                    Confirmed Technical &amp; Project Constraints (
                    {payload.draftBrief.confirmedConstraints.length})
                  </h3>
                </div>
                <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
                  {payload.draftBrief.confirmedConstraints.map(
                    (constraint, index) => (
                      <li
                        key={`constraint-${index}`}
                        className="flex items-start gap-2 rounded-xl border border-confirmed-border/80 bg-white/90 px-3 py-2 text-xs text-ink-primary"
                      >
                        <CheckCircle2
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-confirmed-text"
                          aria-hidden="true"
                        />
                        <span>{constraint}</span>
                      </li>
                    ),
                  )}
                </ul>
              </div>
            )}
          </SpotlightCard>
        </Reveal>

        {/* Indigo Out-of-Scope Shield Card */}
        <Reveal y={10} delay={0.11}>
          <SpotlightCard
            as="section"
            accent="indigo"
            className="print-card print-excluded-card bg-excluded-bg/35 p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-excluded-border bg-white/90 text-excluded-text shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]">
                  <Ban className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-indigo-700/80">
                    Section 02 · Scope Boundary Shield
                  </p>
                  <h2 className="font-serif text-xl leading-tight text-excluded-text">
                    Not Included (Out of Scope)
                  </h2>
                </div>
              </div>

              <span className="inline-flex items-center gap-1 rounded-full border border-excluded-border bg-white/90 px-2.5 py-1 font-mono text-[11px] font-semibold text-excluded-text">
                <NumberTicker
                  value={payload.draftBrief.outOfScopeExclusions.length}
                />
                <span>
                  {payload.draftBrief.outOfScopeExclusions.length === 1
                    ? "exclusion"
                    : "exclusions"}
                </span>
              </span>
            </div>

            {payload.draftBrief.outOfScopeExclusions.length > 0 ? (
              <StaggerList
                as="ul"
                stagger={0.04}
                className="mt-4 grid gap-2 sm:grid-cols-2"
              >
                {payload.draftBrief.outOfScopeExclusions.map(
                  (exclusion, index) => (
                    <StaggerItem
                      key={`excl-${index}`}
                      as="li"
                      className="flex items-center gap-2.5 rounded-xl border border-excluded-border/90 bg-white/92 px-3.5 py-2.5 text-xs font-medium text-excluded-text"
                    >
                      <Ban
                        className="h-3.5 w-3.5 shrink-0 text-indigo-500"
                        aria-hidden="true"
                      />
                      <span className="print-excluded-item line-through decoration-indigo-500/85 decoration-[1.5px]">
                        {exclusion}
                      </span>
                    </StaggerItem>
                  ),
                )}
              </StaggerList>
            ) : (
              <p className="mt-3.5 rounded-xl border border-dashed border-excluded-border/80 bg-white/70 px-3.5 py-3 text-xs text-indigo-900/70">
                No explicit out-of-scope exclusions were listed in this brief
                snapshot.
              </p>
            )}
          </SpotlightCard>
        </Reveal>

        {/* Deliverables Checklist with Verified Source Quotes */}
        <Reveal y={10} delay={0.14}>
          <SpotlightCard
            as="section"
            accent="neutral"
            className="print-card space-y-4 p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle/80 pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-border-subtle bg-canvas text-ink-secondary">
                  <ListChecks className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                    Section 03 · Verified Deliverables
                  </p>
                  <h2 className="font-serif text-xl leading-tight text-ink-primary">
                    Deliverables Checklist
                  </h2>
                </div>
              </div>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-canvas/85 px-2.5 py-1 font-mono text-[11px] font-medium text-ink-secondary">
                <span className="font-semibold text-confirmed-text">
                  {confirmedChecklist.length}
                </span>
                <span>confirmed</span>
                {openChecklist.length > 0 ? (
                  <>
                    <span className="text-ink-muted">·</span>
                    <span className="font-semibold text-missing-accent">
                      {openChecklist.length}
                    </span>
                    <span>TBC</span>
                  </>
                ) : null}
              </span>
            </div>

            {confirmedChecklist.length > 0 ? (
              <div className="space-y-2.5">
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-confirmed-text">
                  Included Deliverables ({confirmedChecklist.length})
                </p>
                <ul className="space-y-2">
                  {confirmedChecklist.map((entry, idx) => (
                    <li
                      key={`confirmed-task-${idx}`}
                      className="print-row rounded-xl border border-border-subtle bg-white/85 px-3.5 py-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <CheckCircle2
                            className="mt-0.5 h-4 w-4 shrink-0 text-confirmed-text"
                            aria-hidden="true"
                          />
                          <span className="text-xs font-semibold leading-snug text-ink-primary">
                            {entry.task}
                          </span>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-confirmed-border bg-confirmed-bg/90 px-2 py-0.5 font-mono text-[10px] font-medium text-confirmed-text">
                          Confirmed
                        </span>
                      </div>

                      {entry.sourceQuote &&
                        entry.sourceQuote.trim().length > 0 && (
                          <p className="mt-2 ml-6.5 inline-flex max-w-full items-start gap-1.5 rounded-md border border-border-subtle/85 bg-canvas/85 px-2.5 py-1 font-mono text-[11px] leading-relaxed text-ink-secondary">
                            <Quote
                              className="mt-0.5 h-3 w-3 shrink-0 text-confirmed-text/80"
                              aria-hidden="true"
                            />
                            <span>&ldquo;{entry.sourceQuote}&rdquo;</span>
                          </p>
                        )}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-border-subtle bg-canvas/55 px-3.5 py-3 text-xs text-ink-muted">
                No confirmed deliverables locked yet.
              </p>
            )}

            {openChecklist.length > 0 && (
              <div className="space-y-2.5 border-t border-border-subtle/80 pt-4">
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-missing-accent">
                  Still To Be Confirmed ({openChecklist.length})
                </p>
                <ul className="space-y-2">
                  {openChecklist.map((entry, idx) => (
                    <li
                      key={`tbc-task-${idx}`}
                      className="print-row rounded-xl border border-dashed border-missing-border/80 bg-missing-bg/25 px-3.5 py-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <HelpCircle
                            className="mt-0.5 h-4 w-4 shrink-0 text-missing-accent"
                            aria-hidden="true"
                          />
                          <span className="text-xs font-medium leading-snug text-ink-primary">
                            {entry.task}
                          </span>
                        </div>
                        <span className="print-tbc-stamp inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-missing-border bg-missing-bg/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-missing-accent">
                          To be confirmed
                        </span>
                      </div>

                      {entry.sourceQuote &&
                        entry.sourceQuote.trim().length > 0 && (
                          <p className="mt-2 ml-6.5 inline-flex max-w-full items-start gap-1.5 rounded-md border border-border-subtle/85 bg-white/85 px-2.5 py-1 font-mono text-[11px] leading-relaxed text-ink-secondary">
                            <Quote
                              className="mt-0.5 h-3 w-3 shrink-0 text-ink-muted"
                              aria-hidden="true"
                            />
                            <span>&ldquo;{entry.sourceQuote}&rdquo;</span>
                          </p>
                        )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </SpotlightCard>
        </Reveal>

        {/* Verbatim Evidence Appendix */}
        <Reveal y={10} delay={0.17}>
          <SpotlightCard
            as="section"
            accent="neutral"
            className="print-card overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setIsAppendixOpen((prev) => !prev)}
              aria-expanded={isAppendixOpen}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-canvas/45 sm:px-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-confirmed-border bg-confirmed-bg/85 text-confirmed-text">
                  <Quote className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                    Section 04 · Audit Trail
                  </p>
                  <h2 className="font-serif text-xl leading-tight text-ink-primary">
                    Verbatim Evidence Appendix
                  </h2>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-confirmed-border bg-confirmed-bg/90 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-confirmed-text">
                  <NumberTicker value={payload.confirmedQuotes.length} />
                  <span>
                    {payload.confirmedQuotes.length === 1 ? "quote" : "quotes"}
                  </span>
                </span>
                <ChevronDown
                  className={cn(
                    "no-print h-4 w-4 text-ink-muted transition-transform duration-200",
                    isAppendixOpen && "rotate-180",
                  )}
                  aria-hidden="true"
                />
              </div>
            </button>

            <AnimatedDisclosure open={isAppendixOpen}>
              <div className="border-t border-border-subtle/80 px-5 py-4 sm:px-6">
                {payload.confirmedQuotes.length > 0 ? (
                  <ul className="space-y-3">
                    {payload.confirmedQuotes.map((quote, idx) => (
                      <li
                        key={`quote-${idx}`}
                        className="print-row space-y-2 rounded-xl border border-border-subtle bg-white/80 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-ink-primary">
                            {quote.title}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex items-center rounded-md border border-border-subtle bg-canvas px-2 py-0.5 font-mono text-[10.5px] font-medium text-ink-secondary">
                              {formatCategoryLabel(quote.category)}
                            </span>
                            <StatusBadge
                              status="confirmed"
                              labelOverride="Verbatim"
                            />
                          </div>
                        </div>
                        <blockquote className="evidence-quote">
                          &ldquo;{quote.sourceQuote}&rdquo;
                        </blockquote>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-xl border border-dashed border-border-subtle bg-canvas/55 px-3.5 py-3 text-xs text-ink-muted">
                    No verbatim source quotes were attached to this brief
                    snapshot.
                  </p>
                )}
              </div>
            </AnimatedDisclosure>
          </SpotlightCard>
        </Reveal>

        {/* Client Scope Approval Card (Interactive, Hidden on Print) */}
        <Reveal y={10} delay={0.2} className="no-print">
          <SpotlightCard
            as="section"
            elevated
            borderBeam
            accent="emerald"
            className="space-y-5 p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-confirmed-border/60 pb-4">
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-confirmed-border bg-confirmed-bg text-confirmed-text shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]">
                  <ShieldCheck className="h-4.5 w-4.5" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-confirmed-text">
                    Client Sign-Off · Zero-Login Receipt
                  </p>
                  <h2 className="mt-0.5 font-serif text-2xl leading-tight text-ink-primary">
                    Approve Scope &amp; Copy Confirmation Receipt
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                    Confirm the verified deliverables and out-of-scope
                    boundaries above, then paste the timestamped receipt directly
                    into WhatsApp, Slack, or Email.
                  </p>
                </div>
              </div>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-confirmed-border bg-confirmed-bg/90 px-3 py-1 font-mono text-[11px] font-semibold text-confirmed-text">
                <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
                {fingerprint}
              </span>
            </div>

            {openTbcTotal > 0 && (
              <div className="flex items-start gap-2.5 rounded-xl border border-dashed border-missing-border bg-missing-bg/50 px-3.5 py-2.5 text-xs text-missing-accent">
                <HelpCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  <strong>Honest Sign-Off Notice:</strong> {openTbcTotal} open{" "}
                  {openTbcTotal === 1 ? "item is" : "items are"} still marked{" "}
                  <code className="font-mono font-semibold">
                    To be confirmed
                  </code>
                  . Your receipt will explicitly note{" "}
                  <code className="font-mono font-semibold">
                    Open TBC items noted: {openTbcTotal}
                  </code>{" "}
                  so nothing unresolved is misrepresented as finalized.
                </span>
              </div>
            )}

            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1 space-y-1.5">
                <label
                  htmlFor="signoff-client-name"
                  className="block font-mono text-[10.5px] font-semibold uppercase tracking-[0.11em] text-ink-secondary"
                >
                  Your Name / Role{" "}
                  <span className="font-normal normal-case tracking-normal text-ink-muted">
                    (optional)
                  </span>
                </label>
                <input
                  id="signoff-client-name"
                  type="text"
                  value={clientName}
                  onChange={(event) => setClientName(event.target.value)}
                  placeholder='e.g. "Priya Sharma, Marketing Lead"'
                  maxLength={100}
                  className="min-h-11 w-full rounded-2xl border border-border-strong/80 bg-white/95 px-4 py-2.5 text-sm text-ink-primary placeholder:text-ink-muted/80 focus:border-confirmed-text focus:outline-none focus:ring-2 focus:ring-emerald-600/15"
                />
              </div>

              <LiquidGlassButton
                variant="emerald"
                size="lg"
                onClick={handleApproveAndCopy}
                iconLeft={
                  justCopied ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <ClipboardCheck className="h-4 w-4" />
                  )
                }
                className="shrink-0"
              >
                {justCopied
                  ? "Receipt Copied!"
                  : "Approve Scope & Copy Sign-Off Receipt"}
              </LiquidGlassButton>
            </div>

            <AnimatedDisclosure open={receiptPreview !== null}>
              {receiptPreview ? (
                <div className="rounded-2xl border border-confirmed-border bg-confirmed-bg/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-confirmed-text">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Confirmation Receipt Ready to Paste
                    </span>
                    <LiquidGlassButton
                      variant="glass"
                      size="xs"
                      onClick={handleCopyExistingReceipt}
                      iconLeft={<Copy className="h-3 w-3" />}
                    >
                      Copy Receipt
                    </LiquidGlassButton>
                  </div>
                  <pre className="mt-2.5 overflow-x-auto whitespace-pre-wrap rounded-xl border border-confirmed-border/75 bg-white/95 p-3.5 font-mono text-xs leading-relaxed text-ink-primary">
                    {receiptPreview}
                  </pre>
                </div>
              ) : null}
            </AnimatedDisclosure>
          </SpotlightCard>
        </Reveal>
      </main>

      {/* Quiet Archival Footer (Hidden on Print) */}
      <footer className="no-print relative z-10 border-t border-border-subtle/80 bg-canvas/85 backdrop-blur-sm">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-ink-muted sm:px-6">
          <span className="inline-flex items-center gap-1.5">
            <Lock
              className="h-3.5 w-3.5 text-confirmed-text"
              aria-hidden="true"
            />
            Zero-database brief · Encoded strictly inside URL hash (#b=)
          </span>
          <Link
            href="/"
            className="font-medium text-ink-secondary transition-colors hover:text-ink-primary hover:underline"
          >
            Create a brief with BriefReady →
          </Link>
        </div>
      </footer>
    </div>
  );
}
