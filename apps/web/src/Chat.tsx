import { type FormEvent, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import { api, type Cart, type Entry, type Hidden, type Preview, type Profile, type Rules, stream, type ToolNote } from "./api.ts";
import type { Demo } from "./demos.ts";
import { DishArt } from "./DishArt.tsx";
import { DishCards } from "./DishCards.tsx";
import type { ChatState } from "./Safety.tsx";
import { canListen, canSpeak, speak, useListening } from "./voice.ts";

function Trace({ tools, working }: { tools: ToolNote[]; working?: boolean }) {
  if (!tools.length) return null;
  return (
    <ol className="trace" aria-label="What Genie did">
      <li className="trace-title">What Genie did <span>(MCP tool calls)</span></li>
      {tools.map((tool, i) => (
        <li key={i} className={tool.ok ? "" : "blocked"}>{tool.summary} <code title="MCP tool">{tool.name}</code></li>
      ))}
      {working && <li className="muted">Working…</li>}
    </ol>
  );
}

function PreviewCard({ preview, second, active, onYes }: { preview: Preview; second: boolean; active: boolean; onYes: () => void }) {
  return (
    <section className="preview" aria-label="Order preview">
      <h3>{second ? "Please confirm once more" : "Your order"}</h3>
      <p className="muted">{preview.restaurant.name}</p>
      <ul>{preview.items.map((i) => <li key={i.dish_id}><DishArt name={i.name} size={34} /><span>{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></li>)}</ul>
      <p className="total"><span>Total</span><strong>₹{preview.total}</strong></p>
      <p className="muted">About {preview.eta_minutes} min to {preview.deliver_to}</p>
      {second && <p className="warn">This is above ₹2,000, so nothing is ordered until you confirm again.</p>}
      {!second && <p className="muted">Nothing is ordered until you say yes.</p>}
      {!second && preview.over_budget && <p className="warn">Over your usual ₹{preview.budget} budget.</p>}
      {active && <button className="primary" onClick={onYes}>{second ? `Yes, order for ₹${preview.total}` : "Yes, place the order"}</button>}
    </section>
  );
}

type Suggestions = { time: string; weather: { celsius: number } | null; ideas: string[] };
const foundIn = (entry: Entry) => entry.kind === "assistant" ? entry.tools.findLast((t) => t.dishes?.length)?.dishes : undefined;

export function Chat({ note, name, profile, cart, demo, request, onCart, onState }: {
  note: { id: string; text: string } | null; name: string; profile: Profile; cart?: Cart; demo?: Demo;
  /** A message sent by another part of the page, such as the cart. */
  request: { id: number; text: string } | null;
  onCart: (cart: Cart) => void; onState: (state: ChatState) => void;
}) {
  const [log, setLog] = useState<Entry[]>([]);
  const [awaitingYes, setAwaitingYes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [suggested, setSuggested] = useState<Suggestions>();
  const [rules, setRules] = useState<Rules>();
  const [watching, setWatching] = useState(Boolean(demo));
  const started = useRef(false);
  const opening = useRef(demo?.message);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState("");
  const [aloud, setAloud] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const load = () => {
    api<{ log: Entry[]; awaitingYes: boolean; rules: Rules }>("GET", "/chat").then((chat) => {
      // A message sent while this was loading is newer than what came back.
      if (started.current) return;
      setRules(chat.rules);
      setLog(chat.log);
      setAwaitingYes(chat.awaitingYes);
      if (opening.current && !chat.log.length) void send(opening.current);
    }).catch((e: Error) => setProblem(e.message));
    api<Suggestions>("GET", "/suggestions").then(setSuggested).catch(() => undefined);
  };
  useEffect(load, []);
  const firstProfile = useRef(profile);
  useEffect(() => {
    if (profile === firstProfile.current) return;
    api<{ rules: Rules }>("GET", "/chat").then((chat) => setRules(chat.rules)).catch(() => undefined);
    api<Suggestions>("GET", "/suggestions").then(setSuggested).catch(() => undefined);
  }, [profile]);
  useEffect(() => { if (request) void send(request.text); }, [request?.id]);
  useEffect(() => { if (note) setLog((l) => [...l, { kind: "status", text: note.text }]); }, [note?.id]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }, [log, busy]);

  async function send(message: string, spoken = false) {
    if (!message.trim() || busy) return;
    started.current = true;
    setDraft("");
    setProblem("");
    setBusy(true);
    setAwaitingYes(false);
    let reply = { kind: "assistant" as const, text: "", tools: [] as ToolNote[], working: true };
    let stepStart = 0;
    let cards: Entry[] = [];
    let preview = false;
    setLog((l) => [...l, { kind: "user", text: message }, reply]);
    const show = () => {
      const now: Entry[] = [{ ...reply, tools: [...reply.tools] }, ...cards];
      setLog((l) => [...l.slice(0, l.findLastIndex((e) => e.kind === "user") + 1), ...now]);
    };
    try {
      await stream("POST", "/chat", { message }, (event) => {
        if (event.type === "text") reply.text += event.text;
        else if (event.type === "rules") setRules(event.rules);
        else if (event.type === "retry") reply.text = reply.text.slice(0, stepStart);
        else if (event.type === "tool") { reply.tools.push(event); stepStart = reply.text.length; }
        else if (event.type === "preview") {
          cards = [...cards.filter((c) => c.kind !== "preview"), { kind: "preview", preview: event.preview, second: event.second }];
          preview = true;
        } else if (event.type === "order") { cards = [...cards, { kind: "order", order: event.order }]; preview = false; }
        else if (event.type === "error") setProblem(event.message);
        show();
      });
      if (spoken || aloud) speak(reply.text);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      reply = { ...reply, working: false };
      show();
      setAwaitingYes(preview);
      setBusy(false);
    }
  }

  const voice = useListening(setDraft, (text) => void send(text, true));
  const lastPreview = log.findLastIndex((e) => e.kind === "preview");
  const lastFound = log.findLastIndex((e) => foundIn(e));
  const shown = lastPreview >= 0 ? (log[lastPreview] as Extract<Entry, { kind: "preview" }>) : undefined;
  const hidden: Hidden | undefined = log.flatMap((e) => (e.kind === "assistant" ? e.tools : [])).findLast((t) => t.hidden)?.hidden;
  useEffect(() => {
    onState({ rules, hidden, busy, lock: !awaitingYes || busy || !shown ? "locked" : shown.second ? "second" : "waiting", total: shown?.preview.total });
  }, [rules, hidden, busy, awaitingYes, shown]);
  const newChat = async () => {
    try {
      await api("DELETE", "/chat");
      setLog([]);
      setAwaitingYes(false);
      setWatching(false);
      started.current = false;
      opening.current = undefined;
      load();
    } catch (err) { setProblem((err as Error).message); }
  };

  return (
    <main className="chat">
      {demo && watching && (
        <p className="watch"><span><strong>What to watch</strong> {demo.watch}</span>
          <button className="quiet" onClick={() => setWatching(false)}>Got it</button></p>
      )}
      <div className="log" aria-live="polite" aria-busy={busy}>
        {log.length === 0 && (
          <div className="empty">
            <h1>{name === "Eval user" ? "What would you like to eat?" : `What would you like to eat, ${name.split(" ")[0]}?`}</h1>
            <p>Type or speak what you feel like. Genie shows you the order before anything is placed.</p>
            {suggested && <p className="muted now">{suggested.time[0]!.toUpperCase() + suggested.time.slice(1)} in {profile.city}{suggested.weather && `, ${suggested.weather.celsius}°C outside`}</p>}
            <div className="ideas">{suggested?.ideas.map((idea) => (
              <button key={idea} onClick={() => send(idea)}><DishArt name={idea} size={56} /><span>{idea}</span></button>
            ))}</div>
          </div>
        )}
        {log.map((entry, i) => {
          if (entry.kind === "user") return <p key={i} className="said">{entry.text}</p>;
          if (entry.kind === "status") return <p key={i} className="status">{entry.text}</p>;
          if (entry.kind === "order") return <p key={i} className="placed"><DishArt name="thali" size={40} /><span><strong>Order placed</strong> with {entry.order.restaurant.name} for ₹{entry.order.total}</span></p>;
          if (entry.kind === "preview") {
            return <PreviewCard key={i} preview={entry.preview} second={entry.second} active={awaitingYes && !busy && i === lastPreview}
              onYes={() => send("Yes, place the order")} />;
          }
          const found = foundIn(entry);
          return (
            <div key={i} className="reply">
              <Trace tools={entry.tools} working={entry.working && !entry.text} />
              {entry.text ? <Markdown>{entry.text}</Markdown> : entry.working && !entry.tools.length && <p className="muted">Thinking…</p>}
              {found && !entry.working && <DishCards dishes={found} cart={cart} active={i === lastFound && !busy} onCart={onCart} />}
            </div>
          );
        })}
        <div ref={end} />
      </div>
      {(problem || voice.problem) && <p className="problem" role="alert">{problem || voice.problem}</p>}
      <form className="ask" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(draft); }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} autoFocus
          placeholder={voice.listening ? "Listening…" : awaitingYes ? "Say yes to order, or change something" : "Tell Genie what you feel like"}
          aria-label="Message Genie" />
        {canListen && (
          <button type="button" className={voice.listening ? "mic on" : "mic"} disabled={busy} aria-pressed={voice.listening}
            onClick={voice.listening ? voice.stop : voice.start}>{voice.listening ? "Stop" : "Speak"}</button>
        )}
        <button className="primary" disabled={busy || !draft.trim()}>Send</button>
      </form>
      <p className="row under">
        <button className="quiet" onClick={newChat} disabled={busy || log.length === 0}>New chat</button>
        {canSpeak && <label className="toggle"><input type="checkbox" checked={aloud}
          onChange={(e) => { setAloud(e.target.checked); if (!e.target.checked) speechSynthesis.cancel(); }} /> Read replies aloud</label>}
      </p>
    </main>
  );
}
