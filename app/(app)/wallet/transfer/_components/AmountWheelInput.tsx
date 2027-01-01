// app/(app)/wallet/transfer/_components/AmountWheelInput.tsx
//
// Amount field with odometer-style digit wheels. A real (visually hidden)
// input keeps typing, mobile keypads, paste, and form semantics intact; the
// visible layer renders each character as a rolling 0–9 wheel that spins to
// its new digit whenever the value changes.
"use client";

import { useMemo, useRef, useState } from "react";

interface AmountWheelInputProps {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
}

type DisplayToken =
  | { kind: "digit"; id: number; digit: number }
  | { kind: "char"; id: number; char: string };

function toTokens(source: string): DisplayToken[] {
  return Array.from(source).map((ch, index) => {
    if (ch >= "0" && ch <= "9") {
      return { kind: "digit", id: index, digit: ch.charCodeAt(0) - 48 };
    }
    return { kind: "char", id: index, char: ch };
  });
}

// Each cell (and the clipping window) is exactly 1.15em tall, so the strip
// of ten digits is 11.5em. The offset is applied in em rather than % on
// purpose: a percentage translateY is relative to the strip's own box, and
// inside a fixed-height flex parent the strip gets stretched down to one
// cell — which made every wheel shift by only a fraction of a digit and
// appear stuck on "0". An explicit height + em offset is independent of
// flex stretching.
const CELL_EM = 1.15;

function DigitWheel({ digit }: { digit: number }) {
  return (
    <span className="relative inline-flex h-[1.15em] w-[1ch] shrink-0 items-start justify-center overflow-hidden animate-[wheelEnter_.26s_cubic-bezier(.22,1,.36,1)] motion-reduce:animate-none">
      <span
        className="flex h-[11.5em] shrink-0 flex-col transition-transform duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform motion-reduce:transition-none"
        style={{ transform: `translateY(-${digit * CELL_EM}em)` }}
      >
        {Array.from({ length: 10 }, (_, d) => (
          <span
            key={d}
            className="flex h-[1.15em] shrink-0 items-center justify-center leading-none"
          >
            {d}
          </span>
        ))}
      </span>
    </span>
  );
}

export default function AmountWheelInput({
  value,
  onChange,
  disabled = false,
  placeholder = "0.00",
  ariaLabel = "Amount in USDC",
}: AmountWheelInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const isEmpty = value.length === 0;
  const tokens = useMemo(
    () => toTokens(isEmpty ? placeholder : value),
    [isEmpty, placeholder, value]
  );

  // Shrink a little as the number gets longer so it stays inside the field.
  const sizeClass =
    tokens.length > 10 ? "text-2xl" : tokens.length > 8 ? "text-3xl" : "text-4xl";

  function placeCaretAtEnd() {
    const el = inputRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      const end = el.value.length;
      try {
        el.setSelectionRange(end, end);
      } catch {
        // Some mobile keyboards don't allow selection changes here.
      }
    });
  }

  return (
    <label
      className={`relative inline-flex max-w-[200px] cursor-text items-center justify-center ${sizeClass} ${
        disabled ? "cursor-not-allowed opacity-50" : ""
      }`}
      onClick={placeCaretAtEnd}
    >
      {/* Real input: invisible, but owns focus, caret, keyboard and paste. */}
      <input
        ref={inputRef}
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => {
          setFocused(true);
          placeCaretAtEnd();
        }}
        onBlur={() => setFocused(false)}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="absolute inset-0 z-10 h-full w-full cursor-text bg-transparent text-4xl font-semibold text-transparent caret-transparent opacity-0 outline-none disabled:cursor-not-allowed"
      />

      {/* Visible odometer. aria-hidden — the input above carries the value. */}
      <span
        aria-hidden="true"
        className={`pointer-events-none flex items-center justify-center leading-none tabular-nums ${
          isEmpty
            ? "font-normal text-[#D8DEE9]"
            : "font-semibold tracking-tight text-[#0B1E3F]"
        }`}
      >
        {tokens.map((token) =>
          token.kind === "digit" ? (
            <DigitWheel key={token.id} digit={token.digit} />
          ) : (
            <span
              key={token.id}
              className="inline-flex h-[1.15em] w-[0.32em] shrink-0 items-center justify-center leading-none animate-[wheelEnter_.26s_cubic-bezier(.22,1,.36,1)] motion-reduce:animate-none"
            >
              {token.char}
            </span>
          )
        )}
        {focused && !disabled && (
          <span className="ml-[0.06em] inline-block h-[0.95em] w-[2px] shrink-0 animate-pulse rounded-full bg-[#2A5CE6]" />
        )}
      </span>
    </label>
  );
}
