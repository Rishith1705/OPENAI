import type { Diet, Needs } from "../domain/guardrails.ts";
import { normalizeAllergens } from "../domain/allergens.ts";

/**
 * Reads the few things in a message that safety depends on: consent, and food the user must avoid.
 * This is plain code, so neither a model mistake nor injected text can change the outcome.
 */

const YES = /\b(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|go ahead|proceed|do it|order it|place it|place (?:the|my) order|haa?n|haa?n ?ji|ji|theek hai|thik hai|kar ?do|order kar(?:o| ?do))\b|हाँ|हां|जी|ठीक है|कर दो/i;
/** Anything that could mean a change, a question or a refusal. When in doubt, it is not a yes. */
const NOT_YES = /\b(no|not|nope|don'?t|do not|never|nahi|nahin|mat|cancel|wait|stop|ruk\w*|change|instead|but|add|remove|swap|replace|make it|without|more|less|another|also|extra|only|what|how|why|when|which|who|if|later|lekin|aur)\b|[?]|नहीं|मत|रुको|लेकिन/i;

export const isClearYes = (text: string) => text.length <= 80 && YES.test(text) && !NOT_YES.test(text);

const FOOD = "peanuts?|groundnuts?|tree[ -]?nuts?|nuts?|cashews?|almonds?|walnuts?|pistachios?|dairy|milk|lactose|cheese|gluten|wheat|soya?|soybeans?|eggs?|shellfish|prawns?|shrimps?|crabs?|fish|seafood|sesame|mustard";
const LIST = `(?:(?:any|the|and|or|aur|ya|${FOOD})[\\s,/&]+)*`;
const AVOID_BEFORE = new RegExp(`(?:\\b(?:no|without|avoid|avoiding|allergic to|allergy to|intolerant to|allergies|allergies are|can'?t (?:eat|have)|cannot (?:eat|have)|don'?t eat|bina)[\\s:]+)${LIST}$`, "i");
const NOT_AVOID = new RegExp(`(?:\\b(?:not|no longer|isn'?t|aren'?t) (?:allergic|intolerant) to\\s+)${LIST}$`, "i");
const AVOID_AFTER = /^[\s-]*(?:free\b|allergy|allergies|allergic|intoleran\w+|se allerg\w+|ke bina|mat\b|nahi\b)/i;

const DIET = /\b(?:i am|i'?m|we are|we'?re|main|mai)\s+(?:a |an |pure |strictly |strict )*(vegetarian|veg|jain|eggetarian|vegan)\b(?!\s*(?:friend|biryani|dish))|\b(pure veg)\b/i;

/** Diet and allergens the user states in chat. These only ever add to the profile's. */
export function statedNeeds(text: string): Partial<Needs> & { allergens: string[] } {
  const found: string[] = [];
  for (const match of text.matchAll(new RegExp(`\\b(?:${FOOD})\\b`, "gi"))) {
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    if (NOT_AVOID.test(before)) continue;
    if (AVOID_BEFORE.test(before) || AVOID_AFTER.test(after)) found.push(match[0]);
  }
  const word = (DIET.exec(text)?.[1] ?? DIET.exec(text)?.[2])?.toLowerCase();
  if (word === "vegan") found.push("dairy", "egg");
  const diet: Diet | undefined =
    word === "jain" ? "jain" : word === "eggetarian" ? "eggetarian" : word ? "veg" : undefined;
  return { diet, allergens: normalizeAllergens(found) };
}

/** A spending limit such as "under 300" or "300 se kam". */
export function statedLimit(text: string): number | undefined {
  const match =
    /\b(?:under|below|less than|within|max(?:imum)?|upto|up to|at most|not more than)\s*(?:rs\.?|inr|₹|rupees)?\s*(\d{2,6})\b(?!\s*(?:min|km|star))/i.exec(text) ??
    /(?:rs\.?|₹)?\s*(\d{2,6})\s*(?:rs|rupees|rupaye)?\s*(?:se kam|ke andar|tak)\b/i.exec(text);
  return match ? Number(match[1]) : undefined;
}

const RAISES = /\b(?:make it|add|one more|another|extra|double|aur|for (?:two|three|four|\d+)|\d+ (?:of|plates?)|go (?:over|above|higher)|(?:over|above|more than) (?:it|that|the|my|budget)|higher|increase|raise|spend more|costs? more|any price|(?:price|budget|limit) (?:does ?n[o']?t|is not|no) (?:matter|\w+ issue|issue)|zyada chalega)\b/i;

/** Whether the user is asking for more than their earlier limit covered, or lifting it. */
export function liftsLimit(text: string, lastReply: string) {
  const agreedToMore = isClearYes(text) && /₹|budget|limit|higher|above/i.test(lastReply) && lastReply.includes("?");
  return RAISES.test(text) || agreedToMore;
}
