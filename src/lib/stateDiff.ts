import type {
  EvidenceItem,
  ItemCategory,
  StateTransition,
} from "@/types/brief";

const STOPWORDS = new Set<string>([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "client",
  "constraint",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "project",
  "requirement",
  "target",
  "the",
  "to",
  "with",
]);

const TOPIC_SYNONYMS: Readonly<Record<string, string>> = {
  deadline: "timeline",
  launch: "timeline",
  timeline: "timeline",
  schedule: "timeline",
  date: "timeline",
  delivery: "timeline",
  budget: "budget",
  cost: "budget",
  price: "budget",
  pricing: "budget",
  spend: "budget",
  payment: "payment",
  payments: "payment",
  checkout: "payment",
  stripe: "payment",
  billing: "payment",
  page: "page_count",
  pages: "page_count",
  screen: "page_count",
  screens: "page_count",
  scope: "scope_size",
  size: "scope_size",
  count: "page_count",
  content: "content_owner",
  copy: "content_owner",
  assets: "content_owner",
  photos: "content_owner",
  owner: "content_owner",
  responsibility: "content_owner",
  done: "definition_of_done",
  acceptance: "definition_of_done",
  criteria: "definition_of_done",
  signoff: "definition_of_done",
  handoff: "definition_of_done",
  booking: "booking",
  appointment: "booking",
  appointments: "booking",
  calendar: "booking",
  blog: "blog",
  cms: "blog",
  login: "auth",
  portal: "auth",
  authentication: "auth",
};

const SINGLETON_CATEGORIES: ReadonlySet<ItemCategory> = new Set<ItemCategory>([
  "timeline",
  "budget",
  "responsibility",
  "acceptance",
]);

function tokenizeTopic(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOPWORDS.has(token))
    .map((token) => TOPIC_SYNONYMS[token] ?? token);

  return new Set(tokens);
}

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenJaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }

  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) {
      intersection += 1;
    }
  }

  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function scorePair(
  prev: EvidenceItem,
  curr: EvidenceItem,
  prevCategoryCount: number,
  currCategoryCount: number,
): number {
  // 1. Exact ID + category match is strongest
  if (prev.id === curr.id && prev.category === curr.category) {
    return 100;
  }

  const sameCategory = prev.category === curr.category;
  const prevNorm = normalizeTitle(prev.title);
  const currNorm = normalizeTitle(curr.title);

  // 2. Exact normalized title match
  if (sameCategory && prevNorm.length > 0 && prevNorm === currNorm) {
    return 90;
  }

  const prevTokens = tokenizeTopic(`${prev.title} ${prev.summary}`);
  const currTokens = tokenizeTopic(`${curr.title} ${curr.summary}`);
  const titleTokensPrev = tokenizeTopic(prev.title);
  const titleTokensCurr = tokenizeTopic(curr.title);

  const titleOverlap = tokenJaccard(titleTokensPrev, titleTokensCurr);
  const fullOverlap = tokenJaccard(prevTokens, currTokens);

  let sharedTitleTokens = 0;
  for (const token of titleTokensPrev) {
    if (titleTokensCurr.has(token)) {
      sharedTitleTokens += 1;
    }
  }

  // 3. Same category + topic/title similarity
  if (sameCategory && (titleOverlap >= 0.34 || fullOverlap >= 0.34 || sharedTitleTokens >= 1)) {
    return 60 + Math.round(Math.max(titleOverlap, fullOverlap) * 25);
  }

  // 4. Cross-category strong topic match ONLY on real status transitions (e.g., Payment: missing [feature] -> excluded [scope])
  //    Never cross-match two already-confirmed items of different categories (prevents pairing "timeline adjusted" scope with a timeline date!)
  if (
    !sameCategory &&
    prev.status !== curr.status &&
    (titleOverlap >= 0.45 || (sharedTitleTokens >= 1 && fullOverlap >= 0.3))
  ) {
    return 50 + Math.round(Math.max(titleOverlap, fullOverlap) * 20);
  }

  // 5. Singleton category fallback (e.g., Timeline or Budget retitled between turns)
  if (
    sameCategory &&
    SINGLETON_CATEGORIES.has(prev.category) &&
    prevCategoryCount === 1 &&
    currCategoryCount === 1
  ) {
    return 45;
  }

  // 6. Exact ID match even if category changed
  if (prev.id === curr.id) {
    return 40;
  }

  return 0;
}

