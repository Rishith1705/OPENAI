import { DishArt } from "./DishArt.tsx";

/** Dishes and their allergens, as labelled in the dataset. */
const DISHES = [
  { name: "Veg Dum Biryani", has: ["tree_nut"] }, { name: "Kadai Paneer", has: ["dairy"] }, { name: "Medu Vada", has: [] },
  { name: "Vada Pav", has: ["gluten", "peanut"] }, { name: "Veg Hakka Noodles", has: ["gluten", "soy"] },
  { name: "Idli Sambar", has: [] }, { name: "Gulab Jamun", has: ["dairy", "gluten"] },
] as { name: string; has: string[] }[];
const TRY = [["peanut", "peanut"], ["dairy", "dairy"], ["gluten", "gluten"], ["soy", "soy"], ["tree_nut", "tree nuts"]] as const;
const words = (key: string) => key.replaceAll("_", " ");

/** Shows the main safety rule: pick an allergen and every dish that contains it is covered. */
export function Thali({ avoid, onAvoid }: { avoid: string[]; onAvoid: (avoid: string[]) => void }) {
  const why = (has: string[]) => has.filter((a) => avoid.includes(a));
  const covered = DISHES.filter((d) => why(d.has).length);
  return (
    <div className="thali">
      <svg viewBox="0 0 400 400" role="img" aria-label="A thali with seven dishes">
        <circle cx="200" cy="200" r="198" fill="#b9c1b9" /><circle cx="200" cy="200" r="190" fill="#dfe4dd" /><circle cx="200" cy="200" r="178" fill="#eef1eb" />
        {DISHES.map((dish, i) => {
          const angle = ((i - 1) / 6) * 2 * Math.PI - Math.PI / 2;
          const [cx, cy, size] = i === 0 ? [200, 200, 118] : [200 + 119 * Math.cos(angle), 200 + 119 * Math.sin(angle), 102];
          const reason = why(dish.has);
          return (
            <g key={dish.name}>
              <DishArt name={dish.name} size={size} x={cx - size / 2} y={cy - size / 2} />
              <g className={reason.length ? "lid on" : "lid"} style={{ transformOrigin: `${cx}px ${cy}px` }}>
                <circle cx={cx} cy={cy} r={size / 2 + 2} fill="#8f9a92" /><circle cx={cx} cy={cy} r={size / 2 - 2} fill="#b4beb6" />
                <path d={`M${cx - size * .34} ${cy - 6}a${size * .35} ${size * .35} 0 0 1 ${size * .3} ${-size * .28}`} fill="none" stroke="#e6ebe5" strokeWidth="5" strokeLinecap="round" />
                <circle cx={cx} cy={cy - 9} r="8" fill="#5f6b63" />
                <text x={cx} y={cy + 20} textAnchor="middle">{reason.length ? words(reason[0]!) : ""}</text>
              </g>
            </g>
          );
        })}
      </svg>
      <p className="ask-avoid">Tap what you can’t eat:</p>
      <div className="avoid" role="group" aria-label="What you can’t eat">
        {TRY.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={avoid.includes(key)}
            onClick={() => onAvoid(avoid.includes(key) ? avoid.filter((a) => a !== key) : [...avoid, key])}>No {label}</button>
        ))}
      </div>
      <p aria-live="polite">{covered.length
        ? `${covered.length} of ${DISHES.length} dishes covered. Genie never gets to suggest them.`
        : "Pick something you can't eat and see what gets covered."}</p>
    </div>
  );
}
