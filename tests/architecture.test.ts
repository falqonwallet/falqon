import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { CYCLE, STEPS, phases, staticSlots } from "../components/hero/architecture.ts";

test("static hero label positions in CSS match the projected 3D layout", async () => {
  const css = await readFile(new URL("../styles/global.css", import.meta.url), "utf8");
  for (const [slot, { left, top }] of Object.entries(staticSlots())) {
    assert.match(css, new RegExp(`\\[data-slot="${slot}"\\] \\{[^}]*top: ${top}%`), `top for ${slot}`);
    const leftRule = slot === "feePayer" || slot === "recipient" ? `\\[data-slot="${slot}"\\] \\{ left: ${left}%` : `\\[data-slot\\] \\{ left: ${left}%`;
    assert.match(css, new RegExp(leftRule), `left for ${slot}`);
  }
});

test("hero animation loops seamlessly and steps are ordered", () => {
  const start = phases(0);
  const end = phases(CYCLE - 0.01);
  for (const key of ["sign", "target", "vector", "verified", "coinOn", "landed"] as const) {
    assert.ok(start[key] < 0.01 && end[key] < 0.01, key);
  }
  STEPS.forEach((step, i) => { if (i) assert.ok(step.start > STEPS[i - 1].start); });
});
