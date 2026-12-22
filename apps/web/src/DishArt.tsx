import type { ReactNode } from "react";

/** Flat drawings of dishes seen from above, picked by name because the dataset has no photos. All use a 64 × 64 box. */

const SPOTS = [[25, 24], [39, 22], [32, 33], [43, 34], [21, 36], [35, 44], [27, 45], [46, 26], [19, 28], [32, 17]] as const;
const spots = (n: number, r: number, fill: string, from = 0) =>
  SPOTS.slice(from, from + n).map(([x, y]) => <circle key={`${fill}${x}`} cx={x} cy={y} r={r} fill={fill} />);

const Plate = () => <><circle cx="32" cy="32" r="31" fill="#fff" /><circle cx="32" cy="32" r="30.5" fill="none" stroke="#d5d9cf" /><circle cx="32" cy="32" r="24.500" fill="#f1f2ec" /></>;
const Bowl = ({ fill }: { fill: string }) => <><circle cx="32" cy="32" r="30" fill="#c9cfc8" /><circle cx="32" cy="32" r="27.500" fill="#e8ebe5" /><circle cx="32" cy="32" r="24" fill={fill} /></>;
const Leaf = ({ x, y, turn = 0 }: { x: number; y: number; turn?: number }) =>
  <path d="M0 0c3-5 8-5 10-1-3 4-7 5-10 1z" fill="#4f9a3d" transform={`translate(${x} ${y}) rotate(${turn})`} />;

function rice(base: string, grain: string, bits: string[]) {
  return <><Plate /><path d="M12 33c0-12 9-20 20-20s21 8 20 20-9 19-20 19-20-7-20-19z" fill={base} />
    {SPOTS.map(([x, y], i) => <rect key={i} x={x - 4} y={y + 2} width="7" height="2.200" rx="1.100" fill={grain} transform={`rotate(${i * 47} ${x} ${y})`} />)}
    {bits.map((b, i) => <g key={b}>{spots(3, 2.7, b, i * 3)}</g>)}<Leaf x={30} y={30} turn={-20} /></>;
}
function curry(sauce: string, chunk: string, shape: "cube" | "round" | "none") {
  return <><Bowl fill={sauce} />
    {shape === "none" ? spots(8, 1.6, chunk) : SPOTS.slice(0, 6).map(([x, y], i) => shape === "cube"
      ? <rect key={i} x={x - 5} y={y - 5} width="10" height="10" rx="2" fill={chunk} transform={`rotate(${i * 31} ${x} ${y})`} />
      : <ellipse key={i} cx={x} cy={y} rx="6.500" ry="5" fill={chunk} transform={`rotate(${i * 40} ${x} ${y})`} />)}
    <path d="M17 40c6 7 20 9 29-1" fill="none" stroke="#fff4dc" strokeWidth="2" strokeLinecap="round" opacity=".85" /><Leaf x={28} y={29} turn={15} /></>;
}
function balls(syrup: string, ball: string, top: string) {
  return <><Bowl fill={syrup} />{[[24, 26], [40, 28], [30, 41]].map(([x, y]) =>
    <g key={x}><circle cx={x} cy={y} r="8.500" fill={ball} /><circle cx={x! - 2} cy={y! - 3} r="2" fill={top} /></g>)}</>;
}
const flatbread = <><circle cx="29" cy="34" r="19" fill="#e2a951" /><circle cx="29" cy="34" r="16" fill="#edbf6d" />{spots(6, 2.3, "#a9682a", 1)}</>;
const SideBowl = ({ fill, x = 47, y = 17 }: { fill: string; x?: number; y?: number }) => <><circle cx={x} cy={y} r="9" fill="#c9cfc8" /><circle cx={x} cy={y} r="7" fill={fill} /></>;

const thali = <><circle cx="32" cy="32" r="31" fill="#c9cfc8" /><circle cx="32" cy="32" r="28" fill="#e8ebe5" />
  <circle cx="32" cy="40" r="11" fill="#fffdf4" />{spots(2, 1.5, "#e8b84a", 5)}
  <SideBowl x={14} y={33} fill="#d8902a" /><SideBowl x={23} y={17} fill="#b8401f" /><SideBowl x={42} y={17} fill="#5b8f3b" /><SideBowl x={51} y={33} fill="#f5ead0" /></>;

