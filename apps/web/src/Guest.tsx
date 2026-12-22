import { useEffect, useState } from "react";
import { type Added, api } from "./api.ts";
import { DishArt, VegMark } from "./DishArt.tsx";
import { AllergenPicker } from "./ProfileForm.tsx";

type Dish = { id: string; name: string; price: number; vegType: string; spiceLevel: number; allergens: string[] };
type Shared = { host: string; restaurant: { name: string } | null; dishes: Dish[]; added: Added[] };

/** What friends see when they open a shared link. It needs no account. */
export function Guest({ code }: { code: string }) {
  const [shared, setShared] = useState<Shared | null>(null);
  const [name, setName] = useState("");
  const [avoid, setAvoid] = useState<string[]>([]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [gone, setGone] = useState("");

  useEffect(() => { api<Shared>("GET", `/group/${code}`).then(setShared).catch((e: Error) => setGone(e.message)); }, [code]);
  if (gone) return <main className="centre"><h1>Group order</h1><p>{gone}</p></main>;
  if (!shared) return <main className="centre"><p className="muted">Opening the group order…</p></main>;

  const add = async (dish: Dish) => {
    if (!name.trim()) return setProblem("Enter your name first, so your friends know who added what.");
    setBusy(dish.id);
    setProblem("");
    try {
      setShared(await api<Shared>("POST", `/group/${code}/items`, { guestName: name, dishId: dish.id, allergens: avoid }));
    } catch (err) { setProblem((err as Error).message); } finally { setBusy(""); }
  };
  const menu = shared.dishes.filter((d) => !d.allergens.some((a) => avoid.includes(a)));

  return (
    <main className="guest">
      <p className="brand"><img src="/icon.svg" alt="" /> Genie <span>by Twiggy</span></p>
      <h1>{shared.host === "Eval" ? "Join the group order" : `Join ${shared.host}'s order`}</h1>
      <p>{shared.restaurant ? `Pick from ${shared.restaurant.name}. Your friend reviews and pays for the order.` : "No restaurant is picked right now. Check back soon."}</p>
      <label>Your name<input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoComplete="given-name" /></label>
      <fieldset><legend>Hide dishes with</legend><AllergenPicker value={avoid} onChange={setAvoid} /></fieldset>
      {problem && <p className="problem" role="alert">{problem}</p>}
      {shared.added.length > 0 && (
        <section aria-live="polite"><h2>Added so far</h2>
          <ul className="friends">{shared.added.map((a, i) => <li key={i}><strong>{a.guest}</strong> added {a.quantity} × {a.dish}</li>)}</ul>
        </section>
      )}
      <ul className="menu">
        {menu.map((dish) => (
          <li key={dish.id}>
            <DishArt name={dish.name} size={52} />
            <span><VegMark type={dish.vegType} /> <strong>{dish.name}</strong>
              <small className="muted">{[dish.spiceLevel >= 4 ? "very spicy" : dish.spiceLevel >= 3 ? "spicy" : "mild", ...dish.allergens.map((a) => `has ${a.replaceAll("_", " ")}`)].join(", ")}</small>
            </span>
            <span>₹{dish.price}</span>
            <button className="secondary" disabled={busy !== ""} onClick={() => add(dish)}>{busy === dish.id ? "Adding…" : "Add"}</button>
          </li>
        ))}
      </ul>
    </main>
  );
}
