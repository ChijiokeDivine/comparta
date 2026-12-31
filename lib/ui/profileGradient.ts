// lib/ui/profileGradient.ts
//
// Deterministic gradient backgrounds for contact/profile avatars. Shared by
// the Contacts page and the transfer recipient picker so the same contact
// gets the same look everywhere.

type Spot = [color: string, x: number, y: number, size: number];
type Palette = { base: string; spots: Spot[] };

const PALETTES: Palette[] = [
  {
    base: "#478BFF",
    spots: [
      ["#B5D7FF", 72, 76, 60],
      ["#3272F0", 12, 12, 64],
      ["#8AC0FF", 88, 20, 50],
    ],
  },
  {
    base: "#8062FF",
    spots: [
      ["#D4C2FF", 78, 78, 56],
      ["#543CE0", 10, 10, 64],
      ["#FFA3E2", 92, 16, 46],
    ],
  },
  {
    base: "#2AB88B",
    spots: [
      ["#99F5D0", 76, 78, 56],
      ["#148260", 10, 10, 64],
      ["#B9EE5A", 92, 16, 40],
    ],
  },
  {
    base: "#F5937A",
    spots: [
      ["#FF7A85", 10, 8, 58],
      ["#FFD28A", 85, 34, 50],
      ["#57D692", 20, 92, 58],
      ["#6DA3FF", 94, 88, 46],
    ],
  },
  {
    base: "#76879E",
    spots: [
      ["#DCE4EF", 84, 14, 58],
      ["#475569", 12, 86, 62],
      ["#A8B6C8", 64, 62, 42],
    ],
  },
];

function hash(str: string) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h;
}

/** CSS `background` value for a profile avatar seeded by any stable string. */
export function profileGradient(seed: string): string {
  const palette = PALETTES[hash(seed) % PALETTES.length];
  return [
    ...palette.spots.map(
      ([color, x, y, size]) =>
        `radial-gradient(circle at ${x}% ${y}%, ${color} 0%, transparent ${size}%)`
    ),
    palette.base,
  ].join(", ");
}

const NOISE_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>
  <filter id='n'>
    <feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/>
    <feColorMatrix type='saturate' values='0'/>
  </filter>
  <rect width='100%' height='100%' filter='url(#n)'/>
</svg>`;

export const PROFILE_NOISE_URL = `url("data:image/svg+xml,${encodeURIComponent(NOISE_SVG)}")`;
