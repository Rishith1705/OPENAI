import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ApiError, type Cart, type Live, type Me, type Order, type Profile, stream } from "./api.ts";
import { CartPanel } from "./CartPanel.tsx";
import { Chat } from "./Chat.tsx";
import type { Demo } from "./demos.ts";
import { useProfile } from "./ProfileForm.tsx";
import { type ChatState, Safety } from "./Safety.tsx";

const STATUS: Record<string, string> = {
  ACCEPTED: "accepted your order", PREPARING: "is preparing your food", OUT_FOR_DELIVERY: "has sent your food out for delivery",
  DELIVERED: "order was delivered. Enjoy!", CANCELLED: "order was cancelled",
};
export const statusText = (order: Order) => `${order.restaurant.name} ${STATUS[order.status] ?? "got your order"}`;

function ProfileDialog({ me, onSaved, onClose }: { me: Me; onSaved: (profile: Profile) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useProfile(me.profile);
  const [problem, setProblem] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="profile-title">
      <form onSubmit={async (e) => {
        e.preventDefault();
        try {
          onSaved((await api<{ profile: Profile }>("PUT", "/me/profile", form.value())).profile);
          dialog.current?.close();
        } catch (err) { setProblem((err as Error).message); }
      }}>
        <h2 id="profile-title">Your food profile</h2>
        {form.fields}
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div className="row end">
          <button type="button" className="quiet" onClick={() => dialog.current?.close()}>Close</button>
          <button className="primary">Save profile</button>
        </div>
      </form>
    </dialog>
  );
}

export function Home({ me, demo, onProfile, onSignOut }: { me: Me; demo?: Demo; onProfile: (profile: Profile) => void; onSignOut: () => void }) {
  const [live, setLive] = useState<Live | null>(null);
  const [connected, setConnected] = useState(true);
  const [editing, setEditing] = useState(false);
  const [showCart, setShowCart] = useState(false);
  const [chat, setChat] = useState<ChatState>({ lock: "locked", busy: false });
  const [request, setRequest] = useState<{ id: number; text: string } | null>(null);
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const seen = useRef(new Map<string, string>());
  const signOut = useRef(onSignOut);
  signOut.current = onSignOut;

  const receive = useCallback((next: Live) => {
    for (const order of next.orders) {
      const before = seen.current.get(order.id);
      if (before && before !== order.status) setNote({ id: `${order.id}:${order.status}`, text: statusText(order) });
      seen.current.set(order.id, order.status);
    }
    setLive(next);
    setConnected(true);
  }, []);

  // Live updates run only while the tab is visible, so a forgotten tab does not keep the server busy.
  useEffect(() => {
    let stop = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      clearTimeout(retry);
      stop = new AbortController();
      const { signal } = stop;
      stream("GET", "/events", undefined, receive, signal).then(() => undefined, (err: ApiError) => err).then((err) => {
        if (signal.aborted) return;
        if (err?.status === 401) return signOut.current();
        setConnected(false);
        retry = setTimeout(connect, 3000);
      });
    };
    const onVisibility = () => { stop.abort(); clearTimeout(retry); if (!document.hidden) connect(); };
    connect();
    document.addEventListener("visibilitychange", onVisibility);
    return () => { stop.abort(); clearTimeout(retry); document.removeEventListener("visibilitychange", onVisibility); };
  }, [receive]);

  const count = live?.cart.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  const onCart = (cart: Cart) => setLive((l) => l && { ...l, cart });
  const review = () => { setRequest({ id: Date.now(), text: "Show me the order preview" }); setShowCart(false); };
  return (
    <div className="home">
      <header>
        <p className="brand"><img src="/icon.svg" alt="" /> Genie</p>
        <button className="profile-chip" onClick={() => setEditing(true)} title="Edit your food profile">
          <strong>{me.profile.diet === "nonveg" ? "Non-veg" : me.profile.diet}</strong>
          {me.profile.allergens.length > 0 && <span>no {me.profile.allergens.join(", ").replaceAll("_", " ")}</span>}
          <span>{me.profile.city}</span>
          <em>Edit</em>
        </button>
        <button className="cart-toggle" aria-expanded={showCart} onClick={() => setShowCart(!showCart)}>Cart{count > 0 && ` (${count})`}</button>
        <button className="quiet" onClick={onSignOut}>Log out</button>
      </header>
      {!connected && <p className="banner" role="status">Reconnecting to live updates…</p>}
      <Chat note={note} name={me.name} profile={me.profile} cart={live?.cart} demo={demo} request={request} onCart={onCart} onState={setChat} />
      <aside className={showCart ? "open" : ""} aria-label="Cart and orders">
        <Safety chat={chat} />
        <CartPanel live={live} busy={chat.busy} onReview={review} onCart={onCart} onGroup={(group) => setLive((l) => l && { ...l, group })} />
      </aside>
      {editing && <ProfileDialog me={me} onSaved={onProfile} onClose={() => setEditing(false)} />}
    </div>
  );
}
