// app/(app)/wallet/transfers/_components/TransactionCategoryTag.tsx
"use client";

import { useMemo, useState } from "react";
import { Tag, Check, X, Loader2 } from "lucide-react";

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
}

export default function TransactionCategoryTag({
  transactionId,
  category,
  categories,
  onChanged,
}: Props) {
  const [current, setCurrent] = useState<CategoryOption | null>(category);
  const [createdOptions, setCreatedOptions] = useState<CategoryOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");

  const options = useMemo(() => {
    const byId = new Map<string, CategoryOption>();
    for (const c of categories) byId.set(c.id, c);
    for (const c of createdOptions) byId.set(c.id, c);
    return Array.from(byId.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [categories, createdOptions]);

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

  async function handleSelect(value: string) {
    if (value === "__new__") {
      setCreating(true);
      setNewName("");
      return;
    }
    const next = options.find((c) => c.id === value);
    if (!next || next.id === current?.id) return;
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
      setCreating(false);
      setNewName("");
      await assign(created.id, created);
    } catch {
      setError("Could not create tag");
    } finally {
      setSaving(false);
    }
  }

  if (creating) {
    return (
      <form
        onSubmit={createAndAssign}
        className="flex items-center gap-1.5"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          maxLength={60}
          placeholder="New tag name"
          className="w-32 rounded-full border border-[#E5E9F2] bg-white px-3 py-1.5 text-[11px] text-[#0B1E3F] outline-none focus:border-[#2A5CE6]"
        />
        <button
          type="submit"
          disabled={saving || !newName.trim()}
          aria-label="Save tag"
          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0B1E3F] text-white disabled:opacity-40"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setCreating(false)}
          aria-label="Cancel"
          className="flex h-7 w-7 items-center justify-center rounded-full border border-[#E5E9F2] text-[#7C8CA6] hover:bg-[#F7F9FC]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </form>
    );
  }

  const isUntagged = !current || current.name.toLowerCase() === "untagged";

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="relative inline-flex items-center">
        {saving ? (
          <Loader2 className="pointer-events-none absolute left-2.5 h-3 w-3 animate-spin text-[#7C8CA6]" />
        ) : (
          <Tag className="pointer-events-none absolute left-2.5 h-3 w-3 text-[#7C8CA6]" />
        )}
        <select
          aria-label="Tag transaction"
          value={current?.id ?? ""}
          disabled={saving}
          onChange={(e) => void handleSelect(e.target.value)}
          className={`appearance-none rounded-full border py-1.5 pl-7 pr-3 text-[11px] font-medium outline-none transition-colors focus:border-[#2A5CE6] ${
            isUntagged
              ? "border-dashed border-[#CBD5E1] bg-white text-[#7C8CA6]"
              : "border-[#DCE5FB] bg-[#EEF2FF] text-[#2A5CE6]"
          }`}
        >
          {!current && <option value="">Untagged</option>}
          {options.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value="__new__">+ New tag…</option>
        </select>
      </div>
      {error && <span className="text-[10px] text-red-600">{error}</span>}
    </div>
  );
}
