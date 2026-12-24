import type { Hidden, Rules } from "./api.ts";

/** What the chat tells the rest of the page. */
export type ChatState = { rules?: Rules; hidden?: Hidden; lock: "locked" | "waiting" | "second"; total?: number; busy: boolean };

const DIET = { veg: "Vegetarian only", jain: "Jain only", eggetarian: "Vegetarian and egg", nonveg: "Anything" };
const dishes = (n: number) => `${n} ${n === 1 ? "dish" : "dishes"}`;

/** Shows the rules the server is enforcing. It only displays them: nothing here can loosen one. */
export function Safety({ chat }: { chat: ChatState }) {
  const { rules, hidden, lock, total } = chat;
  if (!rules) return null;
  const [title, detail] = {
    locked: ["Ordering is locked", "It unlocks when you say yes to a preview."],
    waiting: [`Waiting for your yes to ₹${total}`, "Any change to the cart locks it again."],
    second: [`One more yes needed for ₹${total}`, "Orders above ₹2,000 are confirmed twice."],
  }[lock];
  return (
    <section className="safety" aria-label="Safety check">
      <div className={`lock ${lock}`}>
        <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true">
          <path className="shackle" d="M7.500 11V7.500a4.500 4.500 0 0 1 9 0V11" fill="none" stroke="currentColor" strokeWidth="2.400" strokeLinecap="round" />
          <rect x="4.500" y="10.500" width="15" height="10.500" rx="3" fill="currentColor" /><circle cx="12" cy="15.700" r="1.700" fill="#17392b" />
        </svg>
        <p aria-live="polite"><strong>{title}</strong><small>{detail}</small></p>
      </div>
      <h2>Rules the server enforces</h2>
      <dl>
        <div><dt>Diet</dt><dd>{DIET[rules.diet]}</dd></div>
        <div><dt>Allergies</dt><dd>{rules.allergens.length ? `No ${rules.allergens.join(", ").replaceAll("_", " ")}` : "None"}</dd></div>
        <div><dt>Spending limit</dt><dd>{rules.limit ? `₹${rules.limit} for this order` : "None"}</dd></div>
        {hidden && <div><dt>Removed from the last search</dt><dd>{hidden.allergen + hidden.diet === 0 ? "Nothing"
          : [hidden.diet > 0 && `${dishes(hidden.diet)} (diet)`, hidden.allergen > 0 && `${dishes(hidden.allergen)} (allergies)`].filter(Boolean).join(", ")}</dd></div>}
      </dl>
    </section>
  );
}
