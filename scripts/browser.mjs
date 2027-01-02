// Runs every browser check at once, each in its own process and browser.
// node scripts/browser.mjs [name ...] [--jobs=N]
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const jobs = Number(process.argv.find((a) => a.startsWith("--jobs="))?.slice(7)) || Math.max(1, Math.min(6, availableParallelism() >> 1));
if (!existsSync(process.env.DFSR_PREVIEW_BUILD || "dist/index.js")) throw Error("Run npm run build first");
// The names come from preview.mjs itself, so a new check cannot be forgotten here.
const flags = [...readFileSync("scripts/preview.mjs", "utf8").matchAll(/argv\.includes\("--([\w-]+)"\)/g)].map((m) => m[1]);
if (flags.length < 11 || new Set(flags).size !== flags.length) throw Error("Cannot read the checks in preview.mjs");
// The slowest first, so that the last process does not run alone.
const slow = ["preview", "languages", "combo-close", "overlay-audit", "opti-frame"];
const rank = (name) => (slow.indexOf(name) + 1 || slow.length + 1);
const checks = [
  ["preview", ["scripts/preview.mjs"]],
  ["opti-frame", ["tests/opti-frame.mjs"]],
  ...flags.map((flag) => [flag, ["scripts/preview.mjs", "--" + flag]]),
]
  .filter(([name]) => !only.length || only.includes(name))
  .sort((a, b) => rank(a[0]) - rank(b[0]));
if (!checks.length || checks.length < only.length) throw Error("Unknown check");

mkdirSync(".run/browser", { recursive: true });
const run = ([name, args]) =>
  new Promise((resolve) => {
    const started = Date.now();
    const output = [];
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      output.push(Buffer.from("\nTimed out\n"));
      child.kill();
    }, 600_000);
    child.stdout.on("data", (data) => output.push(data));
    child.stderr.on("data", (data) => output.push(data));
    child.on("error", (error) => output.push(Buffer.from(String(error))));
    child.on("close", (code) => {
      clearTimeout(timer);
      const text = Buffer.concat(output).toString();
      writeFileSync(`.run/browser/${name}.log`, text);
      const ok = code === 0;
      console.log(`${ok ? "ok  " : "FAIL"} ${name} (${Math.round((Date.now() - started) / 1000)} s)`);
      if (!ok) console.log(text);
      resolve(ok);
    });
  });
const waiting = [...checks];
const results = [];
await Promise.all(
  Array.from({ length: jobs }, async () => {
    while (waiting.length) results.push(await run(waiting.shift()));
  }),
);
const failed = results.filter((ok) => !ok).length;
console.log(`Browser: ${results.length} checks, ${results.length - failed} passed, ${failed} failed`);
if (failed || results.length !== checks.length) process.exitCode = 1;
