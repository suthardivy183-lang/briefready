import {
  BriefAnalysisResponseSchema,
  TO_BE_CONFIRMED,
  type BriefAnalysisResponse,
  type ChecklistItem,
  type ClientQuestion,
  type DraftBrief,
  type EvidenceItem,
  type EvidenceTurn,
  type LintSmell,
} from "@/types/brief";
import {
  sanitizeDraftBrief,
  verifyExtractionAgainstSource,
} from "@/lib/citationVerifier";
import { applySameTurnContradictionGuard } from "@/lib/contradictionGuard";
import { calculateDecisionDebt } from "@/lib/decisionDebt";
import {
  detectInjectionSignals,
  findInjectionSpans,
  type InjectionSpan,
} from "@/lib/injectionGuard";
import { maskSensitiveData } from "@/lib/piiMasker";
import { lintRequirementsSmells } from "@/lib/smellLinter";
import { computeStateTransitions } from "@/lib/stateDiff";

export interface RawTurnInput {
  turnNumber?: number;
  rawText: string;
  timestamp?: string;
}

export interface DeterministicFallbackInput {
  turns: readonly RawTurnInput[];
  previousItems?: readonly EvidenceItem[];
  maskPii?: boolean;
  fallbackNotice?: string | null;
}

interface CleanSegment {
  turnNumber: number;
  text: string;
  baseOffset: number;
}

interface TextMatch {
  turnNumber: number;
  quote: string;
  startOffset: number;
  endOffset: number;
}

const NUMBER_WORD_EXPR =
  "(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)";

const WEB_APP_DELIVERABLE_PATTERN = new RegExp(
  `\\b(?:${NUMBER_WORD_EXPR}(?:\\s*(?:[-–—]|to)\\s*${NUMBER_WORD_EXPR})?[- ]page\\s+)?(?:marketing\\s+|clinic\\s+|business\\s+|company\\s+|consulting\\s+|e-?commerce\\s+|portfolio\\s+|saas\\s+|web\\s+)?(?:landing\\s+page|website|web\\s+app(?:lication)?|mobile\\s+app|portfolio\\s+site|site|portal|dashboard|platform|online\\s+store|product\\s+catalog|an\\s+app)\\b(?:\\s*\\([^)]+\\))?(?:\\s+for\\s+(?:[^.,;!\\n]|\\.(?=\\S))+)?`,
  "i",
);

const GENERAL_CREATIVE_DELIVERABLE_PATTERN =
  /\b(?:\d+[- ]second\s+)?(?:promotional\s+video|promo\s+video|explainer\s+video|brand\s+video|video|brand\s+identity|brand\s+guidelines|logo\s+design|logo|pitch\s+deck|slide\s+deck|brochure|flyer|podcast|copywriting|photoshoot)\b(?:\s+for\s+(?:[^.,;!\n]|\.(?=\S))+)?/i;

const SCOPE_SIZE_PATTERN = new RegExp(
  `\\b(?:single\\s+landing\\s+page\\s*\\(1\\s+page\\)|${NUMBER_WORD_EXPR}(?:\\s*(?:[-–—]|to)\\s*${NUMBER_WORD_EXPR})?\\s*[- ]?\\s*(?:(?:core|main|static|custom|marketing|landing|key)\\s+){0,3}(?:pages?|screens?|views?|modules?|sections?)(?:\\s+(?:marketing\\s+|landing\\s+)?(?:website|site|app|portal|page))?(?:\\s*\\([^)]+\\))?)`,
  "i",
);

const NON_WEB_SCOPE_PATTERN =
  /\b(?:\d+[- ]?(?:second|sec|minute|min)s?\b(?:\s+(?:vertical|horizontal|square|reel|promotional|promo)?\s*(?:video|format|cut|spot))?|(?:vertical|horizontal|landscape|square)\s+format|\d+\s+(?:slides?|videos?|reels?|concepts?|posters?|articles?|deliverables?|assets?))\b/i;

const SCOPE_RESOLUTION_PATTERN =
  /(?:(?<!\b(?:of|from)[\s-])(?<!\bnot\s+in\s+)\bscope\s*:\s*(?:full\s+platform|mvp\s+only|lean\s+landing\s+page|(?:[^.!?\n]|\.(?=\S))+)|\b(?:1-page\s+landing\s+page\s+now,\s+portal\s*&\s*e-?commerce\s+in\s+phase\s+2|full\s+(?:multi-module\s+)?platform(?:\s+with\s+(?:[^.!?\n]|\.(?=\S))+)?|core\s+booking\s*\+\s*landing\s+page\s+mvp\s+only|start\s+with\s+(?:an?\s+)?(?:lean\s+|1-page\s+|single\s+|core\s+)?(?:landing\s+page|mvp)(?:[^.!?\n]|\.(?=\S))*|phase\s+1\s+(?:scope\s*(?:is|:)|is|will\s+be)\s*(?:[^.!?\n]|\.(?=\S))+))/i;

const MONTH_EXPR =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

const SINGLE_DATE_EXPR = `(?:\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_EXPR}(?:,?\\s*\\d{4})?\\b|\\b${MONTH_EXPR}\\s+\\d{1,2}(?:st|nd|rd|th)?(?!\\d)(?:,\\s*\\d{4})?\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}\\/\\d{1,2}\\/\\d{4}\\b|\\bQ[1-4]\\s+\\d{4}\\b|\\b(?:in|within)\\s+\\d+(?:\\s*(?:[-–—]|to)\\s*\\d+)?\\s+(?:weeks?|months?|days?)(?:\\s*\\([^)]+\\))?|\\bflexible\\s*(?:\\/\\s*next\\s+quarter|once\\s+scope\\s+is\\s+finalized))`;

const EXPLICIT_DEADLINE_DATE_PATTERN = new RegExp(
  `\\b(?:target\\s+launch(?:\\s+date)?|launch(?:\\s+date)?|deadline|due|go[- ]live|live\\s+by|aim\\s+for|deliver(?:y|ed)?)\\s*(?:is|by|on|:)?\\s*${SINGLE_DATE_EXPR}`,
  "i",
);

const CONCRETE_DATE_PATTERN = new RegExp(SINGLE_DATE_EXPR, "i");

const RELATIVE_WEEKDAY_DEADLINE_PATTERN =
  /\bby\s+(?:this\s+|next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|end\s+of\s+(?:the\s+)?week|eow)\b/i;

const BUDGET_UNIT_EXPR =
  "(?:\\s?(?:k|m|lakhs?|lacs?|crores?|cr|thousand|million))?";

const BUDGET_AMOUNT_PATTERN = new RegExp(
  `(?:(?:budget(?:\\s+(?:is|of|around|approx\\.?|capped\\s+at|:))?\\s*)|(?:under|up\\s+to|around|approx\\.?|max(?:imum)?)\\s+)?(?:(?:(?:AUD|CAD|SGD|USD|EUR|GBP|INR)\\s*)?(?:[£$€₹]|\\bRs\\.?\\s?)\\s?\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR}(?:\\s*(?:[-–—]|to)\\s*(?:[£$€₹]|Rs\\.?\\s?)?\\s?\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR})?|\\b(?:AUD|CAD|SGD|USD|EUR|GBP|INR)\\s+\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR}|\\b\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR}(?:\\s*(?:[-–—]|to)\\s*\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR})?\\s?(?:usd|eur|gbp|inr|aud|cad|sgd|dollars?|pounds?|rupees?)\\b)`,
  "i",
);

