"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  Lock,
  Mic,
  MicOff,
  ShieldCheck,
} from "lucide-react";
import { useToast } from "@/hooks/useToast";
import { decodeMicroCardPayload } from "@/lib/microCardLink";
import type { ClientQuestion, QuestionTier } from "@/types/brief";
import { BrandMark } from "@/components/BrandMark";
import { compileMicroCardAnswers } from "@/components/ClientMicroCardModal";
import { ToastBanner } from "@/components/ToastBanner";

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

interface MicroCardAnswer {
  selectedOption: string | null;
  customNote: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

const TIER_PILL: Readonly<
  Record<QuestionTier, { label: string; className: string }>
> = {
  blocker: {
    label: "Ask Before Quoting",
    className: "border-conflict-border bg-conflict-bg text-conflict-text",
  },
  important: {
    label: "Clarify Before Kickoff",
    className: "border-unclear-border bg-unclear-bg text-unclear-text",
  },
  design: {
    label: "Design Alignment",
    className: "border-border-strong bg-surface-subtle text-ink-secondary",
  },
};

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

export function ShareableReplyView() {
  const hash = useSyncExternalStore(
    subscribeHash,
    getHashSnapshot,
    getServerHashSnapshot,
  );
  const payload = useMemo(() => decodeMicroCardPayload(hash), [hash]);

  const [stepIndex, setStepIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, MicroCardAnswer>>({});
  const [isCompiledView, setIsCompiledView] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const { toastMessage, showToast } = useToast();

  const speechSupported =
    typeof window !== "undefined" && getSpeechRecognitionCtor() !== null;

  const stopDictation = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore stop errors if already stopped
    }
    recognitionRef.current = null;
    setIsListening(false);
  };

  const clientQuestions: ClientQuestion[] = useMemo(() => {
    if (!payload) return [];
    return payload.questions.map((q) => ({
      ...q,
      resolvesItemIds: [],
    }));
  }, [payload]);

  const compiledReply = useMemo(
    () => compileMicroCardAnswers(clientQuestions, answers),
    [clientQuestions, answers],
  );

  const handleCopyReply = async () => {
    if (!compiledReply) return;
    try {
      await navigator.clipboard.writeText(compiledReply);
      showToast("Reply copied! Paste it into WhatsApp or Email.");
    } catch {
      showToast("Clipboard unavailable in this browser.");
    }
  };

  if (!payload || clientQuestions.length === 0) {
    return (
      <div className="intake-backdrop flex min-h-screen flex-col">
        <header className="editorial-topbar">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-5 py-3.5">
            <BrandMark />
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
              <Lock
                className="h-3.5 w-3.5 text-confirmed-text"
                aria-hidden="true"
              />
              Zero-Login Reply Card
            </span>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-lg flex-1 items-center justify-center px-5 py-12">
          <section className="editorial-sheet w-full p-6 text-center space-y-4">
            <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-confirmed-border bg-confirmed-bg text-confirmed-text">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="font-serif text-2xl text-ink-primary">
                Quick-Reply Link Not Found
              </h1>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                This shareable client card encodes questions privately in the
                URL hash so nothing is stored on a server. Ask your freelancer
                to send a fresh BriefReady reply link, or open BriefReady to
                create one.
              </p>
            </div>
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-xl bg-obsidian px-4 py-2.5 text-xs font-semibold text-white hover:bg-obsidian-hover"
            >
              Open BriefReady
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </section>
        </main>
      </div>
    );
  }

  const safeIndex = Math.min(stepIndex, clientQuestions.length - 1);
  const currentQuestion = clientQuestions[safeIndex]!;
  const currentAnswer: MicroCardAnswer = answers[currentQuestion.id] ?? {
    selectedOption: null,
    customNote: "",
  };
  const answeredCount = clientQuestions.filter((q) => {
    const a = answers[q.id];
    return Boolean(a && (a.selectedOption || a.customNote.trim().length > 0));
  }).length;
  const isLastStep = safeIndex === clientQuestions.length - 1;
  const tierMeta = TIER_PILL[currentQuestion.tier];

