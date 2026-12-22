import { env } from "./env.ts";
import { type City, CITY_CENTRES } from "./domain/cities.ts";

export type Weather = { kind: "rain" | "hot" | "cold" | "mild"; celsius: number };

const KEEP_MS = 30 * 60_000;
const RETRY_MS = 10 * 60_000;
const cache = new Map<City, { /** When to ask again. */ at: number; value: Promise<Weather | null> }>();

async function fetchWeather(city: City): Promise<Weather | null> {
  // Only the city centre is sent, never a user's address.
  const { lat, lng } = CITY_CENTRES[city];
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`open-meteo answered ${res.status}`);
    const { current } = (await res.json()) as { current: { temperature_2m: number; precipitation: number } };
    const celsius = Math.round(current.temperature_2m);
    return { celsius, kind: current.precipitation > 0 ? "rain" : celsius >= 32 ? "hot" : celsius <= 18 ? "cold" : "mild" };
  } catch (err) {
    console.warn(`Weather for ${city} unavailable:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** Current weather, remembered for half an hour. Null when it is unknown: suggestions work without it. */
export async function weatherIn(city: City): Promise<Weather | null> {
  if (env.NODE_ENV === "test") return null;
  const known = cache.get(city);
  if (known && Date.now() < known.at) return known.value;
  const value = fetchWeather(city);
  cache.set(city, { at: Date.now() + KEEP_MS, value });
  // A failure is remembered for less time, but long enough not to repeat a refused request on every visit.
  if ((await value) === null) cache.set(city, { at: Date.now() + RETRY_MS, value });
  return value;
}

export function weatherIdea(weather: Weather | null, city: string) {
  switch (weather?.kind) {
    case "rain": return `It's raining in ${city}. Something hot and spicy?`;
    case "hot": return `It's ${weather.celsius}°C in ${city}. Something light, not spicy`;
    case "cold": return `It's ${weather.celsius}°C in ${city}. Something warm and filling`;
    default: return undefined;
  }
}
