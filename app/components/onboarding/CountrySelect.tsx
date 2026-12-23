// components/onboarding/CountrySelect.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { fetchCountries, type CountryOption } from "@/lib/countries";

interface CountrySelectProps {
  id?: string;
  value: string; // ISO 3166-1 alpha-2 code, e.g. "US"; "" when unselected
  onChange: (alpha2Code: string) => void;
  error?: string;
  required?: boolean;
}

type MenuPosition = {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  listMaxHeight: number;
};

const MENU_GAP = 8;
const MENU_VIEWPORT_PADDING = 16;
const SEARCH_AREA_HEIGHT = 61;
const LIST_MAX_HEIGHT = 264;
const LIST_MIN_HEIGHT = 132;

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function matchesCountry(country: CountryOption, normalizedQuery: string) {
  if (!normalizedQuery) return true;
  return (
    normalize(country.name).includes(normalizedQuery) ||
    country.alpha2Code.toLowerCase().includes(normalizedQuery)
  );
}

function getMenuPosition(trigger: HTMLButtonElement | null): MenuPosition | null {
  if (!trigger) return null;

  const rect = trigger.getBoundingClientRect();
  const spaceBelow =
    window.innerHeight - rect.bottom - MENU_GAP - MENU_VIEWPORT_PADDING;
  const spaceAbove = rect.top - MENU_GAP - MENU_VIEWPORT_PADDING;
  const openUp =
    spaceBelow < SEARCH_AREA_HEIGHT + LIST_MIN_HEIGHT && spaceAbove > spaceBelow;
  const availableSpace = Math.max(
    openUp ? spaceAbove : spaceBelow,
    LIST_MIN_HEIGHT,
  );
  const listMaxHeight = Math.max(
    LIST_MIN_HEIGHT,
    Math.min(LIST_MAX_HEIGHT, availableSpace - SEARCH_AREA_HEIGHT),
  );

  return {
    left: Math.max(
      MENU_VIEWPORT_PADDING,
      Math.min(
        rect.left,
        window.innerWidth - rect.width - MENU_VIEWPORT_PADDING,
      ),
    ),
    width: rect.width,
    ...(openUp
      ? { bottom: Math.max(MENU_VIEWPORT_PADDING, window.innerHeight - rect.top + MENU_GAP) }
      : { top: rect.bottom + MENU_GAP }),
    listMaxHeight,
  };
}

