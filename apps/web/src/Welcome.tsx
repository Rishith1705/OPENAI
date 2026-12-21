import { type FormEvent, useState } from "react";
import { api, session } from "./api.ts";
import { defaultProfile, useProfile } from "./ProfileForm.tsx";

export function Welcome({ onReady }: { onReady: () => void }) {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const profile = useProfile(defaultProfile);

  async function enter(path: string, body: object) {
    setBusy(true);
    setProblem("");
    try {
      session.set((await api<{ token: string }>("POST", path, body)).token);
      onReady();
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

  return (
    <main className="welcome">
      <section className="pitch">
        <p className="brand"><img src="/icon.svg" alt="" /> Genie <span>by Twiggy</span></p>
        <h1>Say what you feel like eating.</h1>
        <p>Genie finds it, checks it against your diet and allergies, and orders only after you say yes.</p>
        <blockquote>“Something spicy under ₹300 within 40 minutes, no peanuts.”</blockquote>
        <blockquote>“Kuch halka khilao, zyada teekha nahi.”</blockquote>
      </section>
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
        {problem && <p className="problem" role="alert">{problem}</p>}
        <button className="primary" disabled={busy}>{mode === "signup" ? "Create account" : "Log in"}</button>
        {mode === "signup" && (
          <button type="button" className="quiet" disabled={busy} onClick={() => enter("/eval/token", profile.value())}>
            Try it without an account, using the diet and city above
          </button>
        )}
      </form>
    </main>
  );
}
