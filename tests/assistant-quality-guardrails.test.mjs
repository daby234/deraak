import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// A static regression check; real model answer quality is measured separately.
const source = readFileSync(join(process.cwd(), "src/lib/ai/assistant-system.ts"), "utf8");
test("Arabic assistant prompt prioritizes tone, accuracy and exact response constraints", () => {
  for (const token of ["Yemeni", "Egyptian", "exactly three", "80–180", "JSON-only", "same", "check silently"]) {
    assert.ok(source.includes(token), `missing instruction: ${token}`);
  }
});
test("Assistant prompt covers observed overformatting and language mixing", () => {
  for (const token of ["Chinese", "Markdown tables", "raw HTML", "LaTeX", "one targeted question"]) {
    assert.ok(source.includes(token), `missing output guardrail: ${token}`);
  }
});
test("Assistant retains honesty and victim-protection rules", () => {
  for (const token of ["blackmail", "intimate images", "private keys", "immediate physical danger", "no browser"]) {
    assert.ok(source.includes(token), `missing safeguard: ${token}`);
  }
});
