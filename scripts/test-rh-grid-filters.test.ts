import { describe, expect, test } from "bun:test";
import { matchesRhGridFilters, rhGridUnits } from "../src/utils/rhGridFilters";

describe("RH local grid filters", () => {
  test("unit selection is exact and an empty selection keeps every unit", () => {
    const rows = [{ unit: "Rio" }, { unit: "Rio Norte" }, { unit: null }];
    expect(rows.filter(row => matchesRhGridFilters(row, { unit: "Rio" }))).toEqual([{ unit: "Rio" }]);
    expect(rows.filter(row => matchesRhGridFilters(row, {}))).toHaveLength(3);
  });
  test("credit date range includes both limits and excludes undated rows", () => {
    const rows = [{ date: "2026-12-01" }, { date: "2026-12-10T12:00:00Z" }, { date: "2026-12-11" }, { date: null }];
    expect(rows.filter(row => matchesRhGridFilters(row, { startDate: "2026-12-01", endDate: "2026-12-10" }))).toEqual(rows.slice(0, 2));
  });
  test("unit and date combine without changing source records", () => {
    const rows = [{ unit: "Rio", date: "2026-12-10" }, { unit: "Niterói", date: "2026-12-10" }, { unit: "Rio", date: "2026-11-30" }];
    const before = JSON.stringify(rows);
    expect(rows.filter(row => matchesRhGridFilters(row, { unit: "Rio", startDate: "2026-12-01" }))).toEqual([rows[0]]);
    expect(JSON.stringify(rows)).toBe(before);
  });
  test("status filter preserves other rows when cleared", () => {
    expect(matchesRhGridFilters({ status: "descontado" }, { status: "programado" })).toBe(false);
    expect(matchesRhGridFilters({ status: "programado" }, { status: "programado" })).toBe(true);
    expect(matchesRhGridFilters({ status: "descontado" }, {})).toBe(true);
  });
  test("unit options are unique, sorted and exclude blank values", () => {
    expect(rhGridUnits(["Rio", "Niterói", "Rio", null, undefined, " "])).toEqual(["Niterói", "Rio"]);
  });
});