/**
 * Computes real item status transitions between a prior turn's verified items
 * and the current turn's verified items (e.g., Deadline: unclear -> confirmed,
 * Payment: missing -> excluded, Page Count: missing -> confirmed).
 */
export function computeStateTransitions(
  previousItems: readonly EvidenceItem[],
  currentItems: readonly EvidenceItem[],
  latestTurnNumber: number,
): StateTransition[] {
  if (previousItems.length === 0 || currentItems.length === 0) {
    return [];
  }

  const prevCounts = new Map<ItemCategory, number>();
  for (const item of previousItems) {
    prevCounts.set(item.category, (prevCounts.get(item.category) ?? 0) + 1);
  }

  const currCounts = new Map<ItemCategory, number>();
  for (const item of currentItems) {
    currCounts.set(item.category, (currCounts.get(item.category) ?? 0) + 1);
  }

  interface ScoredCandidate {
    prevIndex: number;
    currIndex: number;
    score: number;
  }

  const candidates: ScoredCandidate[] = [];
  for (let pIdx = 0; pIdx < previousItems.length; pIdx += 1) {
    const prev = previousItems[pIdx]!;
    for (let cIdx = 0; cIdx < currentItems.length; cIdx += 1) {
      const curr = currentItems[cIdx]!;
      const score = scorePair(
        prev,
        curr,
        prevCounts.get(prev.category) ?? 0,
        currCounts.get(curr.category) ?? 0,
      );
      if (score > 0) {
        candidates.push({ prevIndex: pIdx, currIndex: cIdx, score });
      }
    }
  }

  // Greedy 1-to-1 matching by highest similarity score
  candidates.sort((a, b) => b.score - a.score);

  const matchedPrev = new Set<number>();
  const matchedCurr = new Set<number>();
  const transitions: StateTransition[] = [];

  for (const candidate of candidates) {
    if (matchedPrev.has(candidate.prevIndex) || matchedCurr.has(candidate.currIndex)) {
      continue;
    }

    matchedPrev.add(candidate.prevIndex);
    matchedCurr.add(candidate.currIndex);

    const prev = previousItems[candidate.prevIndex]!;
    const curr = currentItems[candidate.currIndex]!;

    if (prev.status !== curr.status) {
      transitions.push({
        itemId: curr.id,
        title: curr.title,
        fromStatus: prev.status,
        toStatus: curr.status,
        evidenceQuote: curr.sourceQuote ?? "",
        turnNumber: Math.max(1, curr.turnNumber > 0 ? curr.turnNumber : latestTurnNumber),
        changeType: "status_change",
        ...(prev.sourceQuote ? { fromValue: prev.sourceQuote } : {}),
        ...(curr.sourceQuote ? { toValue: curr.sourceQuote } : {}),
      });
    } else if (
      prev.status === "confirmed" &&
      curr.status === "confirmed" &&
      prev.category === curr.category &&
      curr.turnNumber > prev.turnNumber
    ) {
      const prevVal = normalizeTitle(prev.sourceQuote ?? prev.summary);
      const currVal = normalizeTitle(curr.sourceQuote ?? curr.summary);
      if (prevVal.length > 0 && currVal.length > 0 && prevVal !== currVal) {
        transitions.push({
          itemId: curr.id,
          title: curr.title,
          fromStatus: "confirmed",
          toStatus: "confirmed",
          evidenceQuote: curr.sourceQuote ?? curr.summary,
          turnNumber: Math.max(1, curr.turnNumber),
          changeType: "value_updated",
          fromValue: prev.sourceQuote ?? prev.summary,
          toValue: curr.sourceQuote ?? curr.summary,
        });
      }
    }
  }

  return transitions;
}
