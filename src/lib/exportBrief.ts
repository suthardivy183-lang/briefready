import {
  TO_BE_CONFIRMED,
  type ChecklistItem,
  type ClientQuestion,
  type DecisionDebt,
  type DraftBrief,
  type EvidenceItem,
} from "@/types/brief";

export type BriefExportMode = "client_brief" | "developer_ears";
export type ClientMessageTone = "whatsapp" | "email";

export interface ExportBriefInput {
  draftBrief: DraftBrief;
  items: readonly EvidenceItem[];
  checklist: readonly ChecklistItem[];
  decisionDebt: DecisionDebt;
  mode: BriefExportMode;
  generatedAt?: Date;
}

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

function normalizeField(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : TO_BE_CONFIRMED;
}

function formatFooterTimestamp(date: Date): string {
  return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function getConfirmedEarsItems(items: readonly EvidenceItem[]): EvidenceItem[] {
  return items.filter(
    (item) =>
      item.status === "confirmed" &&
      item.earsCriterion !== null &&
      item.earsCriterion.trim().length > 0,
  );
}

function getBlockingUnresolvedItems(
  items: readonly EvidenceItem[],
): EvidenceItem[] {
  return items.filter(
    (item) =>
      (item.status === "missing" ||
        item.status === "unclear" ||
        item.status === "conflict" ||
        item.status === "unverified") &&
      (item.debtTier === 1 || item.debtTier === 2),
  );
}

function getClientFriendlyStatusLine(decisionDebt: DecisionDebt): string {
  if (decisionDebt.readinessStatus === "BLOCKED_FOR_ESTIMATION") {
    const count = decisionDebt.estimationBlockers;
    return `Needs ${count} key ${count === 1 ? "detail" : "details"} confirmed before sending a final quote.`;
  }
  if (decisionDebt.readinessStatus === "READY_FOR_INDICATIVE_ESTIMATE") {
    const count = decisionDebt.implementationBlockers;
    return `Ready for a ballpark estimate (${count} ${count === 1 ? "detail" : "details"} to finalize before kickoff).`;
  }
  return "All key project details are confirmed and ready to start.";
}

/**
 * Generates a clean, client-ready Markdown project brief (default) or a
 * structured Developer EARS spec. Unresolved fields always stay "To be confirmed".
 */
export function generateBriefMarkdown(input: ExportBriefInput): string {
  const { draftBrief, items, checklist, decisionDebt, mode } = input;
  const timestamp = formatFooterTimestamp(input.generatedAt ?? new Date());

  const fields: Array<[string, string]> = [
    ["Project", normalizeField(draftBrief.projectType)],
    ["Goal", normalizeField(draftBrief.projectGoal)],
    ["Target Deadline", normalizeField(draftBrief.targetDeadline)],
    ["Deliverable Scope / Size", normalizeField(draftBrief.pageOrScopeSize)],
    ["Content & Assets", normalizeField(draftBrief.contentOwner)],
    ["Budget", normalizeField(draftBrief.budgetConstraint)],
    ["Definition of Done", normalizeField(draftBrief.definitionOfDone)],
  ];

  const confirmedTasks = checklist.filter((entry) => entry.status === "confirmed");
  const openTasks = checklist.filter((entry) => entry.status !== "confirmed");

  const lines: string[] = [
    mode === "developer_ears"
      ? "# Project Specification (Developer EARS Spec)"
      : "# Project Brief",
    "",
    `> **Status:** ${getClientFriendlyStatusLine(decisionDebt)}`,
    ...(mode === "developer_ears"
      ? [
          `> **Readiness Gate:** ${decisionDebt.readinessStatus} · ${decisionDebt.estimationBlockers} Estimation Blockers · ${decisionDebt.implementationBlockers} Build Blockers · ${decisionDebt.designDeferrables} Design Notes`,
        ]
      : []),
    "",
    "## Project Overview",
    ...fields.map(([label, val]) =>
      val === TO_BE_CONFIRMED
        ? `- **${label}:** \`${TO_BE_CONFIRMED}\``
        : `- **${label}:** ${val}`,
    ),
  ];

  if (draftBrief.confirmedConstraints.length > 0) {
    lines.push(
      "",
      "## Technical & Project Constraints",
      ...draftBrief.confirmedConstraints.map((c) => `- ${c}`),
    );
  }

  lines.push(
    "",
    "## Not Included (Out of Scope)",
    ...(draftBrief.outOfScopeExclusions.length > 0
      ? draftBrief.outOfScopeExclusions.map((e) => `- ~~${e}~~`)
      : ["- None specified yet."]),
  );

  lines.push("", "## Included Deliverables");
  if (confirmedTasks.length > 0) {
    for (const entry of confirmedTasks) {
      const box = entry.done ? "x" : " ";
      lines.push(`- [${box}] ${entry.task}`);
    }
  } else {
    lines.push("- Deliverables to be confirmed once scope is agreed.");
  }

  if (openTasks.length > 0) {
    lines.push("", "## Still To Be Confirmed Before Starting");
    for (const entry of openTasks) {
      const box = entry.done ? "x" : " ";
      lines.push(`- [${box}] ${entry.task} _(${TO_BE_CONFIRMED})_`);
    }
  }

  if (mode === "developer_ears") {
    const earsItems = getConfirmedEarsItems(items);
    const unresolvedBlockers = getBlockingUnresolvedItems(items);

    lines.push(
      "",
      "## Functional Acceptance Criteria (EARS — Confirmed Requirements Only)",
    );
    if (earsItems.length > 0) {
      for (const item of earsItems) {
        lines.push(`- **${item.title}**`);
        lines.push(`  - Criterion: \`${item.earsCriterion}\``);
        if (item.sourceQuote) {
          lines.push(`  - Verified Evidence: "${item.sourceQuote}"`);
        }
      }
    } else {
      lines.push(
        "- No confirmed functional EARS criteria yet. Do not invent unconfirmed behavior.",
      );
    }

    lines.push(
      "",
      "## Open Decision Debt (Do Not Assume During Implementation)",
    );
    if (unresolvedBlockers.length > 0) {
      for (const blocker of unresolvedBlockers) {
        const tierLabel =
          blocker.debtTier === 1 ? "Tier 1 Blocker" : "Tier 2 Blocker";
        lines.push(
          `- [${tierLabel} · ${blocker.status.toUpperCase()}] **${blocker.title}**: ${TO_BE_CONFIRMED}${blocker.riskReason ? ` — ${blocker.riskReason}` : ""}`,
        );
      }
    } else {
      lines.push("- No Tier 1 or Tier 2 unresolved blockers.");
    }
  }

  lines.push(
    "",
    "---",
    `_${timestamp} · Generated with BriefReady — Human Reviewed_`,
    "",
  );

  return lines.join("\n");
}

/**
 * Generates clean, client-friendly plain text ideal for pasting into WhatsApp or Email.
 */
export function generateBriefPlainText(input: ExportBriefInput): string {
  const { draftBrief, items, checklist, decisionDebt, mode } = input;
  const timestamp = formatFooterTimestamp(input.generatedAt ?? new Date());

  const fields: Array<[string, string]> = [
    ["Project", normalizeField(draftBrief.projectType)],
    ["Goal", normalizeField(draftBrief.projectGoal)],
    ["Target Deadline", normalizeField(draftBrief.targetDeadline)],
    ["Deliverable Scope / Size", normalizeField(draftBrief.pageOrScopeSize)],
    ["Content & Assets", normalizeField(draftBrief.contentOwner)],
    ["Budget", normalizeField(draftBrief.budgetConstraint)],
    ["Definition of Done", normalizeField(draftBrief.definitionOfDone)],
  ];

  const confirmedTasks = checklist.filter((entry) => entry.status === "confirmed");
  const openTasks = checklist.filter((entry) => entry.status !== "confirmed");

  const lines: string[] = [
    mode === "developer_ears" ? "PROJECT SPEC (DEVELOPER EARS)" : "PROJECT BRIEF",
    "------------------------------",
    `Status: ${getClientFriendlyStatusLine(decisionDebt)}`,
    "",
    "SUMMARY",
    ...fields.map(([label, val]) =>
      val === TO_BE_CONFIRMED
        ? `- ${label}: [ ${TO_BE_CONFIRMED} ]`
        : `- ${label}: ${val}`,
    ),
  ];

  if (draftBrief.confirmedConstraints.length > 0) {
    lines.push(
      "",
      "CONSTRAINTS",
      ...draftBrief.confirmedConstraints.map((c) => `- ${c}`),
    );
  }

  if (draftBrief.outOfScopeExclusions.length > 0) {
    lines.push(
      "",
      "NOT INCLUDED (OUT OF SCOPE)",
      ...draftBrief.outOfScopeExclusions.map((e) => `- Excluded: ${e}`),
    );
  }

  lines.push("", "INCLUDED DELIVERABLES");
  if (confirmedTasks.length > 0) {
    for (const entry of confirmedTasks) {
      lines.push(`${entry.done ? "[x]" : "[ ]"} ${entry.task}`);
    }
  } else {
    lines.push("- To be confirmed once scope is agreed.");
  }

  if (openTasks.length > 0) {
    lines.push("", "STILL TO BE CONFIRMED");
    for (const entry of openTasks) {
      lines.push(`${entry.done ? "[x]" : "[ ]"} ${entry.task}`);
    }
  }

  if (mode === "developer_ears") {
    const earsItems = getConfirmedEarsItems(items);
    lines.push("", "CONFIRMED EARS ACCEPTANCE CRITERIA");
    if (earsItems.length > 0) {
      for (const item of earsItems) {
        lines.push(`- ${item.title}: ${item.earsCriterion}`);
      }
    } else {
      lines.push("- None confirmed yet.");
    }
  }

  lines.push(
    "",
    "------------------------------",
    `${timestamp} | Generated with BriefReady — Human Reviewed`,
  );

  return lines.join("\n");
}

/**
 * Formats included prioritized client questions into either a concise
 * WhatsApp/Quick Chat message or a polished Professional Email.
 * Adapts opening copy for Turn 2+ follow-ups so remaining questions are immediately clear.
 */
export function generateClientQuestionsMessage(
  questions: readonly ClientQuestion[],
  tone: ClientMessageTone,
  turnNumber = 1,
): string {
  const capped = questions.slice(0, 5);
  const isFollowUp = turnNumber >= 2;

  if (capped.length === 0) {
    return tone === "whatsapp"
      ? "Thanks for confirming everything! I have all I need — I'll send the brief & estimate shortly."
      : "Subject: All set — preparing your project brief & estimate\n\nHi,\n\nThank you for confirming all the details. Everything is clear on my end, and I will send over the finalized brief and estimate shortly.\n\nBest regards,";
  }

  const countWord =
    capped.length === 1 ? "1 quick question left" : `${capped.length} quick things left`;

  if (tone === "whatsapp") {
    const body = capped.map((question, idx) => {
      const optionsLine = question.quickOptions
        .slice(0, 4)
        .map((opt, optIdx) => `[${OPTION_LETTERS[optIdx] ?? optIdx + 1}] ${opt}`)
        .join("  ");
      return `${idx + 1}. ${question.question}\n   ${optionsLine}`;
    });

    const opener = isFollowUp
      ? `Thanks for the update! Just ${countWord} before I lock the quote (reply like 1A, 2B):`
      : "Hey! Quick questions so I can send an accurate quote (reply like 1A, 2B):";

    return [opener, "", ...body].join("\n");
  }

  const emailQuestions = capped.map((question) => {
    const options = question.quickOptions
      .slice(0, 4)
      .map((opt, optIdx) => `   ${OPTION_LETTERS[optIdx] ?? optIdx + 1}) ${opt}`)
      .join("\n");
    return `• ${question.question}\n${options}`;
  });

  const subject = isFollowUp
    ? `Subject: Just ${countWord} before finalizing your estimate`
    : "Subject: Quick clarifications before finalizing your project estimate";

  const intro = isFollowUp
    ? `Thank you for the quick reply! Everything else is locked in—just ${countWord} so I can send your exact quote:`
    : "Thank you for sending your project notes. Before I send an estimate, could you quickly confirm the points below?";

  return [
    subject,
    "",
    "Hi,",
    "",
    intro,
    "",
    ...emailQuestions,
    "",
    "Feel free to reply with the option letters (or your own preference).",
    "",
    "Best regards,",
  ].join("\n");
}
