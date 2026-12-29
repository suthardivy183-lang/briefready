"use client";

import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Mail,
  MessageCircle,
  PenLine,
  RotateCcw,
} from "lucide-react";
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

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

const QUESTION_TIER_BADGE: Readonly<
  Record<QuestionTier, { label: string; className: string }>
> = {
  blocker: {
    label: "Ask before quoting",
    className: "border-conflict-border bg-conflict-bg text-conflict-text",
  },
  important: {
    label: "Clarify before kickoff",
    className: "border-unclear-border bg-unclear-bg text-unclear-text",
  },
  design: {
    label: "Design preference",
    className: "border-border-strong bg-surface-subtle text-ink-secondary",
  },
};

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
    () =>
      prioritizedQuestions.filter((q) => !excludedQuestionIds.has(q.id)),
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

      {/* Step A: Ready-to-Send Follow-Up Message */}
      <section className="editorial-sheet overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-canvas/75 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="font-serif text-xl leading-none text-ink-primary">
              {currentTurnCount >= 2
                ? "Next Follow-Up Message"
                : "Follow-Up Message"}
            </h3>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                includedQuestions.length === 0
                  ? "border-confirmed-border bg-confirmed-bg text-confirmed-text"
                  : currentTurnCount >= 2
                    ? "border-confirmed-border bg-confirmed-bg text-confirmed-text"
                    : "border-border-subtle bg-surface text-ink-secondary"
              }`}
            >
              {includedQuestions.length === 0
                ? "All confirmed"
                : currentTurnCount >= 2
                  ? `Updated · ${includedQuestions.length} left`
                  : `${includedQuestions.length} questions`}
            </span>
          </div>

          <div
            role="group"
            aria-label="Client message tone"
            className="inline-flex rounded-xl border border-border-subtle bg-surface p-0.5"
          >
            <button
              type="button"
              aria-pressed={tone === "whatsapp"}
              onClick={() => handleToneChange("whatsapp")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 ${
                tone === "whatsapp"
                  ? "bg-obsidian text-white shadow-2xs"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
              WhatsApp
            </button>
            <button
              type="button"
              aria-pressed={tone === "email"}
              onClick={() => handleToneChange("email")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-obsidian focus-visible:ring-offset-2 ${
                tone === "email"
                  ? "bg-obsidian text-white shadow-2xs"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              Email
            </button>
          </div>
        </div>

        <div className="space-y-3.5 p-5">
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
          className="w-full resize-y rounded-xl border border-border-subtle bg-canvas px-4 py-3 text-xs leading-relaxed text-ink-primary focus:border-slate-400 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-slate-900/10"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {customMessageOverride !== null && (
              <button
                type="button"
                onClick={() => setCustomMessageState(null)}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink-primary"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleCopyClientMessage}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-obsidian px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-obsidian-hover"
          >
            <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
            Copy Message
          </button>
        </div>
        </div>
      </section>

      {/* Step B: Paste Client Reply or Preview Mobile Quick-Reply Card */}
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

      {/* Step C: Edit / Deselect Individual Questions (Collapsed by default to avoid double text) */}
      {prioritizedQuestions.length > 0 && (
        <section className="editorial-card px-5 py-3.5">
          <button
            type="button"
            aria-expanded={showQuestionCustomizer}
            onClick={() => setShowQuestionCustomizer((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
          >
            <span className="text-xs font-semibold text-ink-secondary">
              Edit or deselect questions ({includedQuestions.length}/
              {prioritizedQuestions.length})
            </span>
            {showQuestionCustomizer ? (
              <ChevronDown
                className="h-4 w-4 text-ink-muted"
                aria-hidden="true"
              />
            ) : (
              <ChevronRight
                className="h-4 w-4 text-ink-muted"
                aria-hidden="true"
              />
            )}
          </button>

          {showQuestionCustomizer && (
            <div className="mt-4 space-y-3 border-t border-border-subtle pt-4">
              {prioritizedQuestions.map((question) => {
                const isIncluded = !excludedQuestionIds.has(question.id);
                const isEditing = editingQuestionId === question.id;
                const tierMeta = QUESTION_TIER_BADGE[question.tier];
                const resolvedLabels = formatResolvedLabels(question);
                const chosenQuickAnswer = selectedQuickAnswers[question.id];

                return (
                  <article
                    key={question.id}
                    className={`rounded-xl border border-border-subtle bg-canvas/60 p-3.5 transition-opacity ${
                      isIncluded ? "opacity-100" : "opacity-50"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={isIncluded}
                        onChange={() => toggleIncludeQuestion(question.id)}
                        aria-label={`Include question: ${question.question}`}
                        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                      />

                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${tierMeta.className}`}
                          >
                            {tierMeta.label}
                          </span>
                          {resolvedLabels.length > 0 && (
                            <span className="text-[11px] text-ink-muted">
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
                            className="w-full rounded-lg border border-slate-400 bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-primary focus:outline-none"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => startEditQuestion(question)}
                            className="group flex w-full cursor-pointer items-start justify-between gap-2 text-left"
                          >
                            <h4 className="text-xs font-semibold text-ink-primary group-hover:underline sm:text-sm">
                              {question.question}
                            </h4>
                            <PenLine
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted opacity-0 transition-opacity group-hover:opacity-100"
                              aria-hidden="true"
                            />
                          </button>
                        )}

                        <div className="flex flex-wrap gap-1.5">
                          {question.quickOptions
                            .slice(0, 4)
                            .map((option, optIdx) => {
                              const letter =
                                OPTION_LETTERS[optIdx] ?? `${optIdx + 1}`;
                              const isSelected = chosenQuickAnswer === option;

                              return (
                                <button
                                  key={option}
                                  type="button"
                                  aria-pressed={isSelected}
                                  onClick={() =>
                                    handleToggleQuickAnswer(question, option)
                                  }
                                  title="Click to test this choice in the reply box above"
                                  className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                                    isSelected
                                      ? "border-obsidian bg-obsidian text-white"
                                      : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                                  }`}
                                >
                                  <span
                                    className={`font-mono text-[10px] font-semibold ${
                                      isSelected
                                        ? "text-emerald-300"
                                        : "text-ink-muted"
                                    }`}
                                  >
                                    [{letter}]
                                  </span>
                                  <span>{option}</span>
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
