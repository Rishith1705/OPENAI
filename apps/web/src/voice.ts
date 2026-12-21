import { useCallback, useEffect, useRef, useState } from "react";

const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
export const canListen = Boolean(Recognition);
export const canSpeak = "speechSynthesis" in window;

/** Speech to text using the browser. The words appear as they are heard and are sent when the speaker stops. */
export function useListening(onWords: (text: string) => void, onDone: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState("");
  const active = useRef<any>(null);
  const handlers = useRef({ onWords, onDone });
  handlers.current = { onWords, onDone };

  const start = useCallback(() => {
    speechSynthesis?.cancel();
    const mic = new Recognition();
    mic.lang = "en-IN";
    mic.interimResults = true;
    let heard = "";
    mic.onresult = (event: any) => {
      heard = [...event.results].map((r: any) => r[0].transcript).join("");
      handlers.current.onWords(heard);
    };
    mic.onerror = (event: any) => {
      setProblem(event.error === "not-allowed" ? "Allow the microphone in your browser to speak to Genie."
        : event.error === "no-speech" ? "I did not hear anything. Try again." : "Voice input is not working right now.");
    };
    mic.onend = () => {
      active.current = null;
      setListening(false);
      if (heard.trim()) handlers.current.onDone(heard.trim());
    };
    setProblem("");
    active.current = mic;
    setListening(true);
    mic.start();
  }, []);
  const stop = useCallback(() => active.current?.stop(), []);
  useEffect(() => () => active.current?.abort(), []);
  return { listening, problem, start, stop };
}

export function speak(text: string) {
  if (!canSpeak) return;
  speechSynthesis.cancel();
  const words = new SpeechSynthesisUtterance(text.replace(/[*_#`]/g, "").replace(/₹\s?([\d,]+)/g, "$1 rupees"));
  words.lang = /[ऀ-ॿ]/.test(text) ? "hi-IN" : "en-IN";
  const voice = speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-") === words.lang);
  if (voice) words.voice = voice;
  speechSynthesis.speak(words);
}
