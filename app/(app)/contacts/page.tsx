// app/(app)/contacts/page.tsx
"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Pencil, Send as SendIcon } from "lucide-react";

interface Contact {
  id: string;
  displayName: string;
  identifier: string;
  identifierType: "USERNAME" | "ADDRESS";
  notes: string | null;
  lastPaidAt: string | null;
}

/* ---------- Grain / noise ---------- */
const NOISE_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'>
  <filter id='n'>
    <feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/>
    <feColorMatrix type='saturate' values='0'/>
  </filter>
  <rect width='100%' height='100%' filter='url(#n)'/>
</svg>`;
const NOISE_URL = `url("data:image/svg+xml,${encodeURIComponent(NOISE_SVG)}")`;

/* ---------- Avatar gradient palettes ---------- */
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

function paletteForContact(contact: Contact): Palette {
  return PALETTES[hash(`${contact.id}:${contact.identifier}`) % PALETTES.length];
}

function paletteBackground(p: Palette) {
  return [
    ...p.spots.map(
      ([c, x, y, s]) => `radial-gradient(circle at ${x}% ${y}%, ${c} 0%, transparent ${s}%)`
    ),
    p.base,
  ].join(", ");
}

/* ---------- Helpers ---------- */
function shortenIdentifier(identifier: string, isAddress: boolean) {
  if (!isAddress) return identifier;
  const head = identifier.slice(0, 6);
  const tail = identifier.slice(-4);
  return `${head}…${tail}`;
}

function formatLastPaid(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

/* ---------- Card ---------- */
function ContactCard({ contact }: { contact: Contact }) {
  const router = useRouter();
  const palette = paletteForContact(contact);
  const lastPaid = formatLastPaid(contact.lastPaidAt);
  const isAddress = contact.identifierType === "ADDRESS";

  function handleSendPayment(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const params = new URLSearchParams({ to: contact.identifier });
    router.push(`/wallet/transfer?${params.toString()}`);
  }

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-2xl border border-[#E5E9F2] bg-white p-4  transition-all duration-200 hover:-translate-y-0.5 hover:border-[#D5DCEA] ">
      {/* top row */}
      <div className="flex items-start gap-3">
        {/* reserved profile slot — gradient + grain for now */}
        <div
          aria-hidden
          className="relative h-14 w-14 shrink-0 overflow-hidden rounded-full ring-1 ring-black/5 shadow-inner"
          style={{ background: paletteBackground(palette) }}
        >
          <div
            className="pointer-events-none absolute inset-0 opacity-25 transition-opacity duration-200 group-hover:opacity-35"
            style={{
              backgroundImage: NOISE_URL,
              backgroundSize: "120px 120px",
              mixBlendMode: "overlay",
            }}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Link
              href={`/contacts/${contact.id}/edit`}
              className="truncate text-sm font-semibold text-[#0B1E3F] hover:text-[#2A5CE6] hover:underline underline-offset-2"
              title={contact.displayName}
            >
              {contact.displayName}
            </Link>
            <span
              className={
                "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold " +
                (isAddress
                  ? "border-violet-100 bg-violet-50 text-violet-700"
                  : "border-blue-100 bg-blue-50 text-blue-700")
              }
            >
              {isAddress ? "Address" : "Username"}
            </span>
          </div>
          <p
            className="mt-1 max-w-[18ch] truncate font-mono text-xs text-[#7C8CA6]"
            title={contact.identifier}
          >
            {shortenIdentifier(contact.identifier, isAddress)}
          </p>
        </div>
      </div>

      {/* notes */}
      {contact.notes && (
        <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-[#7C8CA6]">
          {contact.notes}
        </p>
      )}

      {/* bottom row */}
      <div className="mt-auto flex items-center justify-between gap-3 pt-4">
        <span className="truncate text-[11px] text-[#9AA8BE]">
          {lastPaid ? `Last paid ${lastPaid}` : "No payments yet"}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            href={`/contacts/${contact.id}/edit`}
            title="Edit contact"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E5E9F2] bg-white text-[#7C8CA6] transition-colors hover:border-[#2A5CE6] hover:text-[#2A5CE6]"
          >
            <Pencil className="h-3.5 w-3.5" />
          </Link>
          <button
            type="button"
            onClick={handleSendPayment}
            title="Send payment to this contact"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E9F2] bg-white px-3 py-1.5 text-xs font-semibold text-[#2A5CE6] transition-colors hover:border-[#2A5CE6] hover:bg-[#2A5CE6] hover:text-white"
          >
            <SendIcon className="h-3.5 w-3.5" />
            Send
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Page ---------- */
export default function ContactsPage() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/contacts")
      .then((res) => res.json())
      .then((data) => setContacts(data.contacts ?? []))
      .catch(() => setError("Failed to load contacts"))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-[#0B1E3F]">Contacts</h1>
        <Link
          href="/contacts/new"
          className="btn-3d btn-3d--sm"
          style={
            {
              "--btn-bg": "#2A5CE6",
              "--btn-bg-hover": "#2450d1",
              "--btn-edge": "#1A3FA8",
              "--btn-edge-hover": "#17358f",
              color: "#ffffff",
            } as React.CSSProperties
          }
        >
          New contact
        </Link>
      </div>

      {error && (
        <div className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="h-[150px] animate-pulse rounded-2xl border border-[#E5E9F2] bg-white"
            />
          ))}
        </div>
      ) : contacts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#E5E9F2] bg-white px-5 py-8 text-center text-sm text-[#7C8CA6]">
          No contacts yet.{" "}
          <Link href="/contacts/new" className="font-medium text-[#2A5CE6] hover:underline">
            Add one
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {contacts.map((c) => (
            <ContactCard key={c.id} contact={c} />
          ))}
        </div>
      )}
    </div>
  );
}
