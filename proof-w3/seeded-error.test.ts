// Seeded runtime error for TREX Tier T (SPE-47758): fails at runtime.
import { test, expect } from "bun:test";
test("seeded runtime error", () => { expect(1 + 1).toBe(3); });
