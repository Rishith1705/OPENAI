import { type ReactNode, useState } from "react";
import type { Diet, Profile } from "./api.ts";

const DIETS: [Diet, string][] = [["veg", "Vegetarian"], ["jain", "Jain"], ["eggetarian", "Eggetarian"], ["nonveg", "Non-vegetarian"]];
export const ALLERGENS: [string, string][] = [
  ["peanut", "Peanut"], ["tree_nut", "Tree nuts"], ["dairy", "Dairy"], ["gluten", "Gluten"],
  ["soy", "Soy"], ["egg", "Egg"], ["shellfish", "Shellfish"], ["fish", "Fish"],
];
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

export type ProfileInput = { diet: Diet; allergens: string[]; budget: number | null; city: string; addressLine?: string; lat?: number; lng?: number };
export const defaultProfile: ProfileInput = { diet: "veg", allergens: [], budget: 500, city: "Bengaluru" };

export function AllergenPicker({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  return (
    <div className="choices">
      {ALLERGENS.map(([key, label]) => (
        <label key={key} className="choice">
          <input type="checkbox" checked={value.includes(key)}
            onChange={(e) => onChange(e.target.checked ? [...value, key] : value.filter((a) => a !== key))} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

export function useProfile(initial: ProfileInput | Profile) {
  const known = ALLERGENS.map(([key]) => key);
  const [profile, setProfile] = useState<ProfileInput>(initial);
  const [other, setOther] = useState(initial.allergens.filter((a) => !known.includes(a)).join(", "));
  const set = (part: Partial<ProfileInput>) => setProfile((p) => ({ ...p, ...part }));
  const picked = profile.allergens.filter((a) => known.includes(a));

  /** The coordinates belong to the saved address, so drop them once the address or city changes. */
  const value = (): ProfileInput => {
    const moved = profile.city !== initial.city || profile.addressLine !== initial.addressLine;
    const { diet, budget, city, addressLine } = profile;
    return {
      diet, budget, city, addressLine: addressLine?.trim() || undefined,
      allergens: [...picked, ...other.split(",").map((a) => a.trim()).filter(Boolean)],
      ...(!moved && profile.lat !== undefined && { lat: profile.lat, lng: profile.lng }),
    };
  };

  const fields: ReactNode = (
    <>
      <fieldset>
        <legend>Diet</legend>
        <div className="choices">
          {DIETS.map(([key, label]) => (
            <label key={key} className="choice">
              <input type="radio" name="diet" checked={profile.diet === key} onChange={() => set({ diet: key })} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Never give me</legend>
        <AllergenPicker value={picked} onChange={(allergens) => set({ allergens })} />
        <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="Anything else, such as sesame" aria-label="Other allergens" />
      </fieldset>
      <div className="pair">
        <label>City
          <select value={profile.city} onChange={(e) => set({ city: e.target.value })}>
            {CITIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label>Usual budget (₹)
          <input type="number" min={1} max={100000} value={profile.budget ?? ""}
            onChange={(e) => set({ budget: e.target.value ? Number(e.target.value) : null })} />
        </label>
      </div>
      <label>Delivery address
        <input value={profile.addressLine ?? ""} maxLength={300} placeholder={`${profile.city} city centre`}
          onChange={(e) => set({ addressLine: e.target.value })} />
      </label>
    </>
  );
  return { fields, value, avoiding: picked, avoid: (allergens: string[]) => set({ allergens }) };
}
