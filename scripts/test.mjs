// Bundles and runs the TypeScript tests. node scripts/test.mjs [--coverage]
import { build } from "esbuild";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const coverage = process.argv.includes("--coverage");
// These wait for real timeouts. Each part runs every n-th test on its own.
const PARTS = { "layers.test.ts": 12, "steam.test.ts": 4 };
const out = ".run/tests";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const names = readdirSync("tests").filter((f) => f.endsWith(".test.ts"));
if (!names.length) throw Error("No tests found");
// These use packages that cannot be bundled.
const files = readdirSync("tests").filter((f) => f.endsWith(".test.mjs")).map((f) => "tests/" + f);
const bundles = [];
for (const name of names) {
  if (!/^\s*test\(/m.test(readFileSync("tests/" + name, "utf8"))) throw Error(name + " contains no test");
  const parts = PARTS[name] ?? 1;
  for (let part = 0; part < parts; part++) {
    const outfile = `${out}/${name.replace(".ts", "")}${parts > 1 ? "." + part : ""}.cjs`;
    files.push(outfile);
    bundles.push(
      build({
        entryPoints: ["tests/" + name],
        outfile,
        bundle: true,
        platform: "node",
        format: "cjs",
        sourcemap: coverage ? "inline" : false,
        plugins: [
          {
            name: "fake-decky",
            setup(b) {
              b.onResolve({ filter: /^@decky\// }, ({ path }) => ({ path, namespace: "decky" }));
              b.onLoad({ filter: /.*/, namespace: "decky" }, () => ({
                contents: readFileSync("tests/decky-mock.mjs", "utf8"),
              }));
              if (parts === 1) return;
              b.onResolve({ filter: /^node:test$/ }, ({ path, namespace }) =>
                namespace === "part" ? { path, external: true } : { path, namespace: "part" },
              );
              b.onLoad({ filter: /.*/, namespace: "part" }, () => ({
                contents: `import { test as real } from "node:test"; export * from "node:test"; let n = 0;
                  export const test = (...args) => (n++ % ${parts} === ${part} ? real(...args) : undefined);`,
              }));
            },
          },
        ],
      }),
    );
  }
}
await Promise.all(bundles);
// Limits a little below the values reached when they were introduced.
const limits = ["lines=70", "branches=80", "functions=85"].map((limit) => "--test-coverage-" + limit);
const r = spawnSync(
  process.execPath,
  [
    "--test",
    "--test-reporter=spec",
    ...(coverage
      ? ["--enable-source-maps", "--experimental-test-coverage", "--test-coverage-exclude=src/locale/**", "--test-coverage-exclude=src/overlay/i18n/**", "--test-coverage-exclude=src/opti/config/ko*.ts", "--test-coverage-exclude=tests/**", ...limits]
      : []),
    ...files,
  ],
  { stdio: "inherit" },
);
if (r.status !== 0) process.exit(1);