// Custom searchable country picker styled to match the onboarding/register
// inputs. The popover is portaled to <body> with fixed positioning so it is
// never clipped or painted underneath the form's animated fields/buttons.
export default function CountrySelect({
  id = "country",
  value,
  onChange,
  error,
  required,
}: CountrySelectProps) {
  const [countries, setCountries] = useState<CountryOption[]>([]);
  // Start "true"/"false" as the initial state itself, rather than setting
  // them synchronously inside the effect below — the effect only ever
  // touches state from inside the fetch's .then/.catch/.finally callbacks.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  // Bumped by the "Try again" button to re-run the effect below.
  const [retryToken, setRetryToken] = useState(0);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [position, setPosition] = useState<MenuPosition | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const labelId = `${id}-label`;
  const valueId = `${id}-value`;
  const listboxId = `${id}-listbox`;
  const loadErrorId = `${id}-load-error`;
  const errorId = `${id}-error`;

  useEffect(() => {
    let cancelled = false;
    fetchCountries()
      .then((data) => {
        if (cancelled) return;
        setCountries(data);
        setLoadError(false);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retryToken]);

  const normalizedQuery = normalize(query);
  const filteredCountries = useMemo(
    () => countries.filter((country) => matchesCountry(country, normalizedQuery)),
    [countries, normalizedQuery],
  );
  const selected = countries.find((country) => country.alpha2Code === value);
  const disabled = loading || loadError;

  // While open: focus search, close on outside pointerdown, and keep the
  // portaled popover anchored to the trigger as the page scrolls/resizes.
  useEffect(() => {
    if (!open) return;

    searchRef.current?.focus({ preventScroll: true });

    function updatePosition() {
      const trigger = triggerRef.current;
      const rect = trigger?.getBoundingClientRect();
      if (!trigger || !rect) return;

      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setOpen(false);
        return;
      }

      const next = getMenuPosition(trigger);
      if (next) setPosition(next);
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (
        rootRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }

    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, { passive: true });
    document.addEventListener("pointerdown", handlePointerDown);

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open]);

  // Keep the active option visible as keyboard navigation moves through
  // the list. The list itself is the only scroll container affected.
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const option = document.getElementById(
      `${listboxId}-option-${activeIndex}`,
    );
    option?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, listboxId, open]);

  function retry() {
    setLoading(true);
    setLoadError(false);
    setRetryToken((token) => token + 1);
  }

  function openList() {
    if (disabled || countries.length === 0) return;
    const nextPosition = getMenuPosition(triggerRef.current);
    if (!nextPosition) return;

    const selectedIndex = countries.findIndex(
      (country) => country.alpha2Code === value,
    );
    setPosition(nextPosition);
    setQuery("");
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  }

  function closeList(restoreFocus = false) {
    setOpen(false);
    setQuery("");
    setActiveIndex(-1);
    if (restoreFocus) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }

  function toggleList() {
    if (open) closeList();
    else openList();
  }

  function commit(country: CountryOption) {
    onChange(country.alpha2Code);
    closeList(true);
  }

  function handleQueryChange(nextQuery: string) {
    setQuery(nextQuery);
    const normalized = normalize(nextQuery);
    const matches = countries.filter((country) =>
      matchesCountry(country, normalized),
    );
    setActiveIndex(matches.length > 0 ? 0 : -1);
  }

  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) openList();
      return;
    }

    if (event.key === "Escape" && open) {
      event.preventDefault();
      closeList(true);
    }
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filteredCountries.length === 0) return;
      setActiveIndex((current) =>
        current < 0 || current >= filteredCountries.length - 1 ? 0 : current + 1,
      );
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filteredCountries.length === 0) return;
      setActiveIndex((current) =>
        current <= 0 ? filteredCountries.length - 1 : current - 1,
      );
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (activeIndex >= 0 && filteredCountries[activeIndex]) {
        commit(filteredCountries[activeIndex]);
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeList(true);
      return;
    }

    if (event.key === "Tab") {
      // Hand focus back to the trigger before the browser performs its
      // normal sequential focus move, so Tab leaves the widget naturally.
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
  }

  const activeOptionId =
    open && activeIndex >= 0 && filteredCountries[activeIndex]
      ? `${listboxId}-option-${activeIndex}`
      : undefined;
  const describedBy = loadError ? loadErrorId : error ? errorId : undefined;

  return (
    <div ref={rootRef}>
      <label
        id={labelId}
        htmlFor={id}
        className="block text-sm font-semibold text-[#0B1E3F] mb-3"
      >
        Country
      </label>

      <div className="relative mb-5">
        <button
          ref={triggerRef}
          id={id}
          type="button"
          role="combobox"
          aria-labelledby={`${labelId} ${valueId}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          disabled={disabled}
          onClick={toggleList}
          onKeyDown={handleTriggerKeyDown}
          className={`flex w-full items-center justify-between gap-3 rounded-xl border bg-white py-3 pl-4 pr-3.5 text-left text-sm transition-all md:text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2A5CE6]/25 ${
            open
              ? "border-[#2A5CE6]"
              : error
                ? "border-red-300"
                : "border-[#E5E9F2] hover:border-[#C9D4E8]"
          } disabled:cursor-not-allowed disabled:border-[#E5E9F2] disabled:bg-[#F7F8FB]`}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {selected && (
              // eslint-disable-next-line @next/next/no-img-element -- tiny flag from the countries API
              <img
                src={selected.flagSvg}
                alt=""
                aria-hidden="true"
                className="h-4 w-6 shrink-0 rounded-[2px] object-cover shadow-[0_0_0_1px_rgba(11,30,63,0.06)]"
              />
            )}
            <span
              id={valueId}
              className={`truncate ${
                selected
                  ? "font-medium text-[#0B1E3F]"
                  : "text-[#7C8CA6]"
              }`}
            >
              {selected
                ? selected.name
                : loading
                  ? "Loading countries…"
                  : loadError
                    ? "Couldn't load countries"
                    : "Select your country"}
            </span>
          </span>

          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`shrink-0 text-[#7C8CA6] transition-transform duration-200 ${
              open ? "rotate-180 text-[#2A5CE6]" : ""
            }`}
          />
        </button>
      </div>

      {loadError && (
        <p id={loadErrorId} className="mt-1.5 text-sm text-[#7C8CA6]">
          Couldn&apos;t load the country list.{" "}
          <button
            type="button"
            onClick={retry}
            className="text-[#2A5CE6] underline underline-offset-2"
          >
            Try again
          </button>
        </p>
      )}
      {error && !loadError && (
        <p id={errorId} className="mt-1.5 text-sm text-red-600">
          {error}
        </p>
      )}

      <span className="sr-only" role="status" aria-live="polite">
        {open
          ? `${filteredCountries.length} ${
              filteredCountries.length === 1 ? "country" : "countries"
            } available`
          : ""}
      </span>

      {open &&
        position &&
        createPortal(
          <div
            ref={popoverRef}
            className="fixed z-[90] overflow-hidden rounded-xl border border-[#E5E9F2] bg-white shadow-[0_16px_40px_-12px_rgba(11,30,63,0.18)]"
            style={{
              left: position.left,
              width: position.width,
              top: position.top,
              bottom: position.bottom,
            }}
          >
            <div className="border-b border-[#EEF1F7] p-2.5">
              <div className="flex items-center gap-2 rounded-lg border border-transparent bg-[#F7F8FB] px-3 transition-colors focus-within:border-[#2A5CE6]">
                <Search
                  size={15}
                  aria-hidden="true"
                  className="shrink-0 text-[#7C8CA6]"
                />
                <input
                  ref={searchRef}
                  type="text"
                  role="combobox"
                  aria-label="Search countries"
                  aria-autocomplete="list"
                  aria-expanded="true"
                  aria-controls={listboxId}
                  aria-activedescendant={activeOptionId}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Search countries…"
                  value={query}
                  onChange={(event) => handleQueryChange(event.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  className="h-10 w-full bg-transparent text-sm text-[#0B1E3F] placeholder:text-[#7C8CA6] focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    tabIndex={-1}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => handleQueryChange("")}
                    className="shrink-0 rounded p-0.5 text-[#7C8CA6] transition-colors hover:text-[#0B1E3F]"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <ul
              id={listboxId}
              role="listbox"
              aria-label="Countries"
              className="overflow-y-auto p-1.5"
              style={{ maxHeight: position.listMaxHeight }}
            >
              {filteredCountries.length === 0 ? (
                <li
                  role="presentation"
                  className="px-3 py-8 text-center text-sm text-[#7C8CA6]"
                >
                  No countries found for &ldquo;{query.trim()}&rdquo;
                </li>
              ) : (
                filteredCountries.map((country, index) => {
                  const isSelected = country.alpha2Code === value;
                  const isActive = index === activeIndex;

                  return (
                    <li
                      key={country.alpha2Code}
                      id={`${listboxId}-option-${index}`}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(index)}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => commit(country)}
                      className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors ${
                        isSelected ? "font-semibold text-[#0B1E3F]" : "text-[#3E4A6B]"
                      } ${
                        isActive
                          ? isSelected
                            ? "bg-[#EEF3FF]"
                            : "bg-[#F7F8FB]"
                          : ""
                      }`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- tiny flag from the countries API */}
                      <img
                        src={country.flagSvg}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        decoding="async"
                        className="h-4 w-6 shrink-0 rounded-[2px] object-cover shadow-[0_0_0_1px_rgba(11,30,63,0.06)]"
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {country.name}
                      </span>
                      {isSelected && (
                        <Check
                          size={15}
                          strokeWidth={2.5}
                          aria-hidden="true"
                          className="shrink-0 text-[#2A5CE6]"
                        />
                      )}
                    </li>
                  );
                })
              )}
            </ul>
          </div>,
          document.body,
        )}
    </div>
  );
}