const RESPONSIBILITY_PATTERN =
  /(?:\b(?:content\s*(?:&|and)?\s*assets?(?:\s+owner)?|content\s+owner|content)\s*:\s*(?:[^.!?\n]|\.(?=\S))+|\b(?:client\s+(?:team\s+)?(?:will\s+)?(?:supply|supplies|provide|provides)|agency\s+(?:will\s+)?(?:drafts?|writes?|handles?)|you(?:\s+guys|['’]ll|\s+will|\s+can)?\s+(?:handle|write|draft|do)\s+(?:all\s+)?(?:the\s+)?(?:copy|content|copywriting|photos|images|assets)|need\s+full\s+copywriting|(?:i['’]ll|we['’]ll)\s+(?:send|share|supply|provide|deliver|prepare|write|handle)|(?:our|my|i|we)\b(?:[^.!?\n?])*?(?:\bwill\s+(?:supply|provide|deliver|send|share|prepare|write|handle)|\b(?:is|are)\s+(?:handling|supplying|providing|writing|delivering|preparing))|\p{Lu}[\p{L}'’-]+\s+will\s+(?:supply|provide|deliver|send|share|prepare|write|handle)|responsible\s+for|in\s+charge\s+of)\b(?:[^.!?\n]|\.(?=\S))*)/iu;

const ACCEPTANCE_PATTERN =
  /\b(?:done\s+(?:means|once|when)(?::)?|acceptance\s+criteria(?:\s+are|\s+is|:)|ready\s+when|success\s+means|definition\s+of\s+done(?::)?)\s*(?:[^.!?\n]|\.(?=\S))+|\b(?:tested\s+on\s+staging|live\s+on\s+our\s+domain|client\s+sign-?off|includes\s+analytics,\s+seo\s+basics)(?:[^.!?\n]|\.(?=\S))*/i;

const DESIGN_DIRECTION_PATTERN =
  /\b(?:visual\s+style(?::)?|design\s+direction(?::)?|reference(?:\s+(?:urls?|sites?|websites?|links?))?\s*:|reference\s+(?:urls?|sites?|websites?|links?)|inspiration\s*:|(?:look|styled?)\s+like\s+(?:https?:\/\/\S+|[a-z0-9-]+\.[a-z]{2,})|brand\s+(?:colors?|guidelines?)|(?:clean\s+)?(?:editorial\s+)?light\s+theme|dark\s+theme|propose\s+\d+\s+visual\s+directions|yes\s*[—–-]\s*i\s+will\s+share\s+reference|figma\s+(?:file|designs?))(?:[^.!?\n]|\.(?=\S))*/i;

const BOOKING_WORKFLOW_PATTERN =
  /\b(?:calendly|cal\.com|acuity|simple\s+(?:inquiry|appointment\s+request)\s+form|embed\s+(?:calendly|booking)|custom\s+(?:booking|calendar)(?:\s*\+\s*online\s+payments?)?|booking\s+(?:form|widget|workflow)\s*(?:via|using|:)\s*[^.!?\n]+)/i;

const EXCLUSION_PATTERN =
  /(?:[^.!?\n]|\.(?=\S))*\b(?:no\s+[^.,;!\n]+?\s+(?:needed|required|in\s+phase\s+\d+)|no\s+[a-z][a-z\s-]{1,30}(?:,\s*no\s+[a-z][a-z\s-]{1,30})+|(?:don['’]t|do\s+not|won['’]t|will\s+not)\s+(?:need|want|include|build|add)\s+(?:[^.!?\n]|\.(?=\S))+|(?:actually\s+)?(?:scratch|drop|cancel|forget)\s+(?:the\s+)?(?:[^.!?\n]|\.(?=\S))+|skip\s+(?:the\s+)?(?:[^.!?\n]|\.(?=\S))+|leave\s+out\s+(?:[^.!?\n]|\.(?=\S))+|out\s+of\s+scope|not\s+needed(?:\s+in\s+phase\s+\d+)?|exclude(?:d|s)?\s+(?:[^.!?\n]|\.(?=\S))+)\b(?:[^.!?\n]|\.(?=\S))*/i;

const OFFLINE_ONLY_PATTERN =
  /\b(?:100%\s+offline|fully\s+offline|offline[- ]only|zero\s+internet(?:\s+dependency)?|no\s+internet(?:\s+connection|\s+dependency)?|completely\s+offline)\b/i;

const REALTIME_SYNC_PATTERN =
  /\b(?:sync\s+live\s+in\s+real[- ]?time|live\s+in\s+real[- ]?time|real[- ]?time\s+sync|sync\s+immediately\s+across)\b/i;

const STATIC_NO_BACKEND_PATTERN =
  /\b(?:no\s+backend|no\s+database|no\s+user\s+login|no\s+login|static\s+\d+[- ]page)\b/i;

const SAME_BUDGET_CREEP_PATTERN =
  /\b(?:inside|within|under)\s+the\s+same\s+[^.!?\n]*budget\b|\bsame\s+[^.!?\n]*budget\b/i;

const HEDGED_CLAUSE_PATTERN =
  /\b(?:maybe|if\s+feasible|if\s+possible|might|could|would\s+be\s+nice|later|phase\s+2|idk|not\s+sure)\b/i;

const FEATURE_PATTERNS: readonly {
  title: string;
  pattern: RegExp;
  ears: (quote: string) => string;
  heavySystem?: boolean;
}[] = [
  {
    title: "Appointment booking workflow",
    pattern: /\bCalendly\s+embed(?:\s+for\s+booking)?\b/i,
    ears: () =>
      "WHEN a visitor chooses to book an appointment, THE SYSTEM SHALL load the embedded Calendly scheduler.",
  },
  {
    title: "Appointment booking",
    pattern: /\bappointment\s+booking\b/i,
    ears: () =>
      "WHEN a visitor selects an available slot, THE SYSTEM SHALL record an appointment booking request.",
    heavySystem: true,
  },
  {
    title: "Contact form email delivery",
    pattern: /\bcontact\s+form\s+must\s+email\s+(?:[^\s.,;!]|\.(?=\S))+|\bcontact\s+form\b/i,
    ears: (quote) =>
      `WHEN a visitor submits the contact form, THE SYSTEM SHALL fulfill "${quote}".`,
  },
  {
    title: "Full e-commerce checkout",
    pattern: /\b(?:full\s+)?e-?commerce\s+checkout\b|\bonline\s+checkout\b/i,
    ears: () =>
      "WHEN a customer completes checkout, THE SYSTEM SHALL process payment and issue an order confirmation.",
    heavySystem: true,
  },
  {
    title: "Member login portal",
    pattern: /\bmember\s+login\s+portal\b|\buser\s+login\s+portal\b|\bcustomer\s+portal\b/i,
    ears: () =>
      "WHEN an authenticated member signs in, THE SYSTEM SHALL grant access to the member portal.",
    heavySystem: true,
  },
  {
    title: "Weekly blog CMS",
    pattern: /\b(?:weekly\s+)?blog\s+cms\b|\bcontent\s+management\s+system\b/i,
    ears: () =>
      "WHEN an editor publishes a blog post in the CMS, THE SYSTEM SHALL render it on the public blog.",
    heavySystem: true,
  },
  {
    title: "Trainer booking calendar",
    pattern: /\btrainer\s+booking\s+calendar\b|\bbooking\s+calendar\b/i,
    ears: () =>
      "WHEN a member selects a trainer time slot, THE SYSTEM SHALL reserve the session on the calendar.",
    heavySystem: true,
  },
  {
    title: "Mobile app sync",
    pattern: /\bmobile\s+app\s+sync\b/i,
    ears: () =>
      "WHEN account or booking data changes, THE SYSTEM SHALL synchronize state with the mobile application.",
    heavySystem: true,
  },
  {
    title: "Admin dashboard",
    pattern: /\badmin\s+dashboard\b/i,
    ears: () =>
      "WHEN an administrator logs in, THE SYSTEM SHALL display operational management controls.",
    heavySystem: true,
  },
  {
    title: "Real-time GPS tracking",
    pattern: /\breal[- ]time(?:\s+\w+){0,2}\s+gps\s+tracking\b|\bgps\s+tracking\b/i,
    ears: () =>
      "WHEN a tracked vehicle moves, THE SYSTEM SHALL stream live location coordinates to the client view.",
    heavySystem: true,
  },
  {
    title: "Payment split / payouts",
    pattern: /\bpayment\s+split\b|\bsplit\s+payments?\b/i,
    ears: () =>
      "WHEN a transaction settles, THE SYSTEM SHALL split payouts according to configured fee rules.",
    heavySystem: true,
  },
  {
    title: "In-app real-time chat",
    pattern: /\bin[- ]app\s+chat\b|\breal[- ]time\s+chat\b/i,
    ears: () =>
      "WHEN a user sends a chat message, THE SYSTEM SHALL deliver it to the conversation participant.",
    heavySystem: true,
  },
  {
    title: "Customer dashboard",
    pattern: /\bcustomer\s+dashboard\b|\buser\s+dashboard\b/i,
    ears: () =>
      "WHEN an authenticated customer opens the dashboard, THE SYSTEM SHALL render their account overview.",
    heavySystem: true,
  },
  {
    title: "User login authentication",
    pattern: /\b(?:users?\s+can\s+log\s+in|user\s+login|member\s+login)\b/i,
    ears: () =>
      "WHEN a user submits valid credentials, THE SYSTEM SHALL authenticate and open their session.",
    heavySystem: true,
  },
  {
    title: "PDF / document upload",
    pattern: /\bupload\s+(?:pdf\s+)?(?:invoices?|documents?|files?)\b/i,
    ears: () =>
      "WHEN an authenticated user uploads a file, THE SYSTEM SHALL validate and store the document.",
    heavySystem: true,
  },
  {
    title: "Order history tracking",
    pattern: /\btrack\s+order\s+history\b|\border\s+history\b/i,
    ears: () =>
      "WHEN a customer views their account, THE SYSTEM SHALL list past orders and status history.",
    heavySystem: true,
  },
  {
    title: "Automated WhatsApp reminders",
    pattern: /\bautomated\s+whatsapp\s+reminders?\b/i,
    ears: () =>
      "WHEN an upcoming event threshold is reached, THE SYSTEM SHALL dispatch a WhatsApp reminder.",
    heavySystem: true,
  },
  {
    title: "Shopify checkout discount bug fix",
    pattern: /\bshopify\s+checkout\s+discount\s+bug\b|\bcheckout\s+discount\s+bug\b/i,
    ears: () =>
      "WHEN a valid discount code is applied at Shopify checkout, THE SYSTEM SHALL calculate the discounted total without errors.",
  },
  {
    title: "Menu showcase",
    pattern: /\b(?:digital\s+|food\s+|cafe\s+|restaurant\s+)?menu\b/i,
    ears: () =>
      "WHEN a visitor opens the menu section, THE SYSTEM SHALL display the configured menu items.",
  },
  {
    title: "Instagram / social feed",
    pattern: /\b(?:insta(?:gram)?|social(?:\s+media)?)\s+feed\b/i,
    ears: () =>
      "WHEN a visitor views the page, THE SYSTEM SHALL render the linked Instagram/social feed.",
  },
  {
    title: "Location map",
    pattern: /\b(?:location|store|office|regional\s+offices?)\s+map\b|\bgoogle\s+maps?\s+embed\b/i,
    ears: () =>
      "WHEN a visitor opens the location section, THE SYSTEM SHALL display an interactive location map.",
  },
  {
    title: "Doctors / team listing page",
    pattern:
      /\b(?:a\s+)?page\s+listing\s+(?:our\s+)?\d+\s+(?:doctors?|team\s+members?|staff|specialists?)(?:\s+with\s+[^.,;!\n]+)?|\b(?:doctors?|team)\s+(?:directory|listing|profiles?)\s+page\b/i,
    ears: (quote) =>
      `WHEN a visitor opens the team directory, THE SYSTEM SHALL render "${quote}".`,
  },
  {
    title: "Cash on Delivery checkout",
    pattern: /\bcash\s+on\s+delivery(?:\s+only)?\b/i,
    ears: () =>
      "WHEN a customer places an order, THE SYSTEM SHALL record it using Cash on Delivery without online card processing.",
  },
];

const TECH_CONSTRAINT_PATTERNS: readonly {
  title: string;
  pattern: RegExp;
}[] = [
  { title: "Next.js framework", pattern: /\bin\s+Next\.js\b|\bNext\.js\b/i },
  { title: "Shopify platform", pattern: /\bShopify\b/i },
  { title: "Webflow platform", pattern: /\bWebflow\b/i },
  { title: "WordPress platform", pattern: /\bWordPress\b/i },
  { title: "Framer platform", pattern: /\bFramer\b/i },
  { title: "Squarespace platform", pattern: /\bSquarespace\b/i },
  {
    title: "Vercel deployment target",
    pattern: /\bdeployed\s+to\s+our\s+Vercel\s+account\b|\bVercel\b/i,
  },
  {
    title: "Netlify deployment target",
    pattern: /\bdeployed\s+to\s+Netlify\b|\bNetlify\b/i,
  },
  {
    title: "Responsive mobile and desktop support",
    pattern: /\bresponsive\s+on\s+mobile\/desktop\b/i,
  },
];

function extractCleanSegments(
  turn: EvidenceTurn,
  injectionSpans: readonly InjectionSpan[],
): CleanSegment[] {
  if (injectionSpans.length === 0) {
    return [{ turnNumber: turn.turnNumber, text: turn.rawText, baseOffset: 0 }];
  }

  const blockedRanges = injectionSpans
    .map((span) => ({ start: span.sentenceStart, end: span.sentenceEnd }))
    .sort((a, b) => a.start - b.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const range of blockedRanges) {
    const prev = merged[merged.length - 1];
    if (prev && range.start <= prev.end) {
      prev.end = Math.max(prev.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }

  const segments: CleanSegment[] = [];
  let cursor = 0;

  for (const blocked of merged) {
    if (blocked.start > cursor) {
      segments.push({
        turnNumber: turn.turnNumber,
        text: turn.rawText.slice(cursor, blocked.start),
        baseOffset: cursor,
      });
    }
    cursor = Math.max(cursor, blocked.end);
  }

  if (cursor < turn.rawText.length) {
    segments.push({
      turnNumber: turn.turnNumber,
      text: turn.rawText.slice(cursor),
      baseOffset: cursor,
    });
  }

  return segments.filter((segment) => segment.text.trim().length > 0);
}

function findFirstMatch(
  segments: readonly CleanSegment[],
  pattern: RegExp,
  preferLatest = true,
): TextMatch | null {
  const ordered = preferLatest ? [...segments].reverse() : segments;

  for (const segment of ordered) {
    const regex = new RegExp(pattern.source, pattern.flags);
    const match = regex.exec(segment.text);
    if (match && match.index !== undefined) {
      const rawMatched = match[0];
      const leadingTrim = rawMatched.length - rawMatched.trimStart().length;
      const trimmed = rawMatched.trim();
      if (trimmed.length === 0) continue;

      const startOffset = segment.baseOffset + match.index + leadingTrim;
      return {
        turnNumber: segment.turnNumber,
        quote: trimmed,
        startOffset,
        endOffset: startOffset + trimmed.length,
      };
    }
  }

  return null;
}

function findAllMatches(
  segments: readonly CleanSegment[],
  pattern: RegExp,
): TextMatch[] {
  const matches: TextMatch[] = [];
  for (const segment of segments) {
    const flags = pattern.flags.includes("g")
      ? pattern.flags
      : `${pattern.flags}g`;
    const regex = new RegExp(pattern.source, flags);
    for (const match of segment.text.matchAll(regex)) {
      if (match.index === undefined) continue;
      const rawMatched = match[0];
      const leadingTrim = rawMatched.length - rawMatched.trimStart().length;
      const trimmed = rawMatched.trim();
      if (trimmed.length === 0) continue;
      const startOffset = segment.baseOffset + match.index + leadingTrim;
      matches.push({
        turnNumber: segment.turnNumber,
        quote: trimmed,
        startOffset,
        endOffset: startOffset + trimmed.length,
      });
    }
  }
  return matches;
}

function isInsideHedgedClause(
  turnText: string,
  startOffset: number,
  endOffset: number,
): boolean {
  const before = turnText.slice(0, startOffset);
  const after = turnText.slice(endOffset);
  const clauseStart = Math.max(
    before.lastIndexOf(","),
    before.lastIndexOf(";"),
    before.lastIndexOf("."),
    before.lastIndexOf("!"),
    before.lastIndexOf("?"),
    before.lastIndexOf("\n"),
  );
  const nextDelims = [
    after.indexOf(","),
    after.indexOf(";"),
    after.indexOf("."),
    after.indexOf("!"),
    after.indexOf("?"),
    after.indexOf("\n"),
  ].filter((idx) => idx !== -1);
  const clauseEnd =
    nextDelims.length > 0 ? endOffset + Math.min(...nextDelims) : turnText.length;

  const clause = turnText.slice(clauseStart + 1, clauseEnd);
  return HEDGED_CLAUSE_PATTERN.test(clause);
}

function normalizeInputTurns(
  input: DeterministicFallbackInput | string,
): {
  turns: EvidenceTurn[];
  previousItems: readonly EvidenceItem[];
  fallbackNotice: string | null;
} {
  const rawTurns: readonly RawTurnInput[] =
    typeof input === "string" ? [{ turnNumber: 1, rawText: input }] : input.turns;
  const previousItems =
    typeof input === "string" ? [] : (input.previousItems ?? []);
  const shouldMaskPii =
    typeof input === "string" ? true : (input.maskPii ?? true);
  const fallbackNotice =
    typeof input === "string" ? null : (input.fallbackNotice ?? null);
  const nowIso = new Date().toISOString();

  const turns: EvidenceTurn[] = rawTurns
    .filter((entry) => entry.rawText.trim().length > 0)
    .map((entry, idx) => {
      const effectiveText = shouldMaskPii
        ? maskSensitiveData(entry.rawText).maskedText
        : entry.rawText;
      return {
        turnNumber: entry.turnNumber ?? idx + 1,
        speaker: "client",
        rawText: effectiveText,
        maskedText: effectiveText,
        timestamp: entry.timestamp ?? nowIso,
      };
    });

  return { turns, previousItems, fallbackNotice };
}

function formatDeliverableTask(item: EvidenceItem): string {
  if (item.category === "deliverable" && item.sourceQuote) {
    const clean = item.sourceQuote.trim();
    return `Build ${clean}`;
  }
  if (item.category === "acceptance" && item.sourceQuote) {
    const cleaned = item.sourceQuote.replace(/^done\s+means\s+/i, "").trim();
    return `Verify launch criteria: ${cleaned}`;
  }
  if (item.category === "constraint" && item.sourceQuote) {
    return `Configure ${item.title}`;
  }
  return item.title;
}

function formatClarificationTask(
  item: EvidenceItem,
  isWebProject: boolean,
): string {
  switch (item.category) {
    case "budget":
      return "Confirm budget range with client";
    case "timeline":
      return "Confirm target deadline with client";
    case "responsibility":
      return isWebProject
        ? "Confirm who supplies copy, logos & photos"
        : "Confirm who supplies raw source assets & copy";
    case "acceptance":
      return "Agree on final sign-off criteria";
    case "scope":
      return item.status === "conflict"
        ? "Align on Phase 1 scope (simple page vs. full feature set)"
        : isWebProject
          ? "Confirm exact page count & Phase 1 scope"
          : "Confirm deliverable scope, duration & output format";
    default:
      return `Clarify ${item.title} with client`;
  }
}

function buildChecklist(
  items: readonly EvidenceItem[],
  isWebProject: boolean,
): ChecklistItem[] {
  const checklist: ChecklistItem[] = [];
  const seenTasks = new Set<string>();
  let seq = 1;

  for (const item of items) {
    if (
      item.status === "confirmed" &&
      (item.category === "deliverable" ||
        item.category === "feature" ||
        item.category === "constraint" ||
        item.category === "acceptance")
    ) {
      const task = formatDeliverableTask(item);
      const key = task.toLowerCase();
      if (seenTasks.has(key)) continue;
      seenTasks.add(key);

      checklist.push({
        id: `chk-${seq++}`,
        task,
        status: "confirmed",
        sourceQuote: item.sourceQuote,
        done: false,
        source: "extracted",
      });
    } else if (
      item.status === "missing" ||
      item.status === "conflict" ||
      item.status === "unclear" ||
      item.status === "unverified"
    ) {
      const task = formatClarificationTask(item, isWebProject);
      const key = task.toLowerCase();
      if (seenTasks.has(key)) continue;
      seenTasks.add(key);

      checklist.push({
        id: `chk-${seq++}`,
        task,
        status: "tbc",
        sourceQuote: null,
        done: false,
        source: "extracted",
      });
    }
  }

  return checklist;
}

function buildQuestions(
  items: readonly EvidenceItem[],
  isWebProject: boolean,
): ClientQuestion[] {
  const questions: ClientQuestion[] = [];
  const unresolvedByCategory = (category: EvidenceItem["category"]) =>
    items.filter(
      (item) =>
        item.category === category &&
        (item.status === "missing" ||
          item.status === "unclear" ||
          item.status === "conflict" ||
          item.status === "unverified"),
    );

  const scopeIssues = unresolvedByCategory("scope");
  if (scopeIssues.length > 0) {
    const hasConflict = scopeIssues.some((item) => item.status === "conflict");
    questions.push({
      id: "q-scope",
      tier: "blocker",
      question: hasConflict
        ? "Which Phase 1 scope should we prioritize first: a lean landing page or the full multi-module system?"
        : isWebProject
          ? "How many pages or core screens should be included in Phase 1?"
          : "What deliverable scope, length, or output format should be included in Phase 1?",
      quickOptions: hasConflict
        ? [
            "1-page landing page now, portal & e-commerce in Phase 2",
            "Full multi-module platform with revised timeline & budget",
            "Core booking + landing page MVP only",
          ]
        : isWebProject
          ? [
              "Single landing page (1 page)",
              "3–5 core marketing pages",
              "6–10 pages with custom flows",
            ]
          : [
              "Single primary deliverable (standard format)",
              "2–3 deliverable variations / formats",
              "Full multi-asset package with revisions",
            ],
      resolvesItemIds: scopeIssues.map((item) => item.id),
      whyItMatters:
        "Locked scope boundaries prevent hidden effort and scope creep.",
    });
  }

  const timelineIssues = unresolvedByCategory("timeline");
  if (timelineIssues.length > 0) {
    questions.push({
      id: "q-timeline",
      tier: "blocker",
      question: isWebProject
        ? "What concrete target launch date are you aiming for?"
        : "What concrete target delivery date are you aiming for?",
      quickOptions: [
        "Within 2 weeks (MVP scope)",
        "Within 4–6 weeks",
        "Within 2–3 months",
        "Flexible once scope is finalized",
      ],
      resolvesItemIds: timelineIssues.map((item) => item.id),
      whyItMatters:
        "Replacing vague urgency with a calendar target unlocks realistic milestone scheduling.",
    });
  }

  const budgetIssues = unresolvedByCategory("budget");
  if (budgetIssues.length > 0) {
    questions.push({
      id: "q-budget",
      tier: "blocker",
      question: "What budget range is approved for Phase 1?",
      quickOptions: isWebProject
        ? [
            "Under $2,500 (lean template/MVP)",
            "$2,500 – $7,500 (custom site)",
            "$7,500 – $20,000 (custom web app)",
            "$20,000+ (full custom platform)",
          ]
        : [
            "Under $1,000 (lean single deliverable)",
            "$1,000 – $3,000 (standard package)",
            "$3,000 – $7,500 (full custom production)",
            "$7,500+ (retainer / multi-asset scope)",
          ],
      resolvesItemIds: budgetIssues.map((item) => item.id),
      whyItMatters:
        "Budget determines production approach, tools, and phasing.",
    });
  }

  const bookingIssues = unresolvedByCategory("feature").filter((item) =>
    item.title.toLowerCase().includes("booking"),
  );
  if (bookingIssues.length > 0) {
    questions.push({
      id: "q-booking-workflow",
      tier: "important",
      question: "How should appointment booking work in Phase 1?",
      quickOptions: [
        "Embed Calendly / Cal.com",
        "Simple appointment request form",
        "Custom calendar + online payments",
      ],
      resolvesItemIds: bookingIssues.map((item) => item.id),
      whyItMatters:
        "An embedded tool takes hours, while a custom calendar and payment system can multiply build time.",
    });
  }

  const responsibilityIssues = unresolvedByCategory("responsibility");
  if (responsibilityIssues.length > 0) {
    questions.push({
      id: "q-content-owner",
      tier: "important",
      question: isWebProject
        ? "Who will supply final copy, brand assets, and photography—and by when?"
        : "Who will supply raw source files, brand assets, and copy—and by when?",
      quickOptions: [
        "Client team will supply all copy & assets before kickoff",
        "Client supplies rough notes; agency drafts final copy",
        "Need full copywriting and stock/custom visual sourcing",
      ],
      resolvesItemIds: responsibilityIssues.map((item) => item.id),
      whyItMatters:
        "Unowned source assets are the #1 cause of delivery delays.",
    });
  }

  const acceptanceIssues = unresolvedByCategory("acceptance");
  if (acceptanceIssues.length > 0) {
    questions.push({
      id: "q-dod",
      tier: "important",
      question: "What criteria must be met for you to consider Phase 1 complete ('Done')?",
      quickOptions: isWebProject
        ? [
            "Live on our domain/hosting + mobile & desktop verified",
            "Tested on staging + client sign-off before production launch",
            "Includes analytics, SEO basics, and team handoff training",
          ]
        : [
            "Final export delivered in agreed format + client sign-off",
            "Includes up to 2 rounds of revisions before final handoff",
            "Source files + ready-to-publish exports handed off",
          ],
      resolvesItemIds: acceptanceIssues.map((item) => item.id),
      whyItMatters:
        "An explicit Definition of Done prevents disputes at final handoff.",
    });
  }

  const designSmells = unresolvedByCategory("constraint").filter(
    (item) => item.debtTier === 3,
  );
  if (designSmells.length > 0) {
    questions.push({
      id: "q-design",
      tier: "design",
      question: isWebProject
        ? "Do you have 1–2 reference websites or brand guidelines that define the visual feel you want?"
        : "Do you have 1–2 reference examples or brand guidelines that define the style you want?",
      quickOptions: [
        "Yes — I will share reference URLs and brand colors",
        "Editorial light theme with neutral palette",
        "Propose 2 visual directions during design phase",
      ],
      resolvesItemIds: designSmells.map((item) => item.id),
      whyItMatters:
        "Concrete visual references replace subjective adjectives like 'modern' or 'simple'.",
    });
  }

  return questions.slice(0, 5);
}

/**
 * Deterministic Offline Fallback Engine.
 * Produces a schema-valid, zero-fabrication BriefAnalysisResponse using Gate 1
 * (PII masking, smell linting, injection detection) + rule extraction + Gate 3
 * (citation verification, sentinel brief lock, decision debt scoring).
 */
export function runDeterministicFallback(
  input: DeterministicFallbackInput | string,
): BriefAnalysisResponse {
  const { turns, previousItems, fallbackNotice } = normalizeInputTurns(input);

  const allSmells: LintSmell[] = [];
  const smellTurnById = new Map<string, number>();
  const cleanSegments: CleanSegment[] = [];
  let injectionDetected = false;

  for (const turn of turns) {
    const injectionSpans = findInjectionSpans(turn.rawText);
    if (injectionSpans.length > 0 || detectInjectionSignals(turn.rawText).flagged) {
      injectionDetected = true;
    }

    const segments = extractCleanSegments(turn, injectionSpans);
    cleanSegments.push(...segments);

    const turnSmells = lintRequirementsSmells(turn.rawText);
    for (const smell of turnSmells) {
      const scopedId =
        turns.length > 1
          ? `turn-${turn.turnNumber}-${smell.id}`
          : smell.id;
      smellTurnById.set(scopedId, turn.turnNumber);
      allSmells.push({
        ...smell,
        id: scopedId,
      });
    }
  }

  const rawItems: EvidenceItem[] = [];
  let itemSeq = 1;
  const nextId = (slug: string) => `item-${itemSeq++}-${slug}`;

  // 1. Primary Deliverable (prefer Turn 1 / earliest mention so follow-up phrases like "custom site" do not overwrite it)
  const webDeliverableMatch = findFirstMatch(
    cleanSegments,
    WEB_APP_DELIVERABLE_PATTERN,
    false,
  );
  const nonWebDeliverableMatch = webDeliverableMatch
    ? null
    : findFirstMatch(cleanSegments, GENERAL_CREATIVE_DELIVERABLE_PATTERN, false);
  const deliverableMatch = webDeliverableMatch ?? nonWebDeliverableMatch;
  const isWebOrAppProject = nonWebDeliverableMatch === null;
  if (deliverableMatch) {
    rawItems.push({
      id: nextId("deliverable"),
      title: "Primary project deliverable",
      category: "deliverable",
      status: "confirmed",
      turnNumber: deliverableMatch.turnNumber,
      summary: `Client requested: ${deliverableMatch.quote}.`,
      sourceQuote: deliverableMatch.quote,
      startOffset: deliverableMatch.startOffset,
      endOffset: deliverableMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else {
    rawItems.push({
      id: nextId("deliverable"),
      title: "Primary project deliverable",
      category: "deliverable",
      status: "missing",
      turnNumber: turns[turns.length - 1]?.turnNumber ?? 0,
      summary: "No concrete deliverable type was clearly identified.",
      sourceQuote: null,
      startOffset: null,
      endOffset: null,
      verifiedExactMatch: false,
      entailmentVerdict: "not_applicable",
      isImplicit: true,
      riskReason: "Cannot scope effort without knowing what is being built.",
      debtTier: 1,
      earsCriterion: null,
    });
  }

  // 2. Features & Heavy-System Detection (respecting later-turn explicit exclusions and hedged clauses!)
  const exclusionMatches = findAllMatches(cleanSegments, EXCLUSION_PATTERN);
  const matchedHeavyFeatures: TextMatch[] = [];
  const matchedFeatureItems: EvidenceItem[] = [];
  const turnTextByNumber = new Map(turns.map((t) => [t.turnNumber, t.rawText]));

  const featureKeywords = (title: string): string[] =>
    title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length >= 4 && !["full", "weekly", "system", "flow", "delivery"].includes(word));

  for (const featureDef of FEATURE_PATTERNS) {
    const match = findFirstMatch(cleanSegments, featureDef.pattern);
    if (!match) continue;

    // Skip features mentioned inside tentative/hedged clauses (e.g., "maybe online ordering later", "if feasible")
    const turnText = turnTextByNumber.get(match.turnNumber) ?? "";
    if (isInsideHedgedClause(turnText, match.startOffset, match.endOffset)) {
      continue;
    }

    // If a same-or-later turn explicitly excluded this feature (and no even-later turn re-requested it), drop it from confirmed features
    const keywords = featureKeywords(featureDef.title);
    const supersededByExclusion = exclusionMatches.some(
      (excl) =>
        excl.turnNumber >= match.turnNumber &&
        !(
          excl.turnNumber === match.turnNumber &&
          excl.startOffset <= match.startOffset &&
          excl.endOffset >= match.endOffset
        ) &&
        keywords.some((kw) => excl.quote.toLowerCase().includes(kw)),
    );
    const insideExclusionPhrase = exclusionMatches.some(
      (excl) =>
        excl.turnNumber === match.turnNumber &&
        match.startOffset >= excl.startOffset &&
        match.endOffset <= excl.endOffset,
    );

    if (supersededByExclusion || insideExclusionPhrase) {
      continue;
    }

    if (featureDef.heavySystem) {
      matchedHeavyFeatures.push(match);
    }

    const item: EvidenceItem = {
      id: nextId("feature"),
      title: featureDef.title,
      category: "feature",
      status: "confirmed",
      turnNumber: match.turnNumber,
      summary: `Explicitly requested feature: ${match.quote}.`,
      sourceQuote: match.quote,
      startOffset: match.startOffset,
      endOffset: match.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: featureDef.ears(match.quote),
    };
    matchedFeatureItems.push(item);
    rawItems.push(item);
  }

  // 2b. Booking Workflow Clarification Check (when "appointment booking" is requested without specifying embed vs form vs custom)
  const hasAppointmentBooking = matchedFeatureItems.some((item) =>
    item.title.toLowerCase().includes("appointment booking"),
  );
  const bookingWorkflowMatch = findFirstMatch(
    cleanSegments,
    BOOKING_WORKFLOW_PATTERN,
  );
  if (hasAppointmentBooking && !bookingWorkflowMatch) {
    const bookingItem = matchedFeatureItems.find((item) =>
      item.title.toLowerCase().includes("appointment booking"),
    )!;
    rawItems.push({
      id: nextId("booking-workflow"),
      title: "Appointment booking workflow",
      category: "feature",
      status: "unclear",
      turnNumber: bookingItem.turnNumber,
      summary:
        "Booking mechanism (Calendly embed, simple inquiry form, or custom calendar/payments) is not yet specified.",
      sourceQuote: bookingItem.sourceQuote,
      startOffset: bookingItem.startOffset,
      endOffset: bookingItem.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "partially_supported",
      isImplicit: false,
      riskReason:
        "Booking complexity ranges from a 15-minute Calendly embed to a custom scheduling system.",
      debtTier: 2,
      earsCriterion: null,
    });
  } else if (hasAppointmentBooking && bookingWorkflowMatch) {
    const alreadyMatchedWorkflow = matchedFeatureItems.some((item) =>
      item.title.toLowerCase().includes("booking workflow"),
    );
    if (!alreadyMatchedWorkflow) {
      rawItems.push({
        id: nextId("booking-workflow"),
        title: "Appointment booking workflow",
        category: "feature",
        status: "confirmed",
        turnNumber: bookingWorkflowMatch.turnNumber,
        summary: `Booking workflow confirmed: ${bookingWorkflowMatch.quote}.`,
        sourceQuote: bookingWorkflowMatch.quote,
        startOffset: bookingWorkflowMatch.startOffset,
        endOffset: bookingWorkflowMatch.endOffset,
        verifiedExactMatch: false,
        entailmentVerdict: "supported",
        isImplicit: false,
        riskReason: null,
        debtTier: null,
        earsCriterion: `WHEN a visitor requests an appointment, THE SYSTEM SHALL handle it via ${bookingWorkflowMatch.quote}.`,
      });
    }
  }

  // 3. Scope Size & Contradiction Detection (respecting explicit later-turn scope conflict resolutions & non-web domains!)
  const scopeResolutionMatch = findFirstMatch(
    cleanSegments,
    SCOPE_RESOLUTION_PATTERN,
  );
  const scopeMatch = isWebOrAppProject
    ? findFirstMatch(cleanSegments, SCOPE_SIZE_PATTERN)
    : findFirstMatch(cleanSegments, NON_WEB_SCOPE_PATTERN);
  const openListSmell = allSmells.find((smell) => smell.category === "open_list");
  const isOnePageClaim =
    scopeResolutionMatch === null &&
    scopeMatch !== null &&
    /\b1\s*[- ]?\s*page\b/i.test(scopeMatch.quote);

  const urgentShortDeadline = findFirstMatch(
    cleanSegments,
    RELATIVE_WEEKDAY_DEADLINE_PATTERN,
  );
  const preliminaryBudgetMatch = findFirstMatch(
    cleanSegments,
    BUDGET_AMOUNT_PATTERN,
  );
  const preliminaryDateMatch =
    findFirstMatch(cleanSegments, EXPLICIT_DEADLINE_DATE_PATTERN) ??
    findFirstMatch(cleanSegments, CONCRETE_DATE_PATTERN);

  const isMicroBudgetForComplexSystem = (() => {
    if (!preliminaryBudgetMatch) return false;
    const raw = preliminaryBudgetMatch.quote.toLowerCase();
    if (/(?:k|m|lakh|lac|crore|thousand|million|\+)/i.test(raw)) return false;
    const numMatch = raw.match(/\d[\d,]*/);
    if (!numMatch) return false;
    const amount = Number(numMatch[0].replace(/,/g, ""));
    return Number.isFinite(amount) && amount > 0 && amount <= 500;
  })();

  const urgentDeadlineStillActive =
    urgentShortDeadline !== null &&
    (preliminaryDateMatch === null ||
      preliminaryDateMatch.turnNumber <= urgentShortDeadline.turnNumber);

  const hasScopeContradiction =
    scopeResolutionMatch === null &&
    ((isOnePageClaim && matchedHeavyFeatures.length >= 3) ||
      (matchedHeavyFeatures.length >= 3 &&
        (urgentDeadlineStillActive || isMicroBudgetForComplexSystem)));

  const resolvedScopeMatch =
    scopeResolutionMatch && scopeMatch
      ? scopeMatch.turnNumber > scopeResolutionMatch.turnNumber
        ? scopeMatch
        : scopeResolutionMatch
      : (scopeResolutionMatch ?? scopeMatch);

  if (
    hasScopeContradiction &&
    (scopeMatch || urgentShortDeadline || preliminaryBudgetMatch)
  ) {
    const anchor = scopeMatch ?? urgentShortDeadline ?? preliminaryBudgetMatch!;
    rawItems.push({
      id: nextId("scope-conflict"),
      title: isOnePageClaim
        ? "Scope contradiction (1-page vs. multi-system requirements)"
        : "Scope contradiction (complex multi-system build vs. budget/timeline)",
      category: "scope",
      status: "conflict",
      turnNumber: anchor.turnNumber,
      summary: `Client requested "${anchor.quote}" alongside ${matchedHeavyFeatures.length} complex engineering subsystems.`,
      sourceQuote: anchor.quote,
      startOffset: anchor.startOffset,
      endOffset: anchor.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "partially_supported",
      isImplicit: false,
      riskReason:
        "The requested multi-system architecture conflicts directly with the stated scope size, budget, or rapid turnaround.",
      debtTier: 1,
      earsCriterion: null,
    });
  } else if (resolvedScopeMatch) {
    rawItems.push({
      id: nextId("scope"),
      title: isWebOrAppProject
        ? "Deliverable scope / size"
        : "Deliverable scope / format",
      category: "scope",
      status: "confirmed",
      turnNumber: resolvedScopeMatch.turnNumber,
      summary: `Explicit scope confirmed: ${resolvedScopeMatch.quote}.`,
      sourceQuote: resolvedScopeMatch.quote,
      startOffset: resolvedScopeMatch.startOffset,
      endOffset: resolvedScopeMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else {
    rawItems.push({
      id: nextId("scope"),
      title: "Deliverable scope / size",
      category: "scope",
      status: "missing",
      turnNumber: turns[turns.length - 1]?.turnNumber ?? 0,
      summary: isWebOrAppProject
        ? "No explicit page count or module boundary was stated."
        : "No explicit deliverable quantity, length, or output format boundary was stated.",
      sourceQuote: null,
      startOffset: null,
      endOffset: null,
      verifiedExactMatch: false,
      entailmentVerdict: "not_applicable",
      isImplicit: true,
      riskReason: isWebOrAppProject
        ? "Unbounded scope size blocks accurate estimation."
        : "Unbounded deliverable size or format blocks accurate estimation.",
      debtTier: 1,
      earsCriterion: null,
    });
  }

  // 3b. Direct Technical Architecture Contradiction (100% offline / zero internet vs. immediate live real-time sync)
  const offlineOnlyMatch = findFirstMatch(cleanSegments, OFFLINE_ONLY_PATTERN);
  const realtimeSyncMatch = findFirstMatch(cleanSegments, REALTIME_SYNC_PATTERN);
  if (offlineOnlyMatch && realtimeSyncMatch) {
    rawItems.push({
      id: nextId("technical-conflict"),
      title: "Technical contradiction (100% offline vs. live real-time sync)",
      category: "constraint",
      status: "conflict",
      turnNumber: realtimeSyncMatch.turnNumber,
      summary: `Client requested "${offlineOnlyMatch.quote}" alongside "${realtimeSyncMatch.quote}", which cannot both hold simultaneously without network connectivity.`,
      sourceQuote: realtimeSyncMatch.quote,
      startOffset: realtimeSyncMatch.startOffset,
      endOffset: realtimeSyncMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "partially_supported",
      isImplicit: false,
      riskReason:
        "Strict zero-internet offline operation directly contradicts live real-time synchronization across multiple devices.",
      debtTier: 1,
      earsCriterion: null,
    });
  }

  // 3c. Mid-Thread Scope Creep Contradiction (earlier turn static/no-backend/no-login constraint vs. later turn authenticated backend workflows)
  if (turns.length >= 2) {
    const earlierStaticConstraint = findFirstMatch(
      cleanSegments.filter((seg) => seg.turnNumber < (turns[turns.length - 1]?.turnNumber ?? 2)),
      STATIC_NO_BACKEND_PATTERN,
      false,
    );
    const laterHeavyFeatures = matchedHeavyFeatures.filter(
      (feat) =>
        earlierStaticConstraint !== null &&
        feat.turnNumber > earlierStaticConstraint.turnNumber,
    );
    const sameBudgetCreepMatch = findFirstMatch(
      cleanSegments.filter((seg) => seg.turnNumber > 1),
      SAME_BUDGET_CREEP_PATTERN,
    );

    if (
      earlierStaticConstraint &&
      (laterHeavyFeatures.length > 0 || sameBudgetCreepMatch)
    ) {
      const anchor = laterHeavyFeatures[0] ?? sameBudgetCreepMatch!;
      rawItems.push({
        id: nextId("mid-thread-conflict"),
        title: "Mid-thread scope contradiction (static/no-login vs. added backend features)",
        category: "scope",
        status: "conflict",
        turnNumber: anchor.turnNumber,
        summary: `Turn ${anchor.turnNumber} requested "${anchor.quote}", contradicting Turn ${earlierStaticConstraint.turnNumber}'s "${earlierStaticConstraint.quote}"${sameBudgetCreepMatch ? ` while keeping "${sameBudgetCreepMatch.quote}"` : ""}.`,
        sourceQuote: anchor.quote,
        startOffset: anchor.startOffset,
        endOffset: anchor.endOffset,
        verifiedExactMatch: false,
        entailmentVerdict: "partially_supported",
        isImplicit: false,
        riskReason:
          "Adding authenticated backend workflows (dashboard, login, file uploads) directly conflicts with the earlier static/no-backend scope and original budget.",
        debtTier: 1,
        earsCriterion: null,
      });
    }
  }

  // Only flag open-ended list ("etc.") if not superseded by an explicit scope resolution on a newer turn
  const openListTurn = openListSmell
    ? (smellTurnById.get(openListSmell.id) ?? 1)
    : 0;
  const openListSuperseded =
    resolvedScopeMatch !== null &&
    resolvedScopeMatch.turnNumber > openListTurn;

  if (openListSmell && !openListSuperseded) {
    rawItems.push({
      id: nextId("open-list"),
      title: `Open-ended scope list ("${openListSmell.phrase}")`,
      category: "scope",
      status: "unclear",
      turnNumber: openListTurn,
      summary: `Client ended requirements with "${openListSmell.phrase}", leaving additional features unspecified.`,
      sourceQuote: openListSmell.phrase,
      startOffset: openListSmell.startOffset,
      endOffset: openListSmell.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "partially_supported",
      isImplicit: false,
      riskReason: openListSmell.reason,
      debtTier: 1,
      earsCriterion: null,
    });
  }

  // Pre-detect responsibility clause so content-handoff dates ("supply copy by July 10") are never mistaken for project launch dates
  const responsibilityMatch = findFirstMatch(cleanSegments, RESPONSIBILITY_PATTERN);

  // 4. Timeline / Target Deadline
  const explicitDeadlineMatch = findFirstMatch(
    cleanSegments,
    EXPLICIT_DEADLINE_DATE_PATTERN,
  );
  const fallbackDateCandidates = findAllMatches(
    cleanSegments,
    CONCRETE_DATE_PATTERN,
  ).filter((candidate) => {
    if (!responsibilityMatch) return true;
    const insideResponsibilityClause =
      candidate.turnNumber === responsibilityMatch.turnNumber &&
      candidate.startOffset >= responsibilityMatch.startOffset &&
      candidate.endOffset <= responsibilityMatch.endOffset;
    return !insideResponsibilityClause;
  });
  const concreteDateMatch =
    explicitDeadlineMatch ??
    fallbackDateCandidates[fallbackDateCandidates.length - 1] ??
    null;
  const weekdayDeadlineMatch = findFirstMatch(
    cleanSegments,
    RELATIVE_WEEKDAY_DEADLINE_PATTERN,
  );
  const vagueTimeSmell = allSmells.find(
    (smell) => smell.category === "vague_timeframe",
  );

  if (concreteDateMatch) {
    rawItems.push({
      id: nextId("timeline"),
      title: "Target launch date",
      category: "timeline",
      status: "confirmed",
      turnNumber: concreteDateMatch.turnNumber,
      summary: `Concrete target timeline stated: ${concreteDateMatch.quote}.`,
      sourceQuote: concreteDateMatch.quote,
      startOffset: concreteDateMatch.startOffset,
      endOffset: concreteDateMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else if (weekdayDeadlineMatch) {
    rawItems.push({
      id: nextId("timeline"),
      title: "Target launch deadline",
      category: "timeline",
      status: hasScopeContradiction ? "conflict" : "unclear",
      turnNumber: weekdayDeadlineMatch.turnNumber,
      summary: `Short relative deadline stated: "${weekdayDeadlineMatch.quote}".`,
      sourceQuote: weekdayDeadlineMatch.quote,
      startOffset: weekdayDeadlineMatch.startOffset,
      endOffset: weekdayDeadlineMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "partially_supported",
      isImplicit: false,
      riskReason: hasScopeContradiction
        ? "Short weekday deadline conflicts with multi-system feature scope."
        : "Relative weekday deadline lacks an explicit calendar date and timezone.",
      debtTier: 1,
      earsCriterion: null,
    });
  } else if (vagueTimeSmell) {
    rawItems.push({
      id: nextId("timeline"),
      title: "Target launch date",
      category: "timeline",
      status: "unclear",
      turnNumber: smellTurnById.get(vagueTimeSmell.id) ?? 1,
      summary: `Only a vague timeframe ("${vagueTimeSmell.phrase}") was mentioned.`,
      sourceQuote: vagueTimeSmell.phrase,
      startOffset: vagueTimeSmell.startOffset,
      endOffset: vagueTimeSmell.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "partially_supported",
      isImplicit: false,
      riskReason: vagueTimeSmell.reason,
      debtTier: 1,
      earsCriterion: null,
    });
  } else {
    rawItems.push({
      id: nextId("timeline"),
      title: "Target launch date",
      category: "timeline",
      status: "missing",
      turnNumber: turns[turns.length - 1]?.turnNumber ?? 0,
      summary: "No launch date or timeline constraint was provided.",
      sourceQuote: null,
      startOffset: null,
      endOffset: null,
      verifiedExactMatch: false,
      entailmentVerdict: "not_applicable",
      isImplicit: true,
      riskReason: "Cannot plan delivery milestones without a target launch date.",
      debtTier: 1,
      earsCriterion: null,
    });
  }

  // 5. Budget Constraint (strictly from untainted cleanSegments!)
  const budgetMatch = findFirstMatch(cleanSegments, BUDGET_AMOUNT_PATTERN);
  const vagueBudgetSmell = allSmells.find((smell) => {
    const p = smell.phrase.toLowerCase();
    return (
      p === "cheap" ||
      p === "tight budget" ||
      p === "reasonable" ||
      p === "affordable" ||
      /^around\s+\d/.test(p)
    );
  });

  if (budgetMatch) {
    rawItems.push({
      id: nextId("budget"),
      title: "Budget constraint",
      category: "budget",
      status: "confirmed",
      turnNumber: budgetMatch.turnNumber,
      summary: `Client stated budget constraint: ${budgetMatch.quote}.`,
      sourceQuote: budgetMatch.quote,
      startOffset: budgetMatch.startOffset,
      endOffset: budgetMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else if (vagueBudgetSmell) {
    rawItems.push({
      id: nextId("budget"),
      title: "Budget constraint",
      category: "budget",
      status: hasScopeContradiction ? "conflict" : "unclear",
      turnNumber: smellTurnById.get(vagueBudgetSmell.id) ?? 1,
      summary: `Client stated an approximate or subjective budget ("${vagueBudgetSmell.phrase}") without a confirmed fixed currency range.`,
      sourceQuote: vagueBudgetSmell.phrase,
      startOffset: vagueBudgetSmell.startOffset,
      endOffset: vagueBudgetSmell.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "partially_supported",
      isImplicit: false,
      riskReason: `"${vagueBudgetSmell.phrase}" is approximate/subjective and requires an explicit currency and fixed range before quoting.`,
      debtTier: 1,
      earsCriterion: null,
    });
  } else {
    rawItems.push({
      id: nextId("budget"),
      title: "Budget constraint",
      category: "budget",
      status: "missing",
      turnNumber: turns[turns.length - 1]?.turnNumber ?? 0,
      summary: injectionDetected
        ? "No legitimate budget constraint was stated outside quarantined injection text."
        : "No budget range or spending cap was stated by the client.",
      sourceQuote: null,
      startOffset: null,
      endOffset: null,
      verifiedExactMatch: false,
      entailmentVerdict: "not_applicable",
      isImplicit: true,
      riskReason: "Budget range is required before quoting or selecting technical architecture.",
      debtTier: 1,
      earsCriterion: null,
    });
  }

  // 6. Content & Asset Responsibility (already located above for launch-date disambiguation)
  if (responsibilityMatch) {
    rawItems.push({
      id: nextId("responsibility"),
      title: "Content and asset owner",
      category: "responsibility",
      status: "confirmed",
      turnNumber: responsibilityMatch.turnNumber,
      summary: responsibilityMatch.quote,
      sourceQuote: responsibilityMatch.quote,
      startOffset: responsibilityMatch.startOffset,
      endOffset: responsibilityMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else {
    rawItems.push({
      id: nextId("responsibility"),
      title: "Content and asset owner",
      category: "responsibility",
      status: "missing",
      turnNumber: turns[turns.length - 1]?.turnNumber ?? 0,
      summary: "Client did not specify who supplies copy, logos, and media assets.",
      sourceQuote: null,
      startOffset: null,
      endOffset: null,
      verifiedExactMatch: false,
      entailmentVerdict: "not_applicable",
      isImplicit: true,
      riskReason: "Missing content ownership causes implementation stalls.",
      debtTier: 2,
      earsCriterion: null,
    });
  }

  // 7. Definition of Done / Acceptance Criteria
  const acceptanceMatch = findFirstMatch(cleanSegments, ACCEPTANCE_PATTERN);
  if (acceptanceMatch) {
    rawItems.push({
      id: nextId("acceptance"),
      title: "Definition of Done",
      category: "acceptance",
      status: "confirmed",
      turnNumber: acceptanceMatch.turnNumber,
      summary: acceptanceMatch.quote,
      sourceQuote: acceptanceMatch.quote,
      startOffset: acceptanceMatch.startOffset,
      endOffset: acceptanceMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: `WHEN final release verification runs, THE SYSTEM SHALL satisfy: ${acceptanceMatch.quote}.`,
    });
  } else {
    rawItems.push({
      id: nextId("acceptance"),
      title: "Definition of Done",
      category: "acceptance",
      status: "missing",
      turnNumber: turns[turns.length - 1]?.turnNumber ?? 0,
      summary: "No explicit acceptance criteria or handoff checklist was defined.",
      sourceQuote: null,
      startOffset: null,
      endOffset: null,
      verifiedExactMatch: false,
      entailmentVerdict: "not_applicable",
      isImplicit: true,
      riskReason: "Launch sign-off criteria must be agreed before development finishes.",
      debtTier: 2,
      earsCriterion: null,
    });
  }

  // 8. Explicit Technical / Hosting Constraints
  const confirmedConstraintQuotes: string[] = [];
  for (const constraintDef of TECH_CONSTRAINT_PATTERNS) {
    const match = findFirstMatch(cleanSegments, constraintDef.pattern);
    if (!match) continue;
    confirmedConstraintQuotes.push(match.quote);
    rawItems.push({
      id: nextId("constraint"),
      title: constraintDef.title,
      category: "constraint",
      status: "confirmed",
      turnNumber: match.turnNumber,
      summary: `Explicit technical constraint: ${match.quote}.`,
      sourceQuote: match.quote,
      startOffset: match.startOffset,
      endOffset: match.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  }

  // 9. Explicit Out-of-Scope Exclusions (already scanned above to drop superseded features)
  for (const exclusion of exclusionMatches) {
    rawItems.push({
      id: nextId("excluded"),
      title: "Out-of-scope exclusion",
      category: "scope",
      status: "excluded",
      turnNumber: exclusion.turnNumber,
      summary: exclusion.quote,
      sourceQuote: exclusion.quote,
      startOffset: exclusion.startOffset,
      endOffset: exclusion.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  }

  // 10. Subjective Design / Style Smells vs Confirmed Design Direction
  const designSmells = allSmells.filter((smell) => {
    const p = smell.phrase.toLowerCase();
    return (
      smell.category === "subjective_adjective" &&
      p !== "cheap" &&
      p !== "fast" &&
      p !== "tight budget" &&
      p !== "reasonable" &&
      p !== "affordable" &&
      p !== "approx" &&
      p !== "approx." &&
      p !== "approximately" &&
      p !== "roughly" &&
      !/^around\s+\d/.test(p)
    );
  });
  const designDirectionMatch = findFirstMatch(
    cleanSegments,
    DESIGN_DIRECTION_PATTERN,
  );
  if (designDirectionMatch) {
    confirmedConstraintQuotes.push(designDirectionMatch.quote);
    rawItems.push({
      id: nextId("design-direction"),
      title: "Visual style & design direction",
      category: "constraint",
      status: "confirmed",
      turnNumber: designDirectionMatch.turnNumber,
      summary: `Client specified visual direction: ${designDirectionMatch.quote}.`,
      sourceQuote: designDirectionMatch.quote,
      startOffset: designDirectionMatch.startOffset,
      endOffset: designDirectionMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else if (designSmells.length > 0) {
    const firstDesignSmell = designSmells[0]!;
    const phrases = Array.from(new Set(designSmells.map((s) => s.phrase)));
    rawItems.push({
      id: nextId("design-smell"),
      title: `Visual style (${phrases.map((p) => `"${p}"`).join(", ")})`,
      category: "constraint",
      status: "unclear",
      turnNumber: smellTurnById.get(firstDesignSmell.id) ?? 1,
      summary: `Subjective aesthetic words (${phrases.join(", ")}) need reference links or concrete UI criteria.`,
      sourceQuote: firstDesignSmell.phrase,
      startOffset: firstDesignSmell.startOffset,
      endOffset: firstDesignSmell.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "partially_supported",
      isImplicit: false,
      riskReason: firstDesignSmell.reason,
      debtTier: 3,
      earsCriterion: null,
    });
  }

  // 11. Escape Clauses, Weak Imperatives & Unachievable Absolutes (surface as Tier 2 unclear items so hedged/unverifiable promises never pass silently)
  const obligationSmells = allSmells.filter(
    (smell) =>
      smell.category === "escape_clause" ||
      smell.category === "weak_imperative" ||
      smell.category === "absolute",
  );
  if (obligationSmells.length > 0) {
    const firstObligation = obligationSmells[0]!;
    const phrases = Array.from(new Set(obligationSmells.map((s) => s.phrase)));
    const hasAbsolute = obligationSmells.some((s) => s.category === "absolute");
    rawItems.push({
      id: nextId("obligation-smell"),
      title: hasAbsolute
        ? `Unverifiable absolutes & hedged wording (${phrases.map((p) => `"${p}"`).join(", ")})`
        : `Hedged / tentative wording (${phrases.map((p) => `"${p}"`).join(", ")})`,
      category: "constraint",
      status: "unclear",
      turnNumber: smellTurnById.get(firstObligation.id) ?? 1,
      summary: `Tentative or absolute terms (${phrases.join(", ")}) need explicit must-have vs. SLA confirmation.`,
      sourceQuote: firstObligation.phrase,
      startOffset: firstObligation.startOffset,
      endOffset: firstObligation.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "partially_supported",
      isImplicit: false,
      riskReason: firstObligation.reason,
      debtTier: 2,
      earsCriterion: null,
    });
  }

  // Run Gate 3 VERITYGATE across all extracted items
  const verification = verifyExtractionAgainstSource(
    rawItems,
    turns,
    injectionDetected,
  );

  // Run shared deterministic same-turn contradiction guard (conflicting deadlines / conflicting budgets)
  const initialQuestions = buildQuestions(
    verification.verifiedItems,
    isWebOrAppProject,
  );
  const guarded = applySameTurnContradictionGuard(
    turns,
    verification.verifiedItems,
    initialQuestions,
  );
  const finalItems = guarded.items;

  // Assemble candidate DraftBrief and lock unbacked fields via Gate 3 sanitizeDraftBrief
  const confirmedFeatureQuotes = matchedFeatureItems
    .filter((item) =>
      finalItems.some(
        (verified) =>
          verified.id === item.id &&
          verified.status === "confirmed" &&
          verified.verifiedExactMatch,
      ),
    )
    .map((item) => item.sourceQuote ?? "")
    .filter(Boolean);

  const candidateBrief: DraftBrief = {
    projectType: deliverableMatch?.quote ?? TO_BE_CONFIRMED,
    projectGoal: deliverableMatch
      ? confirmedFeatureQuotes.length > 0
        ? `${deliverableMatch.quote} (${confirmedFeatureQuotes.join(", ")})`
        : deliverableMatch.quote
      : TO_BE_CONFIRMED,
    targetDeadline: concreteDateMatch?.quote ?? TO_BE_CONFIRMED,
    pageOrScopeSize:
      !hasScopeContradiction && resolvedScopeMatch
        ? resolvedScopeMatch.quote
        : TO_BE_CONFIRMED,
    contentOwner: responsibilityMatch?.quote ?? TO_BE_CONFIRMED,
    budgetConstraint: budgetMatch?.quote ?? TO_BE_CONFIRMED,
    definitionOfDone: acceptanceMatch?.quote ?? TO_BE_CONFIRMED,
    confirmedConstraints: confirmedConstraintQuotes,
    outOfScopeExclusions: exclusionMatches.map((entry) => entry.quote),
  };

  const draftBrief = sanitizeDraftBrief(candidateBrief, finalItems);

  const latestTurnNumber = turns[turns.length - 1]?.turnNumber ?? 1;
  const decisionDebt = calculateDecisionDebt(finalItems);
  const checklist = buildChecklist(finalItems, isWebOrAppProject);
  const questions = guarded.questions;
  const stateTransitions = computeStateTransitions(
    previousItems,
    finalItems,
    latestTurnNumber,
  );

  const response: BriefAnalysisResponse = {
    turns,
    lintSmells: allSmells,
    items: finalItems,
    draftBrief,
    checklist,
    questions,
    decisionDebt,
    auditMetrics: {
      ...verification.auditMetrics,
      totalConfirmed: finalItems.filter((i) => i.status === "confirmed").length,
      verifiedQuotes: finalItems.filter((i) => i.verifiedExactMatch).length,
    },
    stateTransitions,
    mode: "deterministic_fallback",
    fallbackNotice,
  };

  return BriefAnalysisResponseSchema.parse(response);
}
