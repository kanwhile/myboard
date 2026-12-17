import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * ADR-0007: the runner reaches the board only over HTTP. It must not carry the
 * server, the database or the Board Core that owns it, or a runner machine
 * could start writing to a SQLite file of its own. Nothing over HTTP shows what
 * the runner imports, so this test reads the import graph of the runner's
 * entry points. It is a documented exception to the HTTP-only rule
 * (".scratch/dev-command-center/spec.md", Testing Decisions).
 */

const root = join(import.meta.dir, "..");
const runnerDir = join(root, "src/runner");

/** Board-only code: the server, its routes, the database and Board Core built on it. */
const BOARD_ONLY = [
  /^src\/server\.ts$/,
  /^src\/db\.ts$/,
  /^src\/seed\.ts$/,
  /^src\/http\//,
  /^src\/cli\/commands\.ts$/,
  /^public\//,
];

async function runnerGraph() {
  const entrypoints = readdirSync(runnerDir)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => join(runnerDir, f));
  const result = await Bun.build({ entrypoints, root, target: "bun", metafile: true });
  if (!result.success) throw new AggregateError(result.logs, "bundling the runner failed");
  return result.metafile!.inputs;
}

test("the runner does not bundle the server, its routes or the database", async () => {
  const inputs = await runnerGraph();
  const files = Object.keys(inputs);

  expect(files).toContain("src/runner/jobs.ts");
  expect(files).toContain("src/core/launcher.ts");
  expect(files.filter((f) => BOARD_ONLY.some((p) => p.test(f)))).toEqual([]);
});

test("nothing the runner bundles opens SQLite", async () => {
  const inputs = await runnerGraph();

  const opensSqlite = Object.entries(inputs)
    .filter(([, input]) => input.imports.some((i) => i.path === "bun:sqlite" || i.original === "bun:sqlite"))
    .map(([file]) => file);
  expect(opensSqlite).toEqual([]);
});
