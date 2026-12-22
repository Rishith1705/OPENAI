import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, ApiError, type Me, session } from "./api.ts";
import { Guest } from "./Guest.tsx";
import { Home } from "./Home.tsx";
import "@fontsource-variable/bricolage-grotesque";
import type { Demo } from "./demos.ts";
import "./style.css";
import { Welcome } from "./Welcome.tsx";

function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<"loading" | "out" | "in" | "offline">(session.get() ? "loading" : "out");

  const [demo, setDemo] = useState<Demo>();

  const load = () => {
    setState("loading");
    api<Me>("GET", "/me").then((user) => { setMe(user); setState("in"); }).catch((err: ApiError) => {
      if (err.status !== 401) return setState("offline");
      session.clear();
      setState("out");
    });
  };
  useEffect(() => { if (session.get()) load(); }, []);

  const signOut = () => { session.clear(); setMe(null); setDemo(undefined); setState("out"); };
  if (state === "loading") return <main className="centre"><p className="muted">Waking Genie up…</p></main>;
  if (state === "offline") {
    return <main className="centre"><p>Could not reach Twiggy.</p><button className="primary" onClick={load}>Try again</button></main>;
  }
  if (state === "out" || !me) return <Welcome onReady={(picked) => { setDemo(picked); load(); }} />;
  return <Home key={me.id} me={me} demo={demo} onProfile={(profile) => setMe({ ...me, profile })} onSignOut={signOut} />;
}

const guestCode = /^\/g\/([\w-]+)$/.exec(location.pathname)?.[1];
createRoot(document.getElementById("root")!).render(
  <StrictMode>{guestCode ? <Guest code={guestCode} /> : <App />}</StrictMode>,
);
