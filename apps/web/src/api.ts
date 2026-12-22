export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type Profile = {
  diet: Diet; allergens: string[]; unverifiableAllergens: string[]; budget: number | null;
  addressLine: string; city: string; lat: number; lng: number;
};
export type Me = { id: string; email: string | null; name: string; profile: Profile };
export type CartItem = { dishId: string; name: string; quantity: number; unitPrice: number; lineTotal: number };
export type Cart = {
  restaurant: { id: string; name: string } | null; items: CartItem[]; total: number; etaMinutes: number | null;
  budget: number | null; overBudget: boolean; needsSecondConfirmation: boolean;
};
export type Order = {
  id: string; status: string; restaurant: { name: string }; total: number; deliverTo: string;
  items: { name: string; quantity: number }[]; timeline: { status: string; at: string }[];
};
export type Added = { guest: string; dish: string; quantity: number };
export type Group = { code: string; expiresAt: string; added: Added[] };
export type Live = { cart: Cart; group: Group | null; orders: Order[] };
export type Preview = {
  confirmation_id: string; restaurant: { name: string }; total: number; eta_minutes: number; deliver_to: string;
  over_budget: boolean; budget: number | null; items: { dish_id: string; name: string; quantity: number; line_total: number }[];
};
export type DishCard = { id: string; name: string; price: number; rating: number; spice: number; vegType: string; eta: number; restaurant: string };
export type Hidden = { allergen: number; diet: number };
export type ToolNote = { name: string; summary: string; ok: boolean; dishes?: DishCard[]; hidden?: Hidden };
/** The rules in force for this chat: the profile, tightened by what the user has said. */
export type Rules = { diet: Diet; allergens: string[]; limit: number | null };
export type Entry =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; tools: ToolNote[]; working?: boolean }
  | { kind: "preview"; preview: Preview; second: boolean }
  | { kind: "order"; order: { id: string; total: number; restaurant: { name: string } } }
  | { kind: "status"; text: string };

const TOKEN = "twiggy.token";
export const session = {
  get: () => localStorage.getItem(TOKEN),
  set: (token: string) => localStorage.setItem(TOKEN, token),
  clear: () => localStorage.removeItem(TOKEN),
};

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request(method: string, path: string, body?: unknown, signal?: AbortSignal) {
  const token = session.get();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, signal,
      headers: { ...(body !== undefined && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError(0, "Could not reach Twiggy. Check your connection and try again.");
  }
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({ error: undefined }));
    const detail = error?.issues?.map((i: { message: string }) => i.message).join(". ");
    throw new ApiError(res.status, detail || error?.message || "Something went wrong", error?.code);
  }
  return res;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await request(method, path, body);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** Reads server-sent events with fetch, because EventSource cannot send the login token. */
export async function stream(method: string, path: string, body: unknown, onEvent: (event: any) => void, signal?: AbortSignal) {
  const res = await request(method, path, body, signal);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const events = buffer.split("\n\n");
    buffer = events.pop()!;
    for (const event of events) if (event.startsWith("data: ")) onEvent(JSON.parse(event.slice(6)));
  }
}
