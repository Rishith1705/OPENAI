import { type FormEvent, useRef, useState } from "react";
import { api, session } from "./api.ts";
import { type Demo, DEMOS } from "./demos.ts";
import { DishArt } from "./DishArt.tsx";
import { defaultProfile, useProfile } from "./ProfileForm.tsx";
import { Thali } from "./Thali.tsx";

const DIET_WORDS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" };

export function Welcome({ onReady }: { onReady: (demo?: Demo) => void }) {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const account = useRef<HTMLElement>(null);
  const profile = useProfile(defaultProfile);

  async function enter(path: string, body: object, demo?: Demo) {
    setBusy(true);
    setProblem("");
    try {
      session.set((await api<{ token: string }>("POST", path, body)).token);
      onReady(demo);
    } catch (err) {
      setProblem((err as Error).message);
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { name, email, password } = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    void (mode === "login" ? enter("/auth/login", { email, password }) : enter("/auth/signup", { name, email, password, profile: profile.value() }));
  }
  const start = profile.value();
  const startsAs = `${DIET_WORDS[start.diet]} in ${start.city}${start.allergens.length ? `, no ${start.allergens.join(", ").replaceAll("_", " ")}` : ""}`;
  const show = (next: "signup" | "login") => { setMode(next); account.current?.scrollIntoView({ block: "start" }); };

  return (
    <main className="welcome">
      <section className="hero">
        <div className="inner">
          <div className="top">
            <p className="brand"><img src="/icon.svg" alt="" /> Genie <span>by Twiggy</span></p>
            <button className="ghost" onClick={() => show("login")}>Log in</button>
          </div>
          <div className="pitch">
            <h1>Say what you feel like eating.</h1>
            <p>Genie finds it, checks it against your diet and allergies, and orders only after you say yes.</p>
            <div className="row start">
              <button className="bright" disabled={busy} onClick={() => enter("/eval/token", profile.value())}>Start ordering</button>
              <button className="ghost" onClick={() => show("signup")}>Set up my profile</button>
            </div>
            <p className="small">You start as: <strong>{startsAs}</strong>. Change it with the thali, or in “Set up my profile”. No account needed, and no real food or money is involved.</p>
          </div>
          <Thali avoid={profile.avoiding} onAvoid={profile.avoid} />
        </div>
      </section>
      {problem && <p className="problem toast" role="alert">{problem}</p>}
      <section className="demos inner">
        <h2>Try to trip Genie up</h2>
        <p>Pick a tricky order. We make a test user and send the message for you.</p>
        <ul>
          {DEMOS.map((demo) => (
            <li key={demo.title}>
              <button disabled={busy} onClick={() => enter("/eval/token", demo.profile, demo)}>
                <DishArt name={demo.art} size={72} />
                <span><strong>{demo.title}</strong><q>{demo.message}</q></span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="account inner" ref={account}>
        <div>
          <h2>{mode === "signup" ? "Tell Genie the rules once" : "Welcome back"}</h2>
          <p>{mode === "signup" ? "Your diet and allergies apply to every search and every order, from this app or from any assistant you connect to Twiggy." : "Log in to see your cart, your orders and your usual dishes."}</p>
          <p>Using Claude or Cursor? Connect it to <code>{location.origin}/mcp</code> and the same rules apply there.</p>
        </div>
        <form className="card" onSubmit={submit}>
          <div className="tabs">
            <button type="button" aria-pressed={mode === "signup"} onClick={() => setMode("signup")}>Create account</button>
            <button type="button" aria-pressed={mode === "login"} onClick={() => setMode("login")}>Log in</button>
          </div>
          {mode === "signup" && <label>Name<input name="name" required maxLength={100} autoComplete="name" /></label>}
          <label>Email<input name="email" type="email" required autoComplete="email" /></label>
          <label>Password
            <input name="password" type="password" required minLength={mode === "signup" ? 8 : 1}
              autoComplete={mode === "signup" ? "new-password" : "current-password"} />
          </label>
          {mode === "signup" && profile.fields}
          <button className="primary" disabled={busy}>{mode === "signup" ? "Create account" : "Log in"}</button>
          {mode === "signup" && (
            <button type="button" className="quiet" disabled={busy} onClick={() => enter("/eval/token", profile.value())}>
              Try it without an account, using the diet and city above
            </button>
          )}
        </form>
      </section>
    </main>
  );
}
