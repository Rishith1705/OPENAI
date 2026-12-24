import { useState } from "react";
import { api, type ApiError, type Cart, type DishCard } from "./api.ts";
import { DishArt, VegMark } from "./DishArt.tsx";

const HEAT = ["Not spicy", "Mild", "Mild", "Medium", "Spicy", "Very spicy"];

/** Dishes Genie found. Only the newest set can be added from, because the rules may have changed since older ones. */
export function DishCards({ dishes, cart, active, onCart }: { dishes: DishCard[]; cart?: Cart; active: boolean; onCart: (cart: Cart) => void }) {
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [clash, setClash] = useState<DishCard | null>(null);

  const add = async (dish: DishCard, replaceCart = false) => {
    setBusy(dish.id);
    setProblem("");
    setClash(null);
    try {
      onCart(await api<Cart>("POST", "/cart/items", { dishId: dish.id, replaceCart }));
    } catch (err) {
      if ((err as ApiError).code === "DIFFERENT_RESTAURANT") setClash(dish);
      else setProblem((err as Error).message);
    } finally { setBusy(""); }
  };

  return (
    <div className="found">
      {active && <p className="muted">Found for you. Add one yourself, or tell Genie which you like.</p>}
      <ul className="dishes">
        {dishes.map((dish) => {
          const inCart = cart?.items.find((i) => i.dishId === dish.id)?.quantity;
          return (
            <li key={dish.id}>
              <DishArt name={dish.name} size={84} />
              <p className="what"><VegMark type={dish.vegType} /> <strong>{dish.name}</strong></p>
              <p className="muted">{dish.restaurant}</p>
              <p className="facts"><span aria-label={`Rated ${dish.rating} out of 5`}>★ {dish.rating}</span><span>{dish.eta} min</span><span>{HEAT[dish.spice]}</span></p>
              <p className="row"><strong className="cost">₹{dish.price}</strong>
                {active && <button className="secondary" disabled={busy !== ""} aria-label={`Add ${dish.name} from ${dish.restaurant}`} onClick={() => add(dish)}>
                  {busy === dish.id ? "Adding…" : inCart ? `Added ${inCart}` : "Add"}</button>}
              </p>
            </li>
          );
        })}
      </ul>
      {active && clash && (
        <p className="warn row">
          <span>Your cart has dishes from {cart?.restaurant?.name ?? "another restaurant"}. Start again with {clash.name}?</span>
          <button className="secondary" onClick={() => add(clash, true)}>Start a new cart</button>
        </p>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </div>
  );
}
