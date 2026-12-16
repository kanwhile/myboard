/**
 * Build single-file `devboard` binaries (server + page + SQLite + CLI).
 *
 *   bun run build                          host target only → dist/
 *   bun run build --target all             macOS arm64/x64 + Linux x64/arm64
 *   bun run build --version 0.2.0 --outdir out --repo owner/name
 *
 * Writes `devboard-<os>-<arch>` per target, `SHA256SUMS`, `VERSION` and
 * `install.sh` (with the GitHub repo filled in when `--repo` is given).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import pkg from "../package.json";

const ALL_TARGETS = ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64"] as const;
const root = resolve(import.meta.dir, "..");

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    target: { type: "string", default: "host" },
    version: { type: "string", default: pkg.version },
    outdir: { type: "string", default: "dist" },
    repo: { type: "string" },
  },
});

const outdir = resolve(values.outdir!);
const version = values.version!;
const targets =
  values.target === "all"
    ? [...ALL_TARGETS]
    : values.target === "host"
      ? [`${process.platform}-${process.arch}`]
      : values.target!.split(",");

rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });

const sums: string[] = [];
for (const target of targets) {
  const asset = `devboard-${target}`;
  const outfile = join(outdir, asset);
  const proc = Bun.spawnSync(
    [
      process.execPath,
      "build",
      "--compile",
      "--minify",
      `--target=bun-${target}`,
      `--define`,
      `DEVBOARD_BUILD_VERSION=${JSON.stringify(version)}`,
      ...(values.repo ? ["--define", `DEVBOARD_BUILD_REPO=${JSON.stringify(values.repo)}`] : []),
      join(root, "src/main.ts"),
      "--outfile",
      outfile,
    ],
    // `bun build --compile` may leave `.*.bun-build` scratch files in its cwd.
    { cwd: outdir, stdout: "inherit", stderr: "inherit" },
  );
  if (proc.exitCode !== 0) throw new Error(`build failed for ${target}`);
  const hash = createHash("sha256").update(readFileSync(outfile)).digest("hex");
  sums.push(`${hash}  ${asset}`);
}

for (const f of readdirSync(outdir)) if (f.endsWith(".bun-build")) rmSync(join(outdir, f));

writeFileSync(join(outdir, "SHA256SUMS"), sums.join("\n") + "\n");
writeFileSync(join(outdir, "VERSION"), version + "\n");
let installer = readFileSync(join(root, "install.sh"), "utf8");
if (values.repo) installer = installer.replace('"__DEVBOARD_REPO__"', JSON.stringify(values.repo));
writeFileSync(join(outdir, "install.sh"), installer, { mode: 0o755 });
console.log(`devboard ${version} → ${outdir} (${targets.join(", ")})`);
