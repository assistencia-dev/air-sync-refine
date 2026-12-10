/** Presentation-only filters: never mutate the queried rows or change accounting totals. */
export function matchesRhGridFilters(
  row: { unit?: string | null; date?: string | null; status?: string | null },
  filters: { unit?: string; startDate?: string; endDate?: string; status?: string },
) {
  if (filters.unit && row.unit !== filters.unit) return false;
  if (filters.status && row.status !== filters.status) return false;
  const date = row.date?.slice(0, 10) ?? "";
  if (filters.startDate && (!date || date < filters.startDate)) return false;
  if (filters.endDate && (!date || date > filters.endDate)) return false;
  return true;
}

export function rhGridUnits(units: (string | null | undefined)[]) {
  return [...new Set(units.filter((unit): unit is string => Boolean(unit?.trim())))].sort((a, b) => a.localeCompare(b, "pt-BR"));
}