"use client";

import { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Mail,
  MessageCircle,
  PenLine,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";
import { useToast } from "@/hooks/useToast";
import {
  generateClientQuestionsMessage,
  type ClientMessageTone,
} from "@/lib/exportBrief";
import type {
  ClientQuestion,
  EvidenceItem,
  EvidenceTurn,
  QuestionTier,
} from "@/types/brief";
import { ClarificationLoop } from "@/components/ClarificationLoop";
import { compileMicroCardAnswers } from "@/components/ClientMicroCardModal";
import { ToastBanner } from "@/components/ToastBanner";
import {
  AnimatedDisclosure,
  EDITORIAL_EASE,
  EDITORIAL_SPRING,
  LiquidGlassButton,
  Reveal,
  SlidingGlassTabs,
  SpotlightCard,
  type SlidingGlassTabItem,
  type SpotlightCardAccent,
} from "@/components/ui";

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

const QUESTION_TIER_BADGE: Readonly<
  Record<
    QuestionTier,
    { label: string; className: string; accent: SpotlightCardAccent }
  >
> = {
  blocker: {
    label: "Ask Before Starting",
    className: "border-conflict-border bg-conflict-bg text-conflict-text",
    accent: "crimson",
  },
  important: {
    label: "Clarify Soon",
    className: "border-unclear-border bg-unclear-bg text-unclear-text",
    accent: "amber",
  },
  design: {
    label: "Design Alignment",
    className: "border-border-strong bg-surface-subtle text-ink-secondary",
    accent: "neutral",
  },
};

const TONE_TAB_ITEMS: ReadonlyArray<SlidingGlassTabItem<ClientMessageTone>> = [
  {
    id: "whatsapp",
    label: "WhatsApp",
    icon: <MessageCircle className="h-3.5 w-3.5" />,
  },
  {
    id: "email",
    label: "Email",
    icon: <Mail className="h-3.5 w-3.5" />,
  },
];

interface QuestionsTabProps {
  turns: readonly EvidenceTurn[];
  questions: readonly ClientQuestion[];
  items: readonly EvidenceItem[];
  isSubmittingFollowUp: boolean;
  followUpError: string | null;
  focusClarificationSignal: number;
  onUpdateQuestionText: (questionId: string, nextText: string) => void;
  onSubmitFollowUp: (replyText: string) => void;
}

export function QuestionsTab({
  turns,
  questions,
  items,
  isSubmittingFollowUp,
  followUpError,
  focusClarificationSignal,
  onUpdateQuestionText,
  onSubmitFollowUp,
}: QuestionsTabProps) {
  const prioritizedQuestions = useMemo(
    () => questions.slice(0, 5),
    [questions],
  );

  const currentTurnCount = turns.length;
  const [excludedByTurn, setExcludedByTurn] = useState<{
    turnCount: number;
    ids: Set<string>;
  }>(() => ({ turnCount: currentTurnCount, ids: new Set() }));
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(
    null,
  );
  const [questionDraft, setQuestionDraft] = useState("");
  const [showQuestionCustomizer, setShowQuestionCustomizer] = useState(false);

  const [tone, setTone] = useState<ClientMessageTone>("whatsapp");
  const [customMessageState, setCustomMessageState] = useState<{
    turnCount: number;
    text: string;
  } | null>(null);
  const { toastMessage, showToast } = useToast();

  const [quickAnswersState, setQuickAnswersState] = useState<{
    turnCount: number;
    answers: Record<string, string>;
  }>(() => ({ turnCount: currentTurnCount, answers: {} }));
  const [replyDraft, setReplyDraft] = useState("");

  // Automatically reset per-turn exclusions, message overrides, and selected chips when a new Turn arrives
  const excludedQuestionIds = useMemo(
    () =>
      excludedByTurn.turnCount === currentTurnCount
        ? excludedByTurn.ids
        : new Set<string>(),
    [excludedByTurn, currentTurnCount],
  );

  const customMessageOverride =
    customMessageState && customMessageState.turnCount === currentTurnCount
      ? customMessageState.text
      : null;

  const selectedQuickAnswers = useMemo(
    () =>
      quickAnswersState.turnCount === currentTurnCount
        ? quickAnswersState.answers
        : {},
    [quickAnswersState, currentTurnCount],
  );

  const includedQuestions = useMemo(
    () => prioritizedQuestions.filter((q) => !excludedQuestionIds.has(q.id)),
    [prioritizedQuestions, excludedQuestionIds],
  );

  const generatedMessage = useMemo(
    () =>
      generateClientQuestionsMessage(
        includedQuestions,
        tone,
        currentTurnCount,
      ),
    [includedQuestions, tone, currentTurnCount],
  );

  const activeMessagePreview = customMessageOverride ?? generatedMessage;
  const hasOpenQuestions = includedQuestions.length > 0;

  const itemsById = useMemo(() => {
    const map = new Map<string, EvidenceItem>();
    for (const item of items) {
      map.set(item.id, item);
    }
    return map;
  }, [items]);

  const toggleIncludeQuestion = (questionId: string) => {
    setExcludedByTurn((prev) => {
      const base =
        prev.turnCount === currentTurnCount ? prev.ids : new Set<string>();
      const next = new Set(base);
      if (next.has(questionId)) {
        next.delete(questionId);
      } else {
        next.add(questionId);
      }
      return { turnCount: currentTurnCount, ids: next };
    });
    setCustomMessageState(null);
  };

  const startEditQuestion = (question: ClientQuestion) => {
    setEditingQuestionId(question.id);
    setQuestionDraft(question.question);
  };

  const commitEditQuestion = (question: ClientQuestion) => {
    const trimmed = questionDraft.trim();
    if (trimmed.length > 0 && trimmed !== question.question) {
      onUpdateQuestionText(question.id, trimmed);
      setCustomMessageState(null);
    }
    setEditingQuestionId(null);
  };

  const handleToneChange = (nextTone: ClientMessageTone) => {
    setTone(nextTone);
    setCustomMessageState(null);
  };

  const handleCopyClientMessage = async () => {
    try {
      await navigator.clipboard.writeText(activeMessagePreview);
      showToast("Copied to clipboard!");
    } catch {
      showToast("Clipboard unavailable in this browser context.");
    }
  };

  const handleToggleQuickAnswer = (
    question: ClientQuestion,
    option: string,
  ) => {
    const base =
      quickAnswersState.turnCount === currentTurnCount
        ? quickAnswersState.answers
        : {};
    const nextAnswers = { ...base };
    if (nextAnswers[question.id] === option) {
      delete nextAnswers[question.id];
    } else {
      nextAnswers[question.id] = option;
    }

    setQuickAnswersState({
      turnCount: currentTurnCount,
      answers: nextAnswers,
    });

    const structured = Object.fromEntries(
      Object.entries(nextAnswers).map(([qId, selectedOption]) => [
        qId,
        { selectedOption, customNote: "" },
      ]),
    );
    setReplyDraft(compileMicroCardAnswers(prioritizedQuestions, structured));
  };

  const handleSubmitReply = (replyText: string) => {
    onSubmitFollowUp(replyText);
    setReplyDraft("");
    setQuickAnswersState({ turnCount: currentTurnCount + 1, answers: {} });
    setCustomMessageState(null);
  };

  const formatResolvedLabels = (question: ClientQuestion): string[] => {
    return question.resolvesItemIds
      .map((id) => {
        const item = itemsById.get(id);
        if (!item) return null;
        return item.title;
      })
      .filter((label): label is string => label !== null);
  };

  return (
    <div className="space-y-5">
      <ToastBanner message={toastMessage} />

      {/* Step A: Ready-to-Send Follow-Up Composer */}
      <Reveal y={8}>
        <SpotlightCard
          as="section"
          elevated
          borderBeam={hasOpenQuestions}
          accent={hasOpenQuestions ? "amber" : "emerald"}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-gradient-to-b from-canvas/90 to-canvas/55 px-5 py-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                  Ready-to-Send Composer · Turn {currentTurnCount}
                </p>
                <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
                  <h3 className="font-serif text-2xl leading-none text-ink-primary">
                    {currentTurnCount >= 2
                      ? "Next Follow-Up Message"
                      : "Follow-Up Message"}
                  </h3>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]",
                      !hasOpenQuestions
                        ? "border-confirmed-border bg-confirmed-bg text-confirmed-text"
                        : currentTurnCount >= 2
                          ? "border-confirmed-border bg-confirmed-bg text-confirmed-text"
                          : "border-unclear-border bg-unclear-bg text-unclear-text",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        !hasOpenQuestions || currentTurnCount >= 2
                          ? "bg-emerald-500"
                          : "bg-amber-500",
                      )}
                    />
                    {!hasOpenQuestions
                      ? "All confirmed"
                      : currentTurnCount >= 2
                        ? `Updated · ${includedQuestions.length} left`
                        : `${includedQuestions.length} ${includedQuestions.length === 1 ? "question" : "questions"}`}
                  </span>
                </div>
              </div>
            </div>

            <SlidingGlassTabs
              items={TONE_TAB_ITEMS}
              value={tone}
              onChange={handleToneChange}
              layoutId="question-tone-tabs"
              ariaLabel="Client message tone"
              variant="compact"
            />
          </div>

          <div className="space-y-4 p-5">
            {/* Warm Archival Paper Inset Preview */}
            <div className="overflow-hidden rounded-xl border border-border-subtle bg-canvas/90 shadow-[inset_0_1px_3px_rgba(20,21,23,0.045)] transition-colors focus-within:border-obsidian/35 focus-within:bg-surface focus-within:ring-2 focus-within:ring-obsidian/10">
              <div className="flex items-center justify-between border-b border-border-subtle/75 bg-white/55 px-3.5 py-1.5 font-mono text-[10px] text-ink-muted">
                <span>
                  {tone === "whatsapp"
                    ? "WhatsApp / Quick Chat Draft"
                    : "Client Email Draft"}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {customMessageOverride !== null ? (
                    <span className="rounded-full border border-border-strong bg-surface px-1.5 py-px text-ink-secondary">
                      Custom edited
                    </span>
                  ) : (
                    <span>Live editable preview</span>
                  )}
                </span>
              </div>
              <textarea
                key={`followup-${currentTurnCount}-${tone}`}
                rows={Math.min(
                  13,
                  Math.max(5, activeMessagePreview.split("\n").length + 1),
                )}
                aria-label="Editable outgoing client message"
                value={activeMessagePreview}
                onChange={(event) =>
                  setCustomMessageState({
                    turnCount: currentTurnCount,
                    text: event.target.value,
                  })
                }
                className="w-full resize-y bg-transparent px-4 py-3 text-xs leading-relaxed text-ink-primary focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                {customMessageOverride !== null ? (
                  <LiquidGlassButton
                    variant="ghost"
                    size="xs"
                    iconLeft={<RotateCcw className="h-3 w-3" />}
                    onClick={() => setCustomMessageState(null)}
                  >
                    Reset draft
                  </LiquidGlassButton>
                ) : (
                  <span className="font-mono text-[10.5px] text-ink-muted">
                    Reply shorthand like{" "}
                    <code className="rounded border border-border-subtle bg-canvas px-1 py-0.5 text-ink-secondary">
                      1A, 2B
                    </code>{" "}
                    auto-parses below
                  </span>
                )}
              </div>

              <LiquidGlassButton
                variant="obsidian"
                size="md"
                iconLeft={<Copy className="h-3.5 w-3.5" />}
                onClick={handleCopyClientMessage}
              >
                Copy Message
              </LiquidGlassButton>
            </div>
          </div>
        </SpotlightCard>
      </Reveal>

      {/* Step B: Paste Client Reply or Preview Mobile Quick-Reply Card */}
      <Reveal y={10} delay={0.05}>
        <ClarificationLoop
          turns={turns}
          questions={prioritizedQuestions}
          replyDraft={replyDraft}
          isSubmitting={isSubmittingFollowUp}
          error={followUpError}
          focusSignal={focusClarificationSignal}
          onReplyDraftChange={setReplyDraft}
          onSubmitFollowUp={handleSubmitReply}
        />
      </Reveal>

      {/* Step C: Question Tuner Accordion (Collapsed by default to avoid double text) */}
      {prioritizedQuestions.length > 0 && (
        <Reveal y={10} delay={0.08}>
          <SpotlightCard as="section" accent="neutral">
            <button
              type="button"
              aria-expanded={showQuestionCustomizer}
              aria-controls="question-tuner-panel"
              onClick={() => setShowQuestionCustomizer((prev) => !prev)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-canvas/45"
            >
              <span className="inline-flex items-center gap-2.5 text-xs font-semibold text-ink-primary">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg border border-border-subtle bg-canvas text-ink-secondary">
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span>
                  Edit or deselect questions ({includedQuestions.length}/
                  {prioritizedQuestions.length})
                </span>
              </span>

              <span className="inline-flex items-center gap-2">
                <span className="hidden font-mono text-[10px] text-ink-muted sm:inline">
                  {showQuestionCustomizer ? "Collapse" : "Tune options"}
                </span>
                <motion.span
                  animate={{ rotate: showQuestionCustomizer ? 180 : 0 }}
                  transition={{ duration: 0.24, ease: EDITORIAL_EASE }}
                  className="inline-flex text-ink-muted"
                  aria-hidden="true"
                >
                  <ChevronDown className="h-4 w-4" />
                </motion.span>
              </span>
            </button>

            <AnimatedDisclosure
              id="question-tuner-panel"
              open={showQuestionCustomizer}
            >
              <div className="space-y-3 border-t border-border-subtle/80 bg-canvas/35 p-4 sm:p-5">
                {prioritizedQuestions.map((question, qIdx) => {
                  const isIncluded = !excludedQuestionIds.has(question.id);
                  const isEditing = editingQuestionId === question.id;
                  const tierMeta = QUESTION_TIER_BADGE[question.tier];
                  const resolvedLabels = formatResolvedLabels(question);
                  const chosenQuickAnswer = selectedQuickAnswers[question.id];

                  return (
                    <SpotlightCard
                      key={question.id}
                      as="article"
                      accent={isIncluded ? tierMeta.accent : "neutral"}
                      className={cn(
                        "p-4 transition-opacity duration-200",
                        isIncluded ? "opacity-100" : "opacity-55",
                      )}
                    >
                      <div className="flex items-start gap-3">
                        {/* Tactile Inclusion Checkbox */}
                        <label className="relative mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 cursor-pointer items-center justify-center">
                          <input
                            type="checkbox"
                            checked={isIncluded}
                            onChange={() => toggleIncludeQuestion(question.id)}
                            aria-label={`Include question: ${question.question}`}
                            className="peer sr-only"
                          />
                          <motion.span
                            whileTap={{ scale: 0.88 }}
                            transition={EDITORIAL_SPRING}
                            aria-hidden="true"
                            className={cn(
                              "flex h-[18px] w-[18px] items-center justify-center rounded-md border transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-obsidian peer-focus-visible:ring-offset-2",
                              isIncluded
                                ? "border-obsidian bg-obsidian text-white shadow-[0_2px_6px_rgba(20,21,23,0.28)]"
                                : "border-border-strong bg-white",
                            )}
                          >
                            <AnimatePresence initial={false}>
                              {isIncluded ? (
                                <motion.span
                                  key="q-check"
                                  initial={{ scale: 0.4, opacity: 0 }}
                                  animate={{ scale: 1, opacity: 1 }}
                                  exit={{ scale: 0.4, opacity: 0 }}
                                  transition={EDITORIAL_SPRING}
                                >
                                  <Check className="h-3 w-3" strokeWidth={3} />
                                </motion.span>
                              ) : null}
                            </AnimatePresence>
                          </motion.span>
                        </label>

                        <div className="min-w-0 flex-1 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[10px] font-semibold text-ink-muted">
                                Q{qIdx + 1}
                              </span>
                              <span
                                className={cn(
                                  "inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]",
                                  tierMeta.className,
                                )}
                              >
                                {tierMeta.label}
                              </span>
                            </div>
                            {resolvedLabels.length > 0 && (
                              <span className="rounded-md border border-border-subtle bg-canvas/85 px-2 py-0.5 font-mono text-[10.5px] text-ink-muted">
                                Clears: {resolvedLabels.join(", ")}
                              </span>
                            )}
                          </div>

                          {isEditing ? (
                            <input
                              autoFocus
                              type="text"
                              value={questionDraft}
                              onChange={(event) =>
                                setQuestionDraft(event.target.value)
                              }
                              onBlur={() => commitEditQuestion(question)}
                              onKeyDown={(event) => {
                                if (
                                  event.key === "Enter" ||
                                  event.key === "Escape"
                                ) {
                                  event.preventDefault();
                                  commitEditQuestion(question);
                                }
                              }}
                              className="w-full rounded-xl border border-obsidian/45 bg-surface px-3 py-1.5 text-xs font-medium text-ink-primary shadow-2xs focus:outline-none focus:ring-2 focus:ring-obsidian/15"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => startEditQuestion(question)}
                              className="group flex w-full cursor-pointer items-start justify-between gap-2 text-left"
                            >
                              <h4 className="text-xs font-semibold leading-snug text-ink-primary group-hover:underline sm:text-[13px]">
                                {question.question}
                              </h4>
                              <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-transparent px-1.5 py-0.5 font-mono text-[10px] text-ink-muted opacity-0 transition-all group-hover:border-border-subtle group-hover:bg-surface group-hover:opacity-100">
                                <PenLine className="h-3 w-3" aria-hidden="true" />
                                Edit
                              </span>
                            </button>
                          )}

                          {/* Liquid Glass Option Preview Chips */}
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {question.quickOptions
                              .slice(0, 4)
                              .map((option, optIdx) => {
                                const letter =
                                  OPTION_LETTERS[optIdx] ?? `${optIdx + 1}`;
                                const isSelected = chosenQuickAnswer === option;

                                return (
                                  <LiquidGlassButton
                                    key={option}
                                    variant={isSelected ? "obsidian" : "glass"}
                                    size="xs"
                                    active={isSelected}
                                    aria-pressed={isSelected}
                                    onClick={() =>
                                      handleToggleQuickAnswer(question, option)
                                    }
                                    title="Click to test this choice in the reply box above"
                                    className="font-normal"
                                  >
                                    <span
                                      className={cn(
                                        "font-mono text-[10px] font-semibold",
                                        isSelected
                                          ? "text-emerald-300"
                                          : "text-ink-muted",
                                      )}
                                    >
                                      [{letter}]
                                    </span>
                                    <span>{option}</span>
                                  </LiquidGlassButton>
                                );
                              })}
                          </div>
                        </div>
                      </div>
                    </SpotlightCard>
                  );
                })}
              </div>
            </AnimatedDisclosure>
          </SpotlightCard>
        </Reveal>
      )}
    </div>
  );
}
