// app/(app)/wallet/transfers/_components/TransactionCategoryTag.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  Loader2,
  Plus,
  Tag,
} from "lucide-react";

export interface CategoryOption {
  id: string;
  name: string;
  kind?: "SYSTEM" | "CUSTOM";
}

interface Props {
  transactionId: string;
  category: CategoryOption | null;
  categories: CategoryOption[];
  onChanged?: (category: CategoryOption) => void;
  onCategoryCreated?: (category: CategoryOption) => void;
}

interface MenuPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
}

export default function TransactionCategoryTag({
  transactionId,
  category,
  categories,
  onChanged,
  onCategoryCreated,
}: Props) {
  const [current, setCurrent] = useState<CategoryOption | null>(category);
  const [createdOptions, setCreatedOptions] = useState<CategoryOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const options = useMemo(() => {
    const byId = new Map<string, CategoryOption>();
    for (const c of categories) byId.set(c.id, c);
    for (const c of createdOptions) byId.set(c.id, c);
    return Array.from(byId.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [categories, createdOptions]);

  function closeMenu() {
    setOpen(false);
    setCreating(false);
    setNewName("");
  }

  function openMenu() {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.max(210, rect.width);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - rect.bottom;
    setError(null);
    setCreating(false);
    setNewName("");
    if (spaceBelow < 280 && rect.top > spaceBelow) {
      setMenuPos({
        left,
        width,
        bottom: window.innerHeight - rect.top + 6,
      });
    } else {
      setMenuPos({ left, width, top: rect.bottom + 6 });
    }
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
      setCreating(false);
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        setCreating(false);
      }
    }
    function handleViewportChange() {
      setOpen(false);
      setCreating(false);
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange);
    };
  }, [open]);

  useEffect(() => {
    if (open && creating) inputRef.current?.focus();
  }, [open, creating]);

  async function assign(categoryId: string, next: CategoryOption) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/transfers/${transactionId}/category`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Could not tag transaction");
        return;
      }
      setCurrent(next);
      onChanged?.(next);
    } catch {
      setError("Could not tag transaction");
    } finally {
      setSaving(false);
    }
  }

  async function handlePick(next: CategoryOption) {
    closeMenu();
    if (next.id === current?.id) return;
    await assign(next.id, next);
  }

  async function createAndAssign(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/insights/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Could not create tag");
        return;
      }
      const created: CategoryOption = body.category;
      setCreatedOptions((prev) => [...prev, created]);
      onCategoryCreated?.(created);

      const assignRes = await fetch(`/api/transfers/${transactionId}/category`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryId: created.id }),
      });
      const assignBody = await assignRes.json().catch(() => ({}));
      if (!assignRes.ok) {
        setError(assignBody.error ?? "Could not tag transaction");
        return;
      }
      setCurrent(created);
      onChanged?.(created);
      closeMenu();
    } catch {
      setError("Could not create tag");
    } finally {
      setSaving(false);
    }
  }

  const isUntagged = !current || current.name.toLowerCase() === "untagged";

  return (
    <div
      className="inline-flex flex-col items-start gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={saving}
        onClick={() => (open ? closeMenu() : openMenu())}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Tag transaction"
        className={`inline-flex items-center gap-1.5 rounded-full border py-1.5 pl-2.5 pr-2 text-[11px] font-medium outline-none transition-colors focus-visible:border-[#0B1E3F] disabled:opacity-60 ${
          isUntagged
            ? "border-dashed border-[#E5E9F2] bg-white text-[#7C8CA6]"
            : "border-[#E5E9F2] bg-white text-[#0B1E3F]"
        } ${open ? "border-[#0B1E3F]" : ""}`}
      >
        {saving ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#7C8CA6]" />
        ) : (
          <Tag className="h-3 w-3 shrink-0 text-[#7C8CA6]" />
        )}
        <span className="max-w-[110px] truncate">
          {current ? current.name : "Untagged"}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`h-3 w-3 shrink-0 text-[#7C8CA6] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {!open && error ? (
        <span className="text-[10px] text-red-600">{error}</span>
      ) : null}

      {open && menuPos
        ? createPortal(
            <div
              ref={menuRef}
              role="listbox"
              aria-label="Tags"
              style={{
                position: "fixed",
                left: menuPos.left,
                width: menuPos.width,
                top: menuPos.top,
                bottom: menuPos.bottom,
              }}
              className="z-[80] overflow-hidden rounded-xl border border-[#E5E9F2] bg-white p-1 shadow-[0_12px_32px_rgba(11,30,63,0.12)]"
            >
              {creating ? (
                <form onSubmit={createAndAssign} className="space-y-2 p-1.5">
                  <input
                    ref={inputRef}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    maxLength={60}
                    placeholder="Tag name"
                    className="w-full rounded-lg border border-[#E5E9F2] bg-white px-2.5 py-1.5 text-xs text-[#0B1E3F] outline-none placeholder:text-[#A0AEC0] focus:border-[#0B1E3F]"
                  />
                  {error ? (
                    <p className="text-[10px] text-red-600">{error}</p>
                  ) : null}
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setCreating(false);
                        setError(null);
                        setNewName("");
                      }}
                      className="rounded-lg px-2.5 py-1.5 text-[11px] text-[#7C8CA6] transition-colors hover:bg-[#F7F8FB] hover:text-[#0B1E3F]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving || !newName.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1E3F] px-3 py-1.5 text-[11px] font-medium text-white transition-opacity disabled:opacity-40"
                    >
                      {saving ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : null}
                      Save
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="scrollbar-hide max-h-60 overflow-y-auto">
                    {options.map((c) => {
                      const active = c.id === current?.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => void handlePick(c)}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs text-[#0B1E3F] transition-colors hover:bg-[#F7F8FB] focus-visible:bg-[#F7F8FB] focus-visible:outline-none"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <Tag className="h-3 w-3 shrink-0 text-[#7C8CA6]" />
                            <span className="truncate">{c.name}</span>
                          </span>
                          {active ? (
                            <Check className="h-3.5 w-3.5 shrink-0 text-[#0B1E3F]" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-1 border-t border-[#F2F4F8] pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setNewName("");
                        setCreating(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#0B1E3F] transition-colors hover:bg-[#F7F8FB]"
                    >
                      <Plus className="h-3 w-3 shrink-0" />
                      New tag
                    </button>
                  </div>
                  {error ? (
                    <p className="px-2.5 pb-1.5 pt-1 text-[10px] text-red-600">
                      {error}
                    </p>
                  ) : null}
                </>
              )}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
