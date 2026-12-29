import assert from "node:assert/strict";
import { test } from "node:test";
import { mapAxis, mapSpots } from "./people-map";

test("percentages zoom in on the range people are in and never pass 100", () => {
  assert.deepEqual(mapAxis("rate", [70, 87, 100]), { min: 70, max: 100, ticks: [70, 80, 90, 100] });
  assert.deepEqual(mapAxis("rate", [100, 100]), { min: 95, max: 100, ticks: [95, 100] });
  assert.deepEqual(mapAxis("rate", [0, 0]), { min: 0, max: 5, ticks: [0, 5] });
});

test("days and counts start at 0 and cover every figure", () => {
  assert.deepEqual(mapAxis("count", [1, 3]), { min: 0, max: 3, ticks: [0, 1, 2, 3] });
  assert.deepEqual(mapAxis("days", [2.5, 11.2]), { min: 0, max: 15, ticks: [0, 5, 10, 15] });
});

const apart = (spots: { x: number; row: number }[], width: number) =>
  spots.every((a, i) => spots.every((b, j) => i >= j || a.row !== b.row || Math.abs(a.x - b.x) >= width));

test("a few people each keep their own marker and never touch", () => {
  const { spots, rows } = mapSpots([0, 10, 20, 200, 205, 500].map((x, i) => ({ id: String(i), x })), 40, 3);
  assert.equal(rows, 3);
  assert.equal(spots.length, 6);
  assert.ok(apart(spots, 40));
});

test("a crowd stays within the rows allowed, with everyone counted once and the selected person on their own", () => {
  const people = Array.from({ length: 80 }, (_, i) => ({ id: String(i), x: i < 30 ? 600 : (i * 37) % 600 }));
  const { spots, rows } = mapSpots(people, 32, 3, "7");
  assert.equal(rows, 3);
  assert.ok(spots.every((s) => s.row < 3));
  assert.ok(apart(spots, 32));
  assert.deepEqual(spots.flatMap((s) => s.ids).sort(), people.map((p) => p.id).sort());
  assert.ok(spots.some((s) => s.ids.length === 1 && s.ids[0] === "7"));
});