  const handleSelectOption = (option: string) => {
    setAnswers((prev) => {
      const existing = prev[currentQuestion.id] ?? {
        selectedOption: null,
        customNote: "",
      };
      return {
        ...prev,
        [currentQuestion.id]: {
          ...existing,
          selectedOption: existing.selectedOption === option ? null : option,
        },
      };
    });
  };

  const handleCustomNoteChange = (value: string) => {
    setAnswers((prev) => {
      const existing = prev[currentQuestion.id] ?? {
        selectedOption: null,
        customNote: "",
      };
      return {
        ...prev,
        [currentQuestion.id]: {
          ...existing,
          customNote: value,
        },
      };
    });
  };

  const handleToggleDictation = () => {
    if (isListening) {
      stopDictation();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    try {
      const recognition = new Ctor();
      recognition.lang = "en-US";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        const transcript = event.results[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setAnswers((prev) => {
            const existing = prev[currentQuestion.id] ?? {
              selectedOption: null,
              customNote: "",
            };
            const combined = existing.customNote.trim()
              ? `${existing.customNote.trim()} ${transcript}`
              : transcript;
            return {
              ...prev,
              [currentQuestion.id]: {
                ...existing,
                customNote: combined,
              },
            };
          });
        }
      };

      recognition.onerror = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };
      recognition.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = recognition;
      setIsListening(true);
      recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(compiledReply)}`;

  return (
    <div className="intake-backdrop flex min-h-screen flex-col">
      <ToastBanner message={toastMessage} />

      <header className="editorial-topbar">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-5 py-3.5">
          <BrandMark />
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
            <Lock
              className="h-3.5 w-3.5 text-confirmed-text"
              aria-hidden="true"
            />
            Zero-Login · Private Link
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-4 py-8 sm:px-6">
        {payload.projectLabel && (
          <p className="mb-3 text-center font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">
            Quick decisions for: {payload.projectLabel}
          </p>
        )}

        {isCompiledView ? (
          <section className="editorial-sheet animate-editorial-in overflow-hidden">
            <div className="border-b border-confirmed-border/70 bg-confirmed-bg/60 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <CheckCircle2
                  className="h-5 w-5 shrink-0 text-confirmed-text"
                  aria-hidden="true"
                />
                <div>
                  <h1 className="font-serif text-2xl leading-tight text-ink-primary">
                    Your reply is ready
                  </h1>
                  <p className="text-xs text-ink-secondary">
                    Copy this summary and send it back on WhatsApp or Email.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-4 p-5">
              <textarea
                readOnly
                rows={6}
                aria-label="Compiled client answers"
                value={compiledReply}
                className="w-full rounded-xl border border-border-subtle bg-canvas px-4 py-3 font-mono text-xs leading-relaxed text-ink-primary focus:outline-none"
              />

              <div className="flex flex-col gap-2.5 sm:flex-row">
                <button
                  type="button"
                  onClick={handleCopyReply}
                  className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-obsidian px-4 py-2.5 text-xs font-semibold text-white hover:bg-obsidian-hover"
                >
                  <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy Reply
                </button>
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-confirmed-border bg-confirmed-bg px-4 py-2.5 text-xs font-semibold text-confirmed-text hover:bg-emerald-100"
                >
                  Send via WhatsApp
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>

              <button
                type="button"
                onClick={() => setIsCompiledView(false)}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink-primary"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Edit my answers
              </button>
            </div>
          </section>
        ) : (
          <section className="editorial-sheet animate-editorial-in overflow-hidden">
            {/* Step Progress Header */}
            <div className="flex items-center justify-between border-b border-border-subtle bg-canvas/80 px-5 py-3">
              <span className="font-mono text-[11px] font-medium text-ink-muted">
                Decision {safeIndex + 1} of {clientQuestions.length} ·{" "}
                {answeredCount} answered
              </span>
              <div className="flex items-center gap-1.5">
                {clientQuestions.map((q, idx) => {
                  const a = answers[q.id];
                  const isAnswered = Boolean(
                    a && (a.selectedOption || a.customNote.trim().length > 0),
                  );
                  const isCurrent = idx === safeIndex;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => {
                        stopDictation();
                        setStepIndex(idx);
                      }}
                      aria-label={`Jump to decision ${idx + 1}`}
                      className={`h-2 cursor-pointer rounded-full transition-all ${
                        isCurrent
                          ? "w-6 bg-obsidian"
                          : isAnswered
                            ? "w-2 bg-confirmed-text"
                            : "w-2 bg-border-strong"
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            {/* Active Question Card */}
            <div className="space-y-4 p-5 sm:p-6">
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${tierMeta.className}`}
              >
                {tierMeta.label}
              </span>

              <div>
                <h1 className="font-serif text-[1.55rem] leading-snug text-ink-primary">
                  {currentQuestion.question}
                </h1>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  {currentQuestion.whyItMatters}
                </p>
              </div>

              <div className="space-y-2">
                {currentQuestion.quickOptions
                  .slice(0, 4)
                  .map((option, optIdx) => {
                    const letter = OPTION_LETTERS[optIdx] ?? `${optIdx + 1}`;
                    const isSelected = currentAnswer.selectedOption === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleSelectOption(option)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-all ${
                          isSelected
                            ? "border-obsidian bg-obsidian text-white shadow-xs"
                            : "border-border-subtle bg-canvas text-ink-primary hover:border-border-strong hover:bg-surface-subtle"
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              isSelected ? "text-emerald-300" : "text-ink-muted"
                            }`}
                          >
                            [{letter}]
                          </span>
                          <span>{option}</span>
                        </span>
                        {isSelected && (
                          <Check
                            className="h-4 w-4 shrink-0 text-emerald-400"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="shareable-custom-note"
                    className="text-[11px] font-medium text-ink-secondary"
                  >
                    Optional note or exact date / budget
                  </label>
                  {speechSupported && (
                    <button
                      type="button"
                      onClick={handleToggleDictation}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium transition-colors ${
                        isListening
                          ? "border-conflict-border bg-conflict-bg text-conflict-text"
                          : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong"
                      }`}
                    >
                      {isListening ? (
                        <>
                          <MicOff className="h-3 w-3" aria-hidden="true" />
                          Stop voice
                        </>
                      ) : (
                        <>
                          <Mic className="h-3 w-3" aria-hidden="true" />
                          Voice note
                        </>
                      )}
                    </button>
                  )}
                </div>
                <input
                  id="shareable-custom-note"
                  type="text"
                  value={currentAnswer.customNote}
                  onChange={(event) =>
                    handleCustomNoteChange(event.target.value)
                  }
                  placeholder="Optional custom note..."
                  className="w-full rounded-xl border border-border-subtle bg-canvas px-3 py-2 text-xs text-ink-primary placeholder:text-ink-muted focus:border-obsidian/40 focus:bg-surface focus:outline-none"
                />
              </div>
            </div>

            {/* Footer Controls */}
            <div className="flex items-center justify-between gap-2 border-t border-border-subtle bg-canvas/75 px-5 py-3.5">
              <button
                type="button"
                disabled={safeIndex === 0}
                onClick={() => {
                  stopDictation();
                  setStepIndex(safeIndex - 1);
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back
              </button>

              {!isLastStep ? (
                <button
                  type="button"
                  onClick={() => {
                    stopDictation();
                    setStepIndex(safeIndex + 1);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-obsidian px-4 py-2 text-xs font-semibold text-white hover:bg-obsidian-hover"
                >
                  Next
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={compiledReply.trim().length < 5}
                  onClick={() => {
                    stopDictation();
                    setIsCompiledView(true);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-border-strong disabled:text-ink-muted"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Finish &amp; Copy Reply
                </button>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
