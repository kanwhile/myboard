import { afterEach, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * คลังโน้ต (redesign ticket 09): the page is drawn in the browser, so this
 * only checks that the served bundle carries the Daily Brief notes page —
 * kind chips, masonry cards and the reading pane — with the kind colours
 * from the spec (decision lilac · lesson mint · idea sun · reference sky).
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function pageBundle(): Promise<string> {
  const html = await (await board.get("/")).text();
  const urls = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
  const bodies = await Promise.all(urls.map(async (u) => (await board.get(new URL(u, board.url).pathname)).text()));
  return bodies.join("\n");
}

test("the notes page ships kind chips, masonry cards and a reading pane", async () => {
  board = await startTestBoard();

  const bundle = await pageBundle();

  for (const hook of ["data-note-chip", "notes-masonry", "note-reader", "data-note-reader-close"]) {
    expect(bundle).toContain(hook);
  }
  // One soft background per kind, as the spec names them.
  expect(bundle).toMatch(/\.note-card\.kind-decision\s*\{[^}]*--lilac-soft/);
  expect(bundle).toMatch(/\.note-card\.kind-lesson\s*\{[^}]*--mint-soft/);
  expect(bundle).toMatch(/\.note-card\.kind-idea\s*\{[^}]*--sun-soft/);
  expect(bundle).toMatch(/\.note-card\.kind-reference\s*\{[^}]*--sky-soft/);
});
