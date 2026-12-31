// lib/ui/initials.ts
//
// Fallback avatar label used whenever a user has no uploaded profile picture.

export function getInitials(
  name?: string | null,
  email?: string | null
): string {
  const source = name?.trim() || email || "";
  if (!source) return "?";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return source.slice(0, 2).toUpperCase();
}
