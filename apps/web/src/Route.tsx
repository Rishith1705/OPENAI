import { useEffect, useState } from "react";
import type { Order } from "./api.ts";

const STAGES = [["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Cooking"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"]] as const;
const START = [46, 70], BEND = [150, 6], END = [252, 70];

/** A point on the curved road, where 0 is the restaurant and 1 is home. */
const onRoad = (t: number) => [0, 1].map((i) => (1 - t) ** 2 * START[i]! + 2 * t * (1 - t) * BEND[i]! + t ** 2 * END[i]!);

/** Draws the delivery. The rider's place comes from the order's own times, so it stays right after a reload. */
export function Route({ order }: { order: Order }) {
  const [now, setNow] = useState(Date.now);
  const at = (status: string) => Date.parse(order.timeline.find((s) => s.status === status)?.at ?? "");
  const [left, arrives] = [at("OUT_FOR_DELIVERY"), at("DELIVERED")];
  const moving = order.status !== "DELIVERED";
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [moving]);

  const reached = STAGES.findIndex(([s]) => s === order.status);
  const part = order.status === "DELIVERED" ? 1 : order.status === "OUT_FOR_DELIVERY" ? Math.min(.97, Math.max(0, (now - left) / (arrives - left))) : 0;
  const [x, y] = onRoad(part);
  const minutes = Math.max(1, Math.ceil((arrives - now) / 60_000));
  return (
    <div className={`route ${order.status.toLowerCase()}`}>
      <svg viewBox="0 0 300 100" aria-hidden="true">
        <path d="M0 100V84q75-14 150-4t150-2v22z" fill="#cfe0c4" />
        <path d={`M${START}Q${BEND} ${END}`} fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" />
        <path d={`M${START}Q${BEND} ${END}`} fill="none" stroke="#b9c4b4" strokeWidth="2" strokeDasharray="6 6" />
        <path d={`M${START}Q${BEND} ${END}`} fill="none" stroke="#f4b63f" strokeWidth="4" strokeLinecap="round" pathLength="1" strokeDasharray={`${part} 2`} opacity={part ? 1 : 0} />
        <g transform="translate(8 48)">
          <g className="steam" fill="none" stroke="#8fa196" strokeWidth="2.500" strokeLinecap="round"><path d="M12-10q-4-5 0-10" /><path d="M20-10q4-5 0-10" /></g>
          <rect y="6" width="32" height="28" rx="2" fill="#fffaf0" /><path d="M-3 8L2-6h28l5 14z" fill="#c4431f" /><path d="M5-6h7l-2 14H2zM20-6h7l3 14h-8z" fill="#fff" opacity=".85" /><rect x="11" y="17" width="10" height="17" fill="#17392b" />
        </g>
        <g transform="translate(260 48)">
          <rect y="6" width="30" height="28" rx="2" fill="#fffaf0" /><path d="M-4 9L15-9 34 9z" fill="#2f6b4f" /><rect x="10" y="17" width="10" height="17" fill="#c4431f" /><rect x="22" y="14" width="5" height="6" fill="#f4b63f" />
        </g>
        <g className="rider" style={{ transform: `translate(${x}px, ${y}px)` }}>
          <circle cx="-9" cy="3" r="5" fill="#20261f" /><circle cx="10" cy="3" r="5" fill="#20261f" /><circle cx="-9" cy="3" r="2" fill="#cfd6cd" /><circle cx="10" cy="3" r="2" fill="#cfd6cd" />
          <path d="M-13-1h16l5-9h4l1 10" fill="none" stroke="#c4431f" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
          <rect x="-16" y="-15" width="13" height="12" rx="2" fill="#f4b63f" /><path d="M1-4l-2-10 7 3" fill="none" stroke="#17392b" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" /><circle cx="0" cy="-20" r="4.500" fill="#17392b" />
        </g>
      </svg>
      <ol aria-label="Order progress">
        {STAGES.map(([key, label], i) => <li key={key} className={i <= reached ? "done" : ""} aria-current={i === reached ? "step" : undefined}>{label}</li>)}
      </ol>
      {moving && arrives > now && <p className="muted">Arrives in about {minutes} min. Delivery is simulated and sped up for this demo.</p>}
    </div>
  );
}