/** First match wins, so more specific names come first. */
const DRAWINGS: [RegExp, ReactNode][] = [
  [/dosa/, <><Plate /><g transform="rotate(-24 32 34)"><rect x="8" y="27" width="48" height="14" rx="7" fill="#d98b2b" /><rect x="8" y="27" width="48" height="8" rx="4" fill="#efad4c" /><path d="M16 31h7M28 30h9M43 32h6" stroke="#b56a1c" strokeWidth="1.600" strokeLinecap="round" /></g><SideBowl fill="#c4531f" x={44} y={47} /><SideBowl fill="#f6f5e6" x={20} y={16} /></>],
  [/idli/, <><Plate />{[[23, 26], [22, 43], [38, 47]].map(([x, y]) => <g key={y}><circle cx={x} cy={y} r="9" fill="#e4e0cd" /><circle cx={x} cy={y! - 1} r="8" fill="#fffef6" /></g>)}<SideBowl fill="#d0701f" x={43} y={26} /></>],
  [/vada pav|dabeli|pav bhaji/, <><Plate /><rect x="11" y="20" width="21" height="25" rx="8" fill="#c97a2b" /><rect x="13" y="22" width="17" height="17" rx="7" fill="#e6a04a" /><rect x="33" y="20" width="21" height="25" rx="8" fill="#c97a2b" /><rect x="35" y="22" width="17" height="17" rx="7" fill="#e6a04a" /><path d="M13 47h39" stroke="#b8401f" strokeWidth="4" strokeLinecap="round" /><Leaf x={28} y={49} /></>],
  [/vada/, <><Plate />{[[24, 26], [40, 38]].map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="11" fill="#b56a1c" /><circle cx={x} cy={y} r="9" fill="#d98b2b" /><circle cx={x} cy={y} r="3" fill="#f1f2ec" /></g>)}<SideBowl fill="#f6f5e6" /></>],
  [/noodle/, <><Bowl fill="#d9973c" /><path d="M13 27q6-7 12 0t12 0 12 0M12 34q6-7 12 0t12 0 14 0M15 41q6-7 12 0t12 0 9 0M19 20q5-5 10 0t10 0 6 0" fill="none" stroke="#f6d07e" strokeWidth="3" strokeLinecap="round" />{spots(3, 2.5, "#d6452b")}{spots(3, 2.5, "#4f9a3d", 3)}</>],
  [/roll/, <><Plate /><g transform="rotate(-35 32 32)"><rect x="9" y="24" width="46" height="16" rx="8" fill="#e2a951" /><path d="M9 32a8 8 0 0 1 8-8h14v16H17a8 8 0 0 1-8-8z" fill="#c9cfc8" /><circle cx="49" cy="32" r="5.500" fill="#a5451f" /><circle cx="48" cy="30" r="1.800" fill="#4f9a3d" /></g></>],
  [/pani puri|bhel|sprouts/, <><Plate />{SPOTS.slice(0, 7).map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="7" fill="#d98b2b" /><circle cx={x} cy={y - 1} r="5.500" fill="#f0b558" /><circle cx={x} cy={y} r="2.700" fill="#5b7d2b" /></g>)}</>],
  [/paratha/, <><Plate />{flatbread}<SideBowl fill="#fdfbf0" /></>],
  [/chole|bhature/, <><Plate />{flatbread}<SideBowl fill="#8a4a1d" /></>],
  [/schezwan/, rice("#e0762f", "#f6b06a", ["#4f9a3d", "#b3261e"])],
  [/fried rice/, rice("#eccb84", "#fff1c9", ["#4f9a3d", "#f2a71b", "#d6452b"])],
  [/lemon rice/, rice("#f3cf3f", "#fff0a0", ["#a9682a", "#4f9a3d"])],
  [/khichdi|upma/, rice("#eac65c", "#f9e6a0", ["#4f9a3d", "#d6722b"])],
  [/biryani/, rice("#e59a35", "#fff0cd", ["#8f3d17", "#f7f3e4", "#7a2f4e"])],
  [/rice/, rice("#f6f2df", "#fff", ["#8a6a35"])],
  [/tikka salad|salad|bowl|healthy|light|halka/, <><Bowl fill="#8fbf5a" />{[[18, 22, 10], [34, 18, 60], [22, 40, -30], [38, 42, 20], [40, 28, 100]].map(([x, y, t]) => <Leaf key={x} x={x!} y={y!} turn={t} />)}{spots(4, 3.6, "#d6452b", 2)}<rect x="24" y="26" width="8" height="8" rx="2" fill="#f7efda" /><rect x="37" y="33" width="8" height="8" rx="2" fill="#f7efda" /></>],
  [/gulab/, balls("#d58b2d", "#7a3514", "#b4683a")],
  [/rasmalai/, balls("#f7e2a0", "#fffbea", "#8fb35a")],
  [/custard/, <><Bowl fill="#f9dc86" />{spots(4, 3.4, "#d6452b")}{spots(3, 3, "#6a2c5b", 4)}{spots(2, 3, "#6aa53f", 7)}</>],
  [/brownie|dessert|sweet/, <><Plate /><rect x="17" y="19" width="30" height="27" rx="4" fill="#3d1f12" /><rect x="17" y="17" width="30" height="24" rx="4" fill="#5e3220" /><path d="M20 24q6 6 12 0t12 2" stroke="#8d5636" strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="39" cy="34" r="3" fill="#d6452b" /></>],
  [/chikki/, <><Plate /><g transform="rotate(-12 32 32)"><rect x="15" y="17" width="34" height="29" rx="3" fill="#b8681d" />{spots(8, 3.4, "#efc886")}</g></>],
  [/fish/, <><Plate /><path d="M10 33c7-12 24-14 34-3l9-7c-1 6-1 13 1 19l-10-6c-11 9-27 8-34-3z" fill="#d07a27" /><path d="M24 27l3 12M32 26l3 13" stroke="#8c4a13" strokeWidth="2" strokeLinecap="round" /><circle cx="17" cy="32" r="1.800" fill="#3d1f12" /><Leaf x={28} y={47} /></>],
  [/thali|lunch|dinner|usual/, thali],
  [/dal/, curry("#8a4420", "#5f2c12", "none")],
  [/manchurian/, curry("#6d2f14", "#8f4a1f", "round")],
  [/chilli paneer|kadai paneer/, curry("#b8401f", "#fbeed0", "cube")],
  [/paneer/, curry("#e07b2e", "#fbeed0", "cube")],
  [/prawn|crab/, curry("#d9682a", "#f4a58a", "round")],
  [/butter chicken/, curry("#e07b2e", "#a9521f", "round")],
  [/chicken|mutton|rogan|meat/, curry("#9c3417", "#6d2713", "round")],
  [/spicy|teekha/, curry("#b8401f", "#fbeed0", "cube")],
  [/chaat|snack/, <><Plate />{spots(9, 5.500, "#efb053")}{spots(6, 2.2, "#4f9a3d", 2)}{spots(4, 2, "#a3241c")}</>],
];

export function DishArt({ name, size = 64, x, y }: { name: string; size?: number; x?: number; y?: number }) {
  const drawing = DRAWINGS.find(([match]) => match.test(name.toLowerCase()))?.[1] ?? thali;
  return <svg className="art" viewBox="0 0 64 64" width={size} height={size} x={x} y={y} aria-hidden="true">{drawing}</svg>;
}

/** The square mark used on Indian food packets: a green circle for veg, a brown triangle for non-veg. */
export function VegMark({ type }: { type: string }) {
  const [color, label] = type === "nonveg" ? ["#8f3d17", "Non-veg"] : type === "egg" ? ["#c98a10", "Contains egg"] : ["#23803a", "Veg"];
  return (
    <svg className="vegmark" viewBox="0 0 16 16" width="15" height="15" role="img" aria-label={label}>
      <rect x="1" y="1" width="14" height="14" rx="2" fill="#fff" stroke={color} strokeWidth="1.800" />
      {type === "nonveg" ? <path d="M8 4l4.300 7.600H3.700z" fill={color} /> : <circle cx="8" cy="8" r="3.600" fill={color} />}
    </svg>
  );
}
