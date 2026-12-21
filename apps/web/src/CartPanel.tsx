import { useState } from "react";
import { api, type Cart, type Group, type Live, type Order } from "./api.ts";
import { statusText } from "./Home.tsx";

const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

function Tracker({ order, onError }: { order: Order; onError: (text: string) => void }) {
  const reached = STAGES.indexOf(order.status);
  const canCancel = reached >= 0 && reached < STAGES.indexOf("OUT_FOR_DELIVERY");
  return (
    <li className="order">
      <p><strong>{order.restaurant.name}</strong> <span className="muted">₹{order.total}</span></p>
      <p className="muted">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
      {order.status !== "CANCELLED" && (
        <div className="progress" role="img" aria-label={`Step ${reached + 1} of ${STAGES.length}`}>
          {STAGES.map((s, i) => <span key={s} className={i <= reached ? "done" : ""} />)}
        </div>
      )}
      <p className="row"><span>{statusText(order)}</span>
        {canCancel && <button className="quiet" onClick={() =>
          api("POST", `/orders/${order.id}/cancel`).catch((e: Error) => onError(e.message))}>Cancel order</button>}
      </p>
    </li>
  );
}

export function CartPanel({ live, onCart, onGroup }: { live: Live | null; onCart: (cart: Cart) => void; onGroup: (group: Group) => void }) {
  const [problem, setProblem] = useState("");
  const [copied, setCopied] = useState(false);
  if (!live) return <p className="muted">Loading your cart…</p>;
  const { cart, group, orders } = live;

  const act = async (run: () => Promise<void>) => {
    setProblem("");
    try { await run(); } catch (err) { setProblem((err as Error).message); }
  };
  const setQuantity = (dishId: string, quantity: number) =>
    act(async () => onCart(await api<Cart>("PUT", `/cart/items/${dishId}`, { quantity })));
  const share = () => act(async () => {
    const started = group ?? (await api<Group>("POST", "/group"));
    onGroup(started);
    const url = `${location.origin}/g/${started.code}`;
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      await navigator.share({ title: "Add to our Twiggy order", url }).catch(() => undefined);
    } else {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  });

  return (
    <>
      <section>
        <h2>Cart</h2>
        {cart.items.length === 0 ? <p className="muted">Nothing here yet. Tell Genie what you feel like.</p> : (
          <>
            <p className="muted">{cart.restaurant?.name}, about {cart.etaMinutes} min</p>
            <ul className="lines">
              {cart.items.map((item) => (
                <li key={item.dishId}>
                  <span className="dish">{item.name}</span>
                  <span className="stepper">
                    <button aria-label={`One less ${item.name}`} onClick={() => setQuantity(item.dishId, item.quantity - 1)}>−</button>
                    <output>{item.quantity}</output>
                    <button aria-label={`One more ${item.name}`} disabled={item.quantity >= 50} onClick={() => setQuantity(item.dishId, item.quantity + 1)}>+</button>
                  </span>
                  <span className="price">₹{item.lineTotal}</span>
                </li>
              ))}
            </ul>
            <p className="total"><span>Total</span><strong>₹{cart.total}</strong></p>
            {cart.overBudget && <p className="warn">₹{cart.total - cart.budget!} over your usual ₹{cart.budget} budget.</p>}
            {cart.needsSecondConfirmation && <p className="warn">Above ₹2,000, Genie asks you to confirm twice.</p>}
            <button className="secondary" onClick={share}>{copied ? "Link copied" : group ? "Copy the group link" : "Order with friends"}</button>
          </>
        )}
        {group && group.added.length > 0 && (
          <ul className="friends">{group.added.map((a, i) => <li key={i}><strong>{a.guest}</strong> added {a.quantity} × {a.dish}</li>)}</ul>
        )}
        {problem && <p className="problem" role="alert">{problem}</p>}
      </section>
      {orders.length > 0 && (
        <section>
          <h2>Orders</h2>
          <ul className="orders">{orders.map((o) => <Tracker key={o.id} order={o} onError={setProblem} />)}</ul>
        </section>
      )}
    </>
  );
}
