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
  hasConcreteCalendarDate,
  isSubjectlessExclusionFragment,
  normalizeExclusionKey,
  sanitizeDraftBrief,
  stripBriefLabelPrefix,
  verifyExtractionAgainstSource,
} from "@/lib/citationVerifier";
import {
  applySameTurnContradictionGuard,
  isNegatedOrSupersededMention,
} from "@/lib/contradictionGuard";
import { enforceBriefInvariants } from "@/lib/enforceInvariants";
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

export interface QuestionHistoryEntry {
  turnNumber: number;
  questions: readonly ClientQuestion[];
}

export interface DeterministicFallbackInput {
  turns: readonly RawTurnInput[];
  previousItems?: readonly EvidenceItem[];
  previousQuestions?: readonly ClientQuestion[];
  questionHistory?: readonly QuestionHistoryEntry[];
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
  `\\b(?:${NUMBER_WORD_EXPR}(?:\\s*(?:[-–—]|to)\\s*${NUMBER_WORD_EXPR})?[- ]page\\s+)?(?:marketing\\s+|clinic\\s+|business\\s+|company\\s+|consulting\\s+|e-?commerce\\s+|portfolio\\s+|saas\\s+|web\\s+)?(?:landing\\s+page|website|web\\s+app(?:lication)?|mobile\\s+app|portfolio\\s+site|site|portal|dashboard|platform|online\\s+store|product\\s+catalog|an\\s+app)\\b(?:\\s*\\([^)]+\\))?(?:\\s+for\\s+(?:[^.,;!\\n—–(]|\\.(?=\\S))+)?(?:\\s*\\([^)]+\\))?`,
  "i",
);

const GENERAL_CREATIVE_DELIVERABLE_PATTERN =
  /\b(?:\d+[- ]second\s+)?(?:promotional\s+video|promo\s+video|explainer\s+video|brand\s+video|video|brand\s+identity|brand\s+guidelines|logo\s+design|logo|pitch\s+deck|slide\s+deck|brochure|flyer|podcast|copywriting|photoshoot)\b(?:\s+for\s+(?:[^.,;!\n]|\.(?=\S))+)?/i;

const SCOPE_SIZE_PATTERN = new RegExp(
  `\\b(?:single\\s+landing\\s+page\\s*\\(1\\s+page\\)|${NUMBER_WORD_EXPR}(?:\\s*(?:[-–—]|to)\\s*${NUMBER_WORD_EXPR})?\\s*[- ]?\\s*(?:(?:core|main|static|custom|marketing|landing|key)\\s+){0,3}(?:pages?|screens?|views?|modules?|sections?)(?:\\s+(?:marketing\\s+|landing\\s+)?(?:website|site|app|portal|page))?(?:\\s*\\([^)]+\\))?)`,
  "i",
);

const NON_WEB_SCOPE_PATTERN =
  /\b(?:\d+[- ]?(?:second|sec|minute|min)s?\b(?:\s+(?:vertical|horizontal|square|reel|promotional|promo)?\s*(?:video|format|cut|spot))?|(?:vertical|horizontal|landscape|square)\s+format|\d+\s+(?:(?:brand|design|visual|creative|final|core|key|marketing)\s+)?(?:slides?|videos?|reels?|concepts?|posters?|articles?|deliverables?|assets?))\b/i;

const SCOPE_RESOLUTION_PATTERN =
  /(?:(?<!\b(?:of|from)[\s-])(?<!\bnot\s+in\s+)\bscope\s*:\s*(?:full\s+platform|mvp\s+only|lean\s+landing\s+page|(?:[^.!?\n]|\.(?=\S))+)|\b(?:1-page\s+landing\s+page\s+now,\s+portal\s*&\s*e-?commerce\s+in\s+phase\s+2|full\s+(?:multi-module\s+)?platform(?:\s+with\s+(?:[^.!?\n]|\.(?=\S))+)?|core\s+booking\s*\+\s*landing\s+page\s+mvp\s+only|start\s+with\s+(?:an?\s+)?(?:lean\s+|1-page\s+|single\s+|core\s+)?(?:landing\s+page|mvp)(?:[^.!?\n]|\.(?=\S))*|phase\s+1\s+(?:scope\s*(?:is|:)|is|will\s+be)\s*(?:[^.!?\n]|\.(?=\S))+))/i;

const MONTH_EXPR =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

const SINGLE_DATE_EXPR = `(?:\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_EXPR}(?:,?\\s*\\d{4})?\\b|\\b${MONTH_EXPR}\\s+\\d{1,2}(?:st|nd|rd|th)?(?!\\d)(?:,\\s*\\d{4})?\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}\\/\\d{1,2}\\/\\d{4}\\b|\\bQ[1-4]\\s+\\d{4}\\b|\\b(?:in|within)\\s+\\d+(?:\\s*(?:[-–—]|to)\\s*\\d+)?\\s+(?:weeks?|months?|days?)(?:\\s*\\([^)]+\\))?|\\bflexible\\s*(?:\\/\\s*next\\s+quarter|once\\s+scope\\s+is\\s+finalized))`;

const EXPLICIT_DEADLINE_DATE_PATTERN = new RegExp(
  `\\b(?:(?:actually\\s+)?(?:push|move|shift|reschedule)\\s+(?:the\\s+)?(?:final\\s+)?(?:launch|delivery|deadline|go[- ]live)\\s+to|target\\s+launch(?:\\s+date)?|launch(?:\\s+date)?|deadline|due|go[- ]live|live\\s+by|aim\\s+for|deliver(?:y|ed)?|lock(?:ing)?(?:\\s+in)?)\\s*(?:is|by|on|before|:)?\\s*${SINGLE_DATE_EXPR}`,
  "i",
);

const CONCRETE_DATE_PATTERN = new RegExp(SINGLE_DATE_EXPR, "i");

const RELATIVE_WEEKDAY_DEADLINE_PATTERN =
  /\bby\s+(?:this\s+|next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|end\s+of\s+(?:the\s+)?week|eow)\b/i;

const BUDGET_UNIT_EXPR =
  "(?:\\s?(?:k|m|lakhs?|lacs?|crores?|cr|thousand|million)\\b)?";

const BUDGET_AMOUNT_PATTERN = new RegExp(
  `(?:(?:budget(?:\\s+(?:is|of|around|approx\\.?|capped\\s+at|:))?\\s*)|(?:under|up\\s+to|around|approx\\.?|max(?:imum)?)\\s+)?(?:(?:(?:AUD|CAD|SGD|USD|EUR|GBP|INR)\\s*)?(?:[£$€₹]|\\bRs\\.?\\s?)\\s?\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR}(?:\\s*(?:[-–—]|to)\\s*(?:[£$€₹]|Rs\\.?\\s?)?\\s?\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR})?|\\b(?:AUD|CAD|SGD|USD|EUR|GBP|INR)\\s+\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR}|\\b\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR}(?:\\s*(?:[-–—]|to)\\s*\\d[\\d,]*(?:\\.\\d+)?\\+?${BUDGET_UNIT_EXPR})?\\s?(?:usd|eur|gbp|inr|aud|cad|sgd|dollars?|pounds?|rupees?)\\b)`,
  "i",
);

