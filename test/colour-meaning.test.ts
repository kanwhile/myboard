import { expect, test } from "bun:test";
import { HEALTH_MEANING, MEANING, NOTE_KIND_MEANING, byHealth, healthHue, meaningHue } from "../public/meaning.ts";

/**
 * DESIGN.md "What each colour means": one map per thing, so every page
 * colours a สุขภาพงาน or a note kind the same way.
 */

test("สุขภาพงาน: Blocked is coral, At Risk is sun, On Track is mint", () => {
  expect(healthHue("Blocked")).toBe("coral");
  expect(healthHue("At Risk")).toBe("sun");
  expect(healthHue("On Track")).toBe("mint");
  expect(MEANING[HEALTH_MEANING.Blocked]).toBe("danger");
  expect(MEANING[HEALTH_MEANING["At Risk"]]).toBe("warning");
  expect(MEANING[HEALTH_MEANING["On Track"]]).toBe("success");
});

test("ระบบ sort Blocked first, then At Risk, then On Track", () => {
  const list = [{ health: "On Track" as const }, { health: "Blocked" as const }, { health: "At Risk" as const }];
  expect(list.sort(byHealth).map((p) => p.health)).toEqual(["Blocked", "At Risk", "On Track"]);
});

test("note kinds: decision lilac, lesson mint, idea sun, reference sky", () => {
  expect(MEANING[NOTE_KIND_MEANING.decision]).toBe("draft");
  expect(MEANING[NOTE_KIND_MEANING.lesson]).toBe("success");
  expect(MEANING[NOTE_KIND_MEANING.idea]).toBe("warning");
  expect(MEANING[NOTE_KIND_MEANING.reference]).toBe("sky");
  expect(MEANING[NOTE_KIND_MEANING.general]).toBe("neutral");
});

test("a meaning paints cards and bars with its DESIGN.md hue", () => {
  expect(meaningHue(NOTE_KIND_MEANING.idea)).toBe("sun");
  expect(meaningHue(NOTE_KIND_MEANING.decision)).toBe("lilac");
  expect(meaningHue(NOTE_KIND_MEANING.general)).toBe("plain");
});