const RESPONSIBILITY_PATTERN =
  /(?:\b(?:content\s*(?:&|and)?\s*assets?(?:\s+owner)?|content\s+owner|content)\s*:\s*(?:(?!\s+[—–]\s+)(?:[^.!?\n]|\.(?=\S)))+|\b(?:client\s+(?:team\s+)?(?:will\s+)?(?:supply|supplies|provide|provides)|agency\s+(?:will\s+)?(?:drafts?|writes?|handles?)|you(?:\s+guys|['’]ll|\s+will|\s+can)?\s+(?:handle|write|draft|do)\s+(?:all\s+)?(?:the\s+)?(?:copy|content|copywriting|photos|images|assets)|need\s+full\s+copywriting|(?:i['’]ll|we['’]ll)\s+(?:send|share|supply|provide|deliver|prepare|write|handle)|(?:our|my|i|we)\b(?:[^.!?\n?])*?(?:\bwill\s+(?:supply|provide|deliver|send|share|prepare|write|handle)|\b(?:is|are)\s+(?:handling|supplying|providing|writing|delivering|preparing))|\p{Lu}[\p{L}'’-]+\s+(?:will\s+(?:supply|provide|deliver|send|share|prepare|write|handle)|(?:supplies|provides|delivers|handles|writes|drafts)\s+(?:all\s+)?(?:the\s+)?(?:copy|content|photos?|images?|logos?|assets?|brand|text))|responsible\s+for|in\s+charge\s+of)\b(?:(?!\s+[—–]\s+)(?:[^.!?\n]|\.(?=\S)))*)/iu;

const ACCEPTANCE_PATTERN =
  /\b(?:done\s+(?:means|once|when)(?::)?|acceptance\s+criteria(?:\s+are|\s+is|:)|ready\s+when|success\s+means|definition\s+of\s+done(?::)?)\s*(?:(?!\s+[—–]\s+)(?:[^.!?\n]|\.(?=\S)))+|\b(?:tested\s+on\s+staging|live\s+on\s+our\s+domain|client\s+sign-?off|includes\s+analytics,\s+seo\s+basics)(?:(?!\s+[—–]\s+)(?:[^.!?\n]|\.(?=\S)))*/i;

const DESIGN_DIRECTION_PATTERN =
  /\b(?:visual\s+style(?::)?|design\s+(?:direction|system)(?::)?|style\s+guide|reference(?:\s+(?:urls?|sites?|websites?|links?))?\s*:|reference\s+(?:urls?|sites?|websites?|links?)|inspiration\s*:|(?:look|styled?|follow)\s+(?:like\s+)?(?:https?:\/\/\S+|[a-z0-9-]+\.[a-z]{2,})|brand\s+(?:kit|colors?|colours?|guidelines?|palette)|(?:clean\s+)?(?:editorial\s+)?light\s+theme|dark\s+(?:theme|mode|typography)|typography|propose\s+\d+\s+visual\s+directions|yes\s*[—–-]\s*i\s+will\s+share\s+reference|figma\s+(?:brand\s+kit|file|designs?))(?:(?!\s+[—–]\s+)(?:[^.!?\n]|\.(?=\S)))*/i;

const BOOKING_WORKFLOW_PATTERN =
  /\b(?:calendly|cal\.com|acuity|simple\s+(?:inquiry|appointment(?:\s+request)?|booking|request)\s+form(?:\s*,\s*(?!(?:strictly\s+)?(?:no|not|without|don['’]t|do\s+not|but)\b)[^.!?\n—–;]+)?|embed\s+(?:calendly|booking)|custom\s+(?:booking|calendar)(?:\s*\+\s*online\s+payments?)?|booking\s+(?:form|widget|workflow)\s*(?:via|using|:)\s*[^.!?\n—–;]+)/i;

const CLAUSE_SPLIT_PATTERN =
  /\s*[—–]\s*|\s*;\s*|,\s+but\s+|\s+--\s+|(?<!\b(?:e\.g|i\.e|vs|dr|mr|mrs|ms|rs))\.\s+|[!?\n]+/gi;

const NON_SCOPE_NO_WORDS =
  "(?:longer|idea|clue|rush|hurry|problem|worries|preference|specific|fixed|strict|set|clear|hard|reason|way|doubt|matter|wonder|time|date|deadline|budget|estimate|price|concrete|explicit)";

const NEGATIVE_EXCLUSION_START_PATTERN = new RegExp(
  `\\b(?:strictly\\s+no\\s+(?!${NON_SCOPE_NO_WORDS}\\b)[^.!?\\n—–;]+|no\\s+(?!${NON_SCOPE_NO_WORDS}\\b)[^.!?\\n—–;]+|without\\s+(?:any\\s+)?(?!(?:knowing|internet|errors?|delay|issue|issues|problem|problems|fail|extra)\\b)[^.!?\\n—–;]+|(?:we\\s+|i\\s+)?(?:don['’]t|do\\s+not|won['’]t|will\\s+not)\\s+(?:need|want|include|build|add|require)\\s+[^.!?\\n—–;]+|(?:actually\\s+)?(?:scratch|drop|cancel|forget)\\s+(?:the\\s+)?[^.!?\\n—–;]+|skip\\s+(?:the\\s+)?[^.!?\\n—–;]+|leave\\s+out\\s+(?:the\\s+)?[^.!?\\n—–;]+|exclude(?:d|s)?\\s+[^.!?\\n—–;]+|(?:out[\\s-]of[\\s-]scope|not\\s+in\\s+scope)\\s*:\\s*[^.!?\\n—–;]+)`,
  "i",
);

const PREDICATE_EXCLUSION_CLAUSE_PATTERN =
  /\b(?:is|are)\s+(?:out[\s-]of[\s-]scope|not\s+(?:needed|required|in\s+scope|included))\b/i;

const DATE_ONLY_NEGATION_PATTERN = new RegExp(
  `^(?:actually\\s+)?(?:scratch|drop|cancel|forget|not|no)\\s+(?:the\\s+)?${SINGLE_DATE_EXPR}(?:\\s+(?:date|deadline))?$`,
  "i",
);

type ShorthandDimension =
  | "scope"
  | "timeline"
  | "budget"
  | "booking"
  | "responsibility"
  | "acceptance"
  | "design";

interface ResolvedShorthandAnswer {
  dimension: ShorthandDimension;
  code: string;
  resolvedText: string;
  turnNumber: number;
  startOffset: number;
  endOffset: number;
}

const SHORTHAND_TOKEN_PATTERN =
  /(?<![a-zA-Z0-9$₹€£])(?:Q)?([1-5])\s*[-.)]?\s*([A-D])(?![a-zA-Z0-9])/gi;

const NON_SHORTHAND_BEFORE_PATTERN =
  /\b(?:suite|apt|apartment|unit|floor|room|flat|bldg|building|phase|tier|block|gate|wing|sec|section)\s*$/i;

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

function splitSegmentIntoClauses(
  segment: CleanSegment,
): Array<{ text: string; baseOffset: number }> {
  const clauses: Array<{ text: string; baseOffset: number }> = [];
  const regex = new RegExp(
    CLAUSE_SPLIT_PATTERN.source,
    CLAUSE_SPLIT_PATTERN.flags,
  );
  let cursor = 0;

  for (const match of segment.text.matchAll(regex)) {
    if (match.index === undefined) continue;
    const chunk = segment.text.slice(cursor, match.index);
    if (chunk.trim().length > 0) {
      clauses.push({ text: chunk, baseOffset: segment.baseOffset + cursor });
    }
    cursor = match.index + match[0].length;
  }

  if (cursor < segment.text.length) {
    const tail = segment.text.slice(cursor);
    if (tail.trim().length > 0) {
      clauses.push({ text: tail, baseOffset: segment.baseOffset + cursor });
    }
  }

  return clauses;
}

/**
 * Splits sentences on clause boundaries (—, –, ;, ", but ", ". ") and extracts
 * ONLY the negative clause starting at the negative trigger — never swallowing
 * positive requirements written before a dash or clause separator.
 */
function extractClauseScopedExclusions(
  segments: readonly CleanSegment[],
): TextMatch[] {
  const results: TextMatch[] = [];

  for (const segment of segments) {
    const clauses = splitSegmentIntoClauses(segment);

    for (const clause of clauses) {
      const leadingTrim = clause.text.length - clause.text.trimStart().length;
      const cleanedClause = clause.text
        .trimStart()
        .replace(/[\s.!?]+$/, "");
      if (cleanedClause.length === 0) continue;
      const cleanedStart = clause.baseOffset + leadingTrim;

      const negMatch = NEGATIVE_EXCLUSION_START_PATTERN.exec(cleanedClause);
      if (negMatch && negMatch.index !== undefined) {
        const rawMatched = negMatch[0].replace(/[\s.,;!?]+$/, "");
        const innerLead = rawMatched.length - rawMatched.trimStart().length;
        const quote = rawMatched.trimStart();
        if (quote.length === 0 || DATE_ONLY_NEGATION_PATTERN.test(quote)) {
          continue;
        }
        const startOffset = cleanedStart + negMatch.index + innerLead;
        results.push({
          turnNumber: segment.turnNumber,
          quote,
          startOffset,
          endOffset: startOffset + quote.length,
        });
        continue;
      }

      if (PREDICATE_EXCLUSION_CLAUSE_PATTERN.test(cleanedClause)) {
        const quote = cleanedClause.replace(/[\s.,;!?]+$/, "");
        if (quote.length > 0 && !DATE_ONLY_NEGATION_PATTERN.test(quote)) {
          results.push({
            turnNumber: segment.turnNumber,
            quote,
            startOffset: cleanedStart,
            endOffset: cleanedStart + quote.length,
          });
        }
      }
    }
  }

  return results;
}

function classifyQuestionDimension(
  question: ClientQuestion,
): ShorthandDimension | null {
  switch (question.id) {
    case "q-scope":
      return "scope";
    case "q-timeline":
      return "timeline";
    case "q-budget":
      return "budget";
    case "q-booking-workflow":
      return "booking";
    case "q-content-owner":
      return "responsibility";
    case "q-dod":
      return "acceptance";
    case "q-design":
      return "design";
    default:
      break;
  }

  const lower = question.question.toLowerCase();
  if (/\b(?:booking|appointment|scheduling)\b/.test(lower)) return "booking";
  if (/\b(?:pages?|screens?|scope|length|output\s+format)\b/.test(lower)) {
    return "scope";
  }
  if (
    /\b(?:launch\s+date|delivery\s+date|deadline|timeline|target\s+date)\b/.test(
      lower,
    )
  ) {
    return "timeline";
  }
  if (/\b(?:budget|price|pricing|cost)\b/.test(lower)) return "budget";
  if (
    /\b(?:supply|copy|assets?|photography|content\s+owner|raw\s+source)\b/.test(
      lower,
    )
  ) {
    return "responsibility";
  }
  if (/\b(?:done|complete|sign-?off|acceptance|criteria)\b/.test(lower)) {
    return "acceptance";
  }
  if (
    /\b(?:visual|design|reference\s+website|brand\s+guideline|style)\b/.test(
      lower,
    )
  ) {
    return "design";
  }
  return null;
}

function buildQuestionsByTurnMap(
  turns: readonly EvidenceTurn[],
  previousQuestions: readonly ClientQuestion[],
  questionHistory: readonly QuestionHistoryEntry[],
): Map<number, readonly ClientQuestion[]> {
  const map = new Map<number, readonly ClientQuestion[]>();
  for (const entry of questionHistory) {
    if (entry.questions.length > 0) {
      map.set(entry.turnNumber, entry.questions.slice(0, 5));
    }
  }
  const latestTurn = turns[turns.length - 1];
  if (latestTurn && previousQuestions.length > 0) {
    map.set(latestTurn.turnNumber, previousQuestions.slice(0, 5));
  }
  return map;
}

/**
 * Resolves WhatsApp/email shorthand option codes (e.g., "1B", "4A", "4B", "5C")
 * against the exact numbered questions & [A]-[D] options asked before that turn.
 */
function extractShorthandAnswers(
  segments: readonly CleanSegment[],
  turnTextByNumber: ReadonlyMap<number, string>,
  questionsByTurn: ReadonlyMap<number, readonly ClientQuestion[]>,
): Map<ShorthandDimension, ResolvedShorthandAnswer> {
  const resolved = new Map<ShorthandDimension, ResolvedShorthandAnswer>();

  for (const segment of segments) {
    const askedQuestions = questionsByTurn.get(segment.turnNumber);
    if (!askedQuestions || askedQuestions.length === 0) continue;

    const fullTurnText = turnTextByNumber.get(segment.turnNumber) ?? "";
    const regex = new RegExp(
      SHORTHAND_TOKEN_PATTERN.source,
      SHORTHAND_TOKEN_PATTERN.flags,
    );

    for (const match of segment.text.matchAll(regex)) {
      if (match.index === undefined || !match[1] || !match[2]) continue;

      const qNum = Number.parseInt(match[1], 10);
      const letter = match[2].toUpperCase();
      const optIdx = letter.charCodeAt(0) - 65;

      const question = askedQuestions[qNum - 1];
      const optionText = question?.quickOptions[optIdx]?.trim();
      if (!question || !optionText) continue;

      const startOffset = segment.baseOffset + match.index;
      const endOffset = startOffset + match[0].length;

      // Guard against non-shorthand idioms like "Suite 1B", "Phase 1A", or "3D model"
      const beforeText = fullTurnText.slice(
        Math.max(0, startOffset - 18),
        startOffset,
      );
      if (NON_SHORTHAND_BEFORE_PATTERN.test(beforeText)) continue;

      if (match[0].toLowerCase() === "3d") {
        const afterText = fullTurnText.slice(endOffset, endOffset + 18);
        if (
          /^\s+(?:model|render|animation|design|graphics|video|logo)\b/i.test(
            afterText,
          )
        ) {
          continue;
        }
      }

      const dimension = classifyQuestionDimension(question);
      if (!dimension) continue;

      const existing = resolved.get(dimension);
      if (existing && existing.turnNumber === segment.turnNumber) {
        if (
          !existing.resolvedText
            .toLowerCase()
            .includes(optionText.toLowerCase()) &&
          startOffset - existing.endOffset <= 6
        ) {
          resolved.set(dimension, {
            ...existing,
            code: fullTurnText.slice(existing.startOffset, endOffset),
            resolvedText: `${existing.resolvedText} + ${optionText}`,
            endOffset,
          });
          continue;
        }
      }

      resolved.set(dimension, {
        dimension,
        code: match[0],
        resolvedText: optionText,
        turnNumber: segment.turnNumber,
        startOffset,
        endOffset,
      });
    }
  }

  return resolved;
}

function normalizeInputTurns(
  input: DeterministicFallbackInput | string,
): {
  turns: EvidenceTurn[];
  previousItems: readonly EvidenceItem[];
  previousQuestions: readonly ClientQuestion[];
  questionHistory: readonly QuestionHistoryEntry[];
  fallbackNotice: string | null;
} {
  const rawTurns: readonly RawTurnInput[] =
    typeof input === "string" ? [{ turnNumber: 1, rawText: input }] : input.turns;
  const previousItems =
    typeof input === "string" ? [] : (input.previousItems ?? []);
  const previousQuestions =
    typeof input === "string" ? [] : (input.previousQuestions ?? []);
  const questionHistory =
    typeof input === "string" ? [] : (input.questionHistory ?? []);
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

  return {
    turns,
    previousItems,
    previousQuestions,
    questionHistory,
    fallbackNotice,
  };
}

const ONE_PAGE_SCOPE_PATTERN =
  /\b(?:1\s*[- ]?\s*page|one\s*[- ]?\s*page|single\s*[- ]?\s*page|single\s+landing\s+page)\b/i;

const LEADING_QUICK_REPLY_PREFIX_PATTERN =
  /^(?:scope|target\s+launch(?:\s+date)?|content\s+owner|content\s*(?:&|and)\s*assets?(?:\s+owner)?|done\s+means|definition\s+of\s+done|visual\s+style|design\s+direction|budget(?:\s+range)?|booking\s+workflow)\s*:\s*/i;

function trimBriefPrefixMatch(match: TextMatch): TextMatch {
  const prefixMatch = match.quote.match(LEADING_QUICK_REPLY_PREFIX_PATTERN);
  if (!prefixMatch) {
    return match;
  }
  const trimLen = prefixMatch[0].length;
  const trimmedQuote = match.quote.slice(trimLen);
  if (trimmedQuote.length === 0) {
    return match;
  }
  return {
    turnNumber: match.turnNumber,
    quote: trimmedQuote,
    startOffset: match.startOffset + trimLen,
    endOffset: match.endOffset,
  };
}

function buildResolvedDeliverableLabel(
  rawResolvedScope: string,
  priorDeliverableQuote: string,
  isWebProject: boolean,
): string {
  const cleanedScope = stripBriefLabelPrefix(rawResolvedScope)
    .replace(/\s+with\s+revised\s+[^.,;!\n]+$/i, "")
    .replace(/\s+only$/i, "")
    .trim();
  const subjectMatch =
    priorDeliverableQuote.match(
      /\bfor\s+(?:our|my|the|a|an)\s+([^.,;!\n]+)/i,
    ) ?? priorDeliverableQuote.match(/\bfor\s+([^.,;!\n]+)/i);
  const subject = subjectMatch?.[1]?.trim() ?? null;

  if (/multi[- ]module\s+platform/i.test(cleanedScope)) {
    if (subject) {
      return isWebProject
        ? `Multi-module ${subject} web platform`
        : `Multi-module ${subject} platform`;
    }
    return isWebProject
      ? "Multi-module web platform"
      : "Multi-module platform";
  }

  if (
    subject &&
    !cleanedScope.toLowerCase().includes(subject.toLowerCase())
  ) {
    return `${cleanedScope} for ${subject}`;
  }

  return cleanedScope || stripBriefLabelPrefix(rawResolvedScope);
}

function deduplicateFeatureQuotes(quotes: readonly string[]): string[] {
  const normalized = quotes
    .map((quote) => quote.trim())
    .filter((quote) => quote.length > 0);
  const dropped = new Set<number>();

  for (let i = 0; i < normalized.length; i += 1) {
    const current = normalized[i]!.toLowerCase();
    for (let j = 0; j < normalized.length; j += 1) {
      if (i === j || dropped.has(j)) continue;
      const other = normalized[j]!.toLowerCase();
      if (current === other && i > j) {
        dropped.add(i);
        break;
      }
      if (current.length < other.length && other.includes(current)) {
        dropped.add(i);
        break;
      }
    }
  }

  return normalized.filter((_, index) => !dropped.has(index));
}

function formatDeliverableTask(item: EvidenceItem): string {
  if (item.category === "deliverable") {
    const resolvedMatch = item.summary.match(/^Resolved scope:\s*(.+?)\.?$/i);
    if (resolvedMatch?.[1]) {
      return `Build ${resolvedMatch[1].trim()}`;
    }
    if (item.sourceQuote) {
      const clean = stripBriefLabelPrefix(item.sourceQuote).trim();
      return `Build ${clean}`;
    }
  }
  if (item.category === "acceptance" && item.sourceQuote) {
    const shorthandSelected = item.summary.match(
      /^Client selected \[[^\]]+\]: "(.+)"\.?$/,
    );
    if (shorthandSelected?.[1]) {
      return `Verify launch criteria: ${shorthandSelected[1].trim()}`;
    }
    const cleaned = stripBriefLabelPrefix(item.sourceQuote)
      .replace(/^done\s+(?:means|once|when)\s*:?\s*/i, "")
      .trim();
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

export type DetectedCurrency = "INR" | "GBP" | "EUR" | "USD";

/**
 * Detects the dominant currency used across the client conversation so budget
 * follow-up options stay currency-consistent (e.g., INR ranges for ₹/INR/lakh/k threads).
 */
export function detectConversationCurrency(text: string): DetectedCurrency {
  if (/₹|\b(?:inr|rs\.?|rupees?|lakhs?|lacs?|crores?)\b/i.test(text)) {
    return "INR";
  }
  if (/£|\b(?:gbp|pounds?|sterling)\b/i.test(text)) {
    return "GBP";
  }
  if (/€|\b(?:eur|euros?)\b/i.test(text)) {
    return "EUR";
  }
  if (/\$|\b(?:usd|dollars?)\b/i.test(text)) {
    return "USD";
  }
  // Bare "15k", "50k", "80k", "budget 5k" without $, £, € defaults to INR in Indian freelance threads
  // (guarding against 1-digit resolution strings like "4K video")
  if (
    /\b(?:\d{2,}|\d+\.\d+)\s*k\b|\b(?:budget|cost|price|quote|around|approx\.?|under|max)\s+\d+\s*k\b/i.test(
      text,
    )
  ) {
    return "INR";
  }
  return "USD";
}

function getBudgetQuickOptions(
  isWebProject: boolean,
  currency: DetectedCurrency,
): string[] {
  if (currency === "INR") {
    return isWebProject
      ? [
          "Under ₹50,000 (lean MVP)",
          "₹50,000 – ₹1,50,000 (custom site)",
          "₹1,50,000 – ₹3,50,000 (custom platform)",
          "₹3,50,000+ (enterprise scope)",
        ]
      : [
          "Under ₹25,000 (lean single deliverable)",
          "₹25,000 – ₹75,000 (standard package)",
          "₹75,000 – ₹1,50,000 (full custom production)",
          "₹1,50,000+ (retainer / multi-asset scope)",
        ];
  }
  if (currency === "GBP") {
    return isWebProject
      ? [
          "Under £2,000 (lean template/MVP)",
          "£2,000 – £6,000 (custom site)",
          "£6,000 – £15,000 (custom web app)",
          "£15,000+ (full custom platform)",
        ]
      : [
          "Under £800 (lean single deliverable)",
          "£800 – £2,500 (standard package)",
          "£2,500 – £6,000 (full custom production)",
          "£6,000+ (retainer / multi-asset scope)",
        ];
  }
  if (currency === "EUR") {
    return isWebProject
      ? [
          "Under €2,500 (lean template/MVP)",
          "€2,500 – €7,500 (custom site)",
          "€7,500 – €18,000 (custom web app)",
          "€18,000+ (full custom platform)",
        ]
      : [
          "Under €1,000 (lean single deliverable)",
          "€1,000 – €3,000 (standard package)",
          "€3,000 – €7,500 (full custom production)",
          "€7,500+ (retainer / multi-asset scope)",
        ];
  }
  return isWebProject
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
      ];
}

export function buildQuestions(
  items: readonly EvidenceItem[],
  isWebProject: boolean,
  currency: DetectedCurrency = "USD",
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
    const onePageExcluded = items.some(
      (item) =>
        item.status === "excluded" &&
        /\b(?:1\s*[- ]?\s*page|one\s*[- ]?\s*page|single\s+landing\s+page)\b/i.test(
          `${item.title} ${item.summary} ${item.sourceQuote ?? ""}`,
        ),
    );
    questions.push({
      id: "q-scope",
      tier: "blocker",
      question: hasConflict
        ? "Which Phase 1 scope should we prioritize first: a lean landing page or the full multi-module system?"
        : isWebProject
          ? onePageExcluded
            ? "How many pages or core modules should be included in Phase 1?"
            : "How many pages or core screens should be included in Phase 1?"
          : "What deliverable scope, length, or output format should be included in Phase 1?",
      quickOptions: hasConflict
        ? [
            "1-page landing page now, portal & e-commerce in Phase 2",
            "Full multi-module platform with revised timeline & budget",
            "Core booking + landing page MVP only",
          ]
        : isWebProject
          ? onePageExcluded
            ? [
                "3–5 core marketing pages",
                "6–10 pages with custom flows",
                "Full multi-module platform (phased milestones)",
              ]
            : [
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
  const hasTimelineConflict = timelineIssues.some(
    (item) => item.status === "conflict",
  );
  const hasConfirmedCalendarDeadline =
    !hasTimelineConflict &&
    items.some(
      (item) =>
        item.category === "timeline" &&
        item.status === "confirmed" &&
        hasConcreteCalendarDate(`${item.sourceQuote ?? ""} ${item.summary}`),
    );
  if (timelineIssues.length > 0 && !hasConfirmedCalendarDeadline) {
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
      quickOptions: getBudgetQuickOptions(isWebProject, currency),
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
function getNowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function elapsedMs(startMs: number, endMs: number = getNowMs()): number {
  return Math.max(0, Math.round(endMs - startMs));
}

export function runDeterministicFallback(
  input: DeterministicFallbackInput | string,
): BriefAnalysisResponse {
  const pipelineStartMs = getNowMs();
  const gate1StartMs = pipelineStartMs;
  const {
    turns,
    previousItems,
    previousQuestions,
    questionHistory,
    fallbackNotice,
  } = normalizeInputTurns(input);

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
  const gate1Ms = elapsedMs(gate1StartMs);

  const passAStartMs = getNowMs();
  const rawItems: EvidenceItem[] = [];
  let itemSeq = 1;
  const nextId = (slug: string) => `item-${itemSeq++}-${slug}`;

  // 1. Primary Deliverable detection (prefer Turn 1 / earliest mention; reconciled below if Turn 2+ supersedes a conflicting 1-page scope)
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

  // 2. Features & Heavy-System Detection (respecting clause-scoped exclusions, hedged clauses, span overlaps, and shorthand replies!)
  const exclusionMatches = extractClauseScopedExclusions(cleanSegments);
  const matchedHeavyFeatures: TextMatch[] = [];
  const matchedFeatureItems: EvidenceItem[] = [];
  const acceptedFeatureMatches: TextMatch[] = [];
  const turnTextByNumber = new Map(turns.map((t) => [t.turnNumber, t.rawText]));
  const questionsByTurn = buildQuestionsByTurnMap(
    turns,
    previousQuestions,
    questionHistory,
  );
  const shorthandByDim = extractShorthandAnswers(
    cleanSegments,
    turnTextByNumber,
    questionsByTurn,
  );

  const featureKeywords = (title: string): string[] =>
    title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length >= 4 && !["full", "weekly", "system", "flow", "delivery"].includes(word));

  for (const featureDef of FEATURE_PATTERNS) {
    const match = findFirstMatch(cleanSegments, featureDef.pattern);
    if (!match) continue;

    // Prevent overlapping duplicate feature extractions on the same turn
    // (e.g., "member login portal" also triggering "member login")
    const overlapsAccepted = acceptedFeatureMatches.some(
      (existing) =>
        existing.turnNumber === match.turnNumber &&
        match.startOffset < existing.endOffset &&
        match.endOffset > existing.startOffset,
    );
    if (overlapsAccepted) {
      continue;
    }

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

    acceptedFeatureMatches.push(match);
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
  const shorthandBooking = shorthandByDim.get("booking") ?? null;
  const useShorthandBooking =
    shorthandBooking !== null &&
    (bookingWorkflowMatch === null ||
      shorthandBooking.turnNumber > bookingWorkflowMatch.turnNumber);

  if (hasAppointmentBooking && !bookingWorkflowMatch && !shorthandBooking) {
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
  } else if (
    (hasAppointmentBooking || shorthandBooking !== null) &&
    (bookingWorkflowMatch || shorthandBooking)
  ) {
    const alreadyMatchedWorkflow = matchedFeatureItems.some((item) =>
      item.title.toLowerCase().includes("booking workflow"),
    );
    if (!alreadyMatchedWorkflow) {
      if (useShorthandBooking && shorthandBooking) {
        rawItems.push({
          id: nextId("booking-workflow"),
          title: "Appointment booking workflow",
          category: "feature",
          status: "confirmed",
          turnNumber: shorthandBooking.turnNumber,
          summary: `Client selected [${shorthandBooking.code}]: "${shorthandBooking.resolvedText}".`,
          sourceQuote: shorthandBooking.code,
          startOffset: shorthandBooking.startOffset,
          endOffset: shorthandBooking.endOffset,
          verifiedExactMatch: false,
          entailmentVerdict: "supported",
          isImplicit: false,
          riskReason: null,
          debtTier: null,
          earsCriterion: `WHEN a visitor requests an appointment, THE SYSTEM SHALL handle it via ${shorthandBooking.resolvedText}.`,
        });
      } else if (bookingWorkflowMatch) {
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
  }

  // 3. Scope Size & Contradiction Detection (respecting explicit later-turn scope conflict resolutions, shorthand answers & non-web domains!)
  const scopeResolutionMatch = findFirstMatch(
    cleanSegments,
    SCOPE_RESOLUTION_PATTERN,
  );
  const shorthandScope = shorthandByDim.get("scope") ?? null;
  const scopeMatch = isWebOrAppProject
    ? findFirstMatch(cleanSegments, SCOPE_SIZE_PATTERN)
    : findFirstMatch(cleanSegments, NON_WEB_SCOPE_PATTERN);
  const isOnePageClaim =
    scopeResolutionMatch === null &&
    shorthandScope === null &&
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
    findAllMatches(cleanSegments, EXPLICIT_DEADLINE_DATE_PATTERN)
      .filter(
        (m) =>
          !isNegatedOrSupersededMention(
            turnTextByNumber.get(m.turnNumber) ?? "",
            m.startOffset,
            m.endOffset,
          ),
      )
      .at(-1) ??
    findAllMatches(cleanSegments, CONCRETE_DATE_PATTERN)
      .filter(
        (m) =>
          !isNegatedOrSupersededMention(
            turnTextByNumber.get(m.turnNumber) ?? "",
            m.startOffset,
            m.endOffset,
          ),
      )
      .at(-1) ??
    null;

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
    shorthandScope === null &&
    ((isOnePageClaim && matchedHeavyFeatures.length >= 3) ||
      (matchedHeavyFeatures.length >= 3 &&
        (urgentDeadlineStillActive || isMicroBudgetForComplexSystem)));

  const proseResolvedScopeMatch =
    scopeResolutionMatch && scopeMatch
      ? scopeMatch.turnNumber > scopeResolutionMatch.turnNumber
        ? scopeMatch
        : scopeResolutionMatch
      : (scopeResolutionMatch ?? scopeMatch);

  const useShorthandScope =
    shorthandScope !== null &&
    (proseResolvedScopeMatch === null ||
      shorthandScope.turnNumber > proseResolvedScopeMatch.turnNumber);

  const resolvedScopeMatch: TextMatch | null =
    useShorthandScope && shorthandScope
      ? {
          turnNumber: shorthandScope.turnNumber,
          quote: shorthandScope.code,
          startOffset: shorthandScope.startOffset,
          endOffset: shorthandScope.endOffset,
        }
      : proseResolvedScopeMatch;

  const resolvedScopeDisplayValue =
    useShorthandScope && shorthandScope
      ? shorthandScope.resolvedText
      : proseResolvedScopeMatch?.quote ?? null;

  // Reconcile Primary Deliverable against newer-turn scope conflict resolution so superseded "1-page" phrases never contaminate confirmed scope
  const deliverableSupersededByScopeResolution =
    deliverableMatch !== null &&
    ONE_PAGE_SCOPE_PATTERN.test(deliverableMatch.quote) &&
    resolvedScopeMatch !== null &&
    resolvedScopeDisplayValue !== null &&
    resolvedScopeMatch.turnNumber > deliverableMatch.turnNumber &&
    !ONE_PAGE_SCOPE_PATTERN.test(resolvedScopeDisplayValue);

  let activeProjectType: string = TO_BE_CONFIRMED;

  if (
    deliverableSupersededByScopeResolution &&
    deliverableMatch &&
    resolvedScopeMatch &&
    resolvedScopeDisplayValue
  ) {
    const resolvedDeliverableLabel = buildResolvedDeliverableLabel(
      resolvedScopeDisplayValue,
      deliverableMatch.quote,
      isWebOrAppProject,
    );
    activeProjectType = resolvedDeliverableLabel;
    const deliverableQuoteMatch = trimBriefPrefixMatch(resolvedScopeMatch);

    rawItems.unshift({
      id: nextId("deliverable"),
      title: "Primary project deliverable",
      category: "deliverable",
      status: "confirmed",
      turnNumber: deliverableQuoteMatch.turnNumber,
      summary: `Resolved scope: ${resolvedDeliverableLabel}.`,
      sourceQuote: deliverableQuoteMatch.quote,
      startOffset: deliverableQuoteMatch.startOffset,
      endOffset: deliverableQuoteMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });

    const supersededSpan =
      scopeMatch &&
      scopeMatch.turnNumber === deliverableMatch.turnNumber &&
      ONE_PAGE_SCOPE_PATTERN.test(scopeMatch.quote)
        ? scopeMatch
        : deliverableMatch;
    rawItems.push({
      id: nextId("superseded-scope"),
      title: "Superseded initial scope (1-page landing page)",
      category: "scope",
      status: "excluded",
      turnNumber: supersededSpan.turnNumber,
      summary: `Superseded in Turn ${resolvedScopeMatch.turnNumber} after client selected "${stripBriefLabelPrefix(resolvedScopeDisplayValue)}".`,
      sourceQuote: supersededSpan.quote,
      startOffset: supersededSpan.startOffset,
      endOffset: supersededSpan.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else if (deliverableMatch) {
    activeProjectType = stripBriefLabelPrefix(deliverableMatch.quote);
    rawItems.unshift({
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
    rawItems.unshift({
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
  } else if (resolvedScopeMatch && resolvedScopeDisplayValue) {
    rawItems.push({
      id: nextId("scope"),
      title: isWebOrAppProject
        ? "Deliverable scope / size"
        : "Deliverable scope / format",
      category: "scope",
      status: "confirmed",
      turnNumber: resolvedScopeMatch.turnNumber,
      summary:
        useShorthandScope && shorthandScope
          ? `Client selected [${shorthandScope.code}]: "${shorthandScope.resolvedText}".`
          : `Explicit scope confirmed: ${resolvedScopeMatch.quote}.`,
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

  // Flag open-ended lists ("etc.") and Hinglish catch-all delegations ("baaki sab aap dekh lena")
  // when not superseded by an explicit scope resolution on a newer turn
  const openListSmells = allSmells.filter(
    (smell) => smell.category === "open_list",
  );
  for (const smell of openListSmells) {
    const smellTurn = smellTurnById.get(smell.id) ?? 1;
    const isCatchAllDelegation =
      /baa?ki\s+sab|handle\s+everything\s+else/i.test(smell.phrase);
    const smellSuperseded =
      !isCatchAllDelegation &&
      resolvedScopeMatch !== null &&
      resolvedScopeMatch.turnNumber > smellTurn;

    if (!smellSuperseded) {
      rawItems.push({
        id: nextId(isCatchAllDelegation ? "catchall-delegation" : "open-list"),
        title: isCatchAllDelegation
          ? `Unbounded responsibility ("${smell.phrase}")`
          : `Open-ended scope list ("${smell.phrase}")`,
        category: isCatchAllDelegation ? "responsibility" : "scope",
        status: "unclear",
        turnNumber: smellTurn,
        summary: isCatchAllDelegation
          ? `Client used catch-all delegation "${smell.phrase}", leaving unstated scope and ownership open.`
          : `Client ended requirements with "${smell.phrase}", leaving additional features unspecified.`,
        sourceQuote: smell.phrase,
        startOffset: smell.startOffset,
        endOffset: smell.endOffset,
        verifiedExactMatch: false,
        entailmentVerdict: "partially_supported",
        isImplicit: false,
        riskReason: smell.reason,
        debtTier: 1,
        earsCriterion: null,
      });
    }
  }

  // Pre-detect responsibility clause so content-handoff dates ("supply copy by July 10") are never mistaken for project launch dates
  const proseResponsibilityMatch = findFirstMatch(
    cleanSegments,
    RESPONSIBILITY_PATTERN,
  );
  const shorthandResponsibility = shorthandByDim.get("responsibility") ?? null;
  const useShorthandResponsibility =
    shorthandResponsibility !== null &&
    (proseResponsibilityMatch === null ||
      shorthandResponsibility.turnNumber > proseResponsibilityMatch.turnNumber);

  // 4. Timeline / Target Deadline (negation-aware so "(ignore Jan 25)" or "(Feb 5 is cancelled)" never overrides active date!)
  const explicitDeadlineMatch =
    findAllMatches(cleanSegments, EXPLICIT_DEADLINE_DATE_PATTERN)
      .filter(
        (candidate) =>
          !isNegatedOrSupersededMention(
            turnTextByNumber.get(candidate.turnNumber) ?? "",
            candidate.startOffset,
            candidate.endOffset,
          ),
      )
      .at(-1) ?? null;
  const fallbackDateCandidates = findAllMatches(
    cleanSegments,
    CONCRETE_DATE_PATTERN,
  ).filter((candidate) => {
    const turnText = turnTextByNumber.get(candidate.turnNumber) ?? "";
    if (
      isNegatedOrSupersededMention(
        turnText,
        candidate.startOffset,
        candidate.endOffset,
      )
    ) {
      return false;
    }
    if (!proseResponsibilityMatch) return true;
    const insideResponsibilityClause =
      candidate.turnNumber === proseResponsibilityMatch.turnNumber &&
      candidate.startOffset >= proseResponsibilityMatch.startOffset &&
      candidate.endOffset <= proseResponsibilityMatch.endOffset;
    return !insideResponsibilityClause;
  });
  const proseConcreteDateMatch =
    explicitDeadlineMatch ??
    fallbackDateCandidates[fallbackDateCandidates.length - 1] ??
    null;
  const shorthandTimeline = shorthandByDim.get("timeline") ?? null;
  const useShorthandTimeline =
    shorthandTimeline !== null &&
    (proseConcreteDateMatch === null ||
      shorthandTimeline.turnNumber > proseConcreteDateMatch.turnNumber);
  const concreteDateDisplayValue =
    useShorthandTimeline && shorthandTimeline
      ? shorthandTimeline.resolvedText
      : proseConcreteDateMatch?.quote ?? null;

  const weekdayDeadlineMatch = findFirstMatch(
    cleanSegments,
    RELATIVE_WEEKDAY_DEADLINE_PATTERN,
  );
  const vagueTimeSmell = allSmells.find(
    (smell) => smell.category === "vague_timeframe",
  );

  if (useShorthandTimeline && shorthandTimeline) {
    rawItems.push({
      id: nextId("timeline"),
      title: "Target launch date",
      category: "timeline",
      status: "confirmed",
      turnNumber: shorthandTimeline.turnNumber,
      summary: `Client selected [${shorthandTimeline.code}]: "${shorthandTimeline.resolvedText}".`,
      sourceQuote: shorthandTimeline.code,
      startOffset: shorthandTimeline.startOffset,
      endOffset: shorthandTimeline.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else if (proseConcreteDateMatch) {
    rawItems.push({
      id: nextId("timeline"),
      title: "Target launch date",
      category: "timeline",
      status: "confirmed",
      turnNumber: proseConcreteDateMatch.turnNumber,
      summary: `Concrete target timeline stated: ${proseConcreteDateMatch.quote}.`,
      sourceQuote: proseConcreteDateMatch.quote,
      startOffset: proseConcreteDateMatch.startOffset,
      endOffset: proseConcreteDateMatch.endOffset,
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

  // 5. Budget Constraint (strictly from untainted cleanSegments, ignoring negated budgets!)
  const proseBudgetMatch =
    findAllMatches(cleanSegments, BUDGET_AMOUNT_PATTERN)
      .filter(
        (candidate) =>
          !isNegatedOrSupersededMention(
            turnTextByNumber.get(candidate.turnNumber) ?? "",
            candidate.startOffset,
            candidate.endOffset,
          ),
      )
      .at(-1) ?? null;
  const shorthandBudget = shorthandByDim.get("budget") ?? null;
  const useShorthandBudget =
    shorthandBudget !== null &&
    (proseBudgetMatch === null ||
      shorthandBudget.turnNumber > proseBudgetMatch.turnNumber);
  const budgetDisplayValue =
    useShorthandBudget && shorthandBudget
      ? shorthandBudget.resolvedText
      : proseBudgetMatch?.quote ?? null;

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

  if (useShorthandBudget && shorthandBudget) {
    rawItems.push({
      id: nextId("budget"),
      title: "Budget constraint",
      category: "budget",
      status: "confirmed",
      turnNumber: shorthandBudget.turnNumber,
      summary: `Client selected [${shorthandBudget.code}]: "${shorthandBudget.resolvedText}".`,
      sourceQuote: shorthandBudget.code,
      startOffset: shorthandBudget.startOffset,
      endOffset: shorthandBudget.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else if (proseBudgetMatch) {
    rawItems.push({
      id: nextId("budget"),
      title: "Budget constraint",
      category: "budget",
      status: "confirmed",
      turnNumber: proseBudgetMatch.turnNumber,
      summary: `Client stated budget constraint: ${proseBudgetMatch.quote}.`,
      sourceQuote: proseBudgetMatch.quote,
      startOffset: proseBudgetMatch.startOffset,
      endOffset: proseBudgetMatch.endOffset,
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

  // 6. Content & Asset Responsibility
  const responsibilityDisplayValue =
    useShorthandResponsibility && shorthandResponsibility
      ? shorthandResponsibility.resolvedText
      : proseResponsibilityMatch?.quote ?? null;

  if (useShorthandResponsibility && shorthandResponsibility) {
    rawItems.push({
      id: nextId("responsibility"),
      title: "Content and asset owner",
      category: "responsibility",
      status: "confirmed",
      turnNumber: shorthandResponsibility.turnNumber,
      summary: `Client selected [${shorthandResponsibility.code}]: "${shorthandResponsibility.resolvedText}".`,
      sourceQuote: shorthandResponsibility.code,
      startOffset: shorthandResponsibility.startOffset,
      endOffset: shorthandResponsibility.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else if (proseResponsibilityMatch) {
    rawItems.push({
      id: nextId("responsibility"),
      title: "Content and asset owner",
      category: "responsibility",
      status: "confirmed",
      turnNumber: proseResponsibilityMatch.turnNumber,
      summary: proseResponsibilityMatch.quote,
      sourceQuote: proseResponsibilityMatch.quote,
      startOffset: proseResponsibilityMatch.startOffset,
      endOffset: proseResponsibilityMatch.endOffset,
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
  const proseAcceptanceMatch = findFirstMatch(cleanSegments, ACCEPTANCE_PATTERN);
  const shorthandAcceptance = shorthandByDim.get("acceptance") ?? null;
  const useShorthandAcceptance =
    shorthandAcceptance !== null &&
    (proseAcceptanceMatch === null ||
      shorthandAcceptance.turnNumber > proseAcceptanceMatch.turnNumber);
  const acceptanceDisplayValue =
    useShorthandAcceptance && shorthandAcceptance
      ? shorthandAcceptance.resolvedText
      : proseAcceptanceMatch?.quote ?? null;

  if (useShorthandAcceptance && shorthandAcceptance) {
    rawItems.push({
      id: nextId("acceptance"),
      title: "Definition of Done",
      category: "acceptance",
      status: "confirmed",
      turnNumber: shorthandAcceptance.turnNumber,
      summary: `Client selected [${shorthandAcceptance.code}]: "${shorthandAcceptance.resolvedText}".`,
      sourceQuote: shorthandAcceptance.code,
      startOffset: shorthandAcceptance.startOffset,
      endOffset: shorthandAcceptance.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: `WHEN final release verification runs, THE SYSTEM SHALL satisfy: ${shorthandAcceptance.resolvedText}.`,
    });
  } else if (proseAcceptanceMatch) {
    rawItems.push({
      id: nextId("acceptance"),
      title: "Definition of Done",
      category: "acceptance",
      status: "confirmed",
      turnNumber: proseAcceptanceMatch.turnNumber,
      summary: proseAcceptanceMatch.quote,
      sourceQuote: proseAcceptanceMatch.quote,
      startOffset: proseAcceptanceMatch.startOffset,
      endOffset: proseAcceptanceMatch.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: `WHEN final release verification runs, THE SYSTEM SHALL satisfy: ${proseAcceptanceMatch.quote}.`,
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

  // 9. Explicit Out-of-Scope Exclusions (deduplicated & cleaned of subjectless fragments)
  const seenExclusionKeys = new Set<string>();
  for (const exclusion of exclusionMatches) {
    if (isSubjectlessExclusionFragment(exclusion.quote)) continue;
    const key = normalizeExclusionKey(exclusion.quote);
    if (seenExclusionKeys.has(key)) continue;
    seenExclusionKeys.add(key);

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
  const shorthandDesign = shorthandByDim.get("design") ?? null;
  const useShorthandDesign =
    shorthandDesign !== null &&
    (designDirectionMatch === null ||
      shorthandDesign.turnNumber > designDirectionMatch.turnNumber);

  if (useShorthandDesign && shorthandDesign) {
    confirmedConstraintQuotes.push(shorthandDesign.resolvedText);
    rawItems.push({
      id: nextId("design-direction"),
      title: "Visual style & design direction",
      category: "constraint",
      status: "confirmed",
      turnNumber: shorthandDesign.turnNumber,
      summary: `Client selected [${shorthandDesign.code}]: "${shorthandDesign.resolvedText}".`,
      sourceQuote: shorthandDesign.code,
      startOffset: shorthandDesign.startOffset,
      endOffset: shorthandDesign.endOffset,
      verifiedExactMatch: false,
      entailmentVerdict: "supported",
      isImplicit: false,
      riskReason: null,
      debtTier: null,
      earsCriterion: null,
    });
  } else if (designDirectionMatch) {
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

  // 11. Escape Clauses, Weak Imperatives & Unachievable Absolutes (surface as Tier 2 unclear items,
  //     suppressing any "maybe ..." clause whose subject was explicitly confirmed as Out of Scope)
  const excludedTokenSet = new Set(
    exclusionMatches
      .flatMap((ex) =>
        normalizeExclusionKey(ex.quote)
          .split(/\s+/)
          .filter((w) => w.length >= 3),
      ),
  );
  const obligationSmells = allSmells.filter((smell) => {
    if (
      smell.category !== "escape_clause" &&
      smell.category !== "weak_imperative" &&
      smell.category !== "absolute"
    ) {
      return false;
    }
    if (smell.category !== "absolute" && excludedTokenSet.size > 0) {
      const smellTurn = smellTurnById.get(smell.id) ?? 1;
      const turnText = turnTextByNumber.get(smellTurn) ?? "";
      const before = turnText.slice(0, smell.startOffset);
      const after = turnText.slice(smell.endOffset);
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
        nextDelims.length > 0
          ? smell.endOffset + Math.min(...nextDelims)
          : turnText.length;
      const clauseWords = turnText
        .slice(clauseStart + 1, clauseEnd)
        .toLowerCase()
        .match(/\p{L}{3,}/gu) ?? [];
      const resolvedByExclusion = clauseWords.some((w) =>
        excludedTokenSet.has(w),
      );
      if (resolvedByExclusion) {
        return false;
      }
    }
    return true;
  });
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

  const passAMs = elapsedMs(passAStartMs);

  // Run Gate 3 VERITYGATE across all extracted items
  const gate3StartMs = getNowMs();
  const verification = verifyExtractionAgainstSource(
    rawItems,
    turns,
    injectionDetected,
  );
  const gate3Ms = elapsedMs(gate3StartMs);

  // Run shared deterministic same-turn contradiction guard (conflicting deadlines / conflicting budgets)
  const passBStartMs = getNowMs();
  const detectedCurrency = detectConversationCurrency(
    turns.map((turn) => turn.rawText).join("\n"),
  );
  const initialQuestions = buildQuestions(
    verification.verifiedItems,
    isWebOrAppProject,
    detectedCurrency,
  );
  const guarded = applySameTurnContradictionGuard(
    turns,
    verification.verifiedItems,
    initialQuestions,
  );
  const passBMs = elapsedMs(passBStartMs);
  const finalItems = guarded.items;

  // Assemble candidate DraftBrief and lock unbacked fields via Gate 3 sanitizeDraftBrief
  const confirmedFeatureQuotes = deduplicateFeatureQuotes(
    matchedFeatureItems
      .filter((item) =>
        finalItems.some(
          (verified) =>
            verified.id === item.id &&
            verified.status === "confirmed" &&
            verified.verifiedExactMatch,
        ),
      )
      .map((item) => item.sourceQuote ?? "")
      .filter(Boolean),
  );

  const candidateBrief: DraftBrief = {
    projectType: activeProjectType,
    projectGoal:
      activeProjectType !== TO_BE_CONFIRMED
        ? confirmedFeatureQuotes.length > 0
          ? `${activeProjectType} (${confirmedFeatureQuotes.join(", ")})`
          : activeProjectType
        : TO_BE_CONFIRMED,
    targetDeadline: concreteDateDisplayValue ?? TO_BE_CONFIRMED,
    pageOrScopeSize:
      !hasScopeContradiction && resolvedScopeDisplayValue
        ? resolvedScopeDisplayValue
        : TO_BE_CONFIRMED,
    contentOwner: responsibilityDisplayValue ?? TO_BE_CONFIRMED,
    budgetConstraint:
      guarded.reconciledBudgetValue ?? budgetDisplayValue ?? TO_BE_CONFIRMED,
    definitionOfDone: acceptanceDisplayValue ?? TO_BE_CONFIRMED,
    confirmedConstraints: confirmedConstraintQuotes,
    outOfScopeExclusions: exclusionMatches.map((entry) => entry.quote),
  };

  const sanitizedBrief = sanitizeDraftBrief(candidateBrief, finalItems);
  const rawChecklist = buildChecklist(finalItems, isWebOrAppProject);
  const enforced = enforceBriefInvariants({
    items: finalItems,
    draftBrief: sanitizedBrief,
    checklist: rawChecklist,
    questions: guarded.questions,
    turns,
  });

  const latestTurnNumber = turns[turns.length - 1]?.turnNumber ?? 1;
  const stateTransitions = computeStateTransitions(
    previousItems,
    enforced.items,
    latestTurnNumber,
  );

  const totalMs = elapsedMs(pipelineStartMs);

  const response: BriefAnalysisResponse = {
    turns,
    lintSmells: allSmells,
    items: enforced.items,
    draftBrief: enforced.draftBrief,
    checklist: enforced.checklist,
    questions: enforced.questions,
    decisionDebt: enforced.decisionDebt,
    auditMetrics: {
      ...verification.auditMetrics,
      totalConfirmed: enforced.items.filter((i) => i.status === "confirmed")
        .length,
      verifiedQuotes: enforced.items.filter((i) => i.verifiedExactMatch).length,
    },
    stateTransitions,
    mode: "deterministic_fallback",
    fallbackNotice,
    pipelineTelemetry: {
      gate1Ms,
      passAMs,
      gate3Ms,
      passBMs,
      totalMs,
      extractModel: "deterministic_offline",
      verifyModel: "deterministic_offline",
    },
  };

  return BriefAnalysisResponseSchema.parse(response);
}
