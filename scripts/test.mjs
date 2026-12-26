import { build } from "esbuild";
import { mkdirSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

mkdirSync(".run", { recursive: true });
const files = [];
for (const name of readdirSync("tests").filter((f) => f.endsWith(".test.ts"))) {
  const outfile = ".run/" + name.replace(".ts", ".cjs");
  await build({
    entryPoints: ["tests/" + name],
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    plugins: [
      {
        name: "fake-decky",
        setup(b) {
          b.onResolve({ filter: /^@decky\// }, ({ path }) => ({ path, namespace: "decky" }));
          b.onLoad({ filter: /.*/, namespace: "decky" }, () => ({
            contents:
              "export const toaster={},ConfirmModal=()=>null,showModal=()=>{};export const Router={};export const call=(...args)=>globalThis.backend(...args);export const callable=name=>(...args)=>call(name,...args);export const findModuleChild=()=>null;export const sleep=async()=>{}",
          }));
        },
      },
    ],
  });
  files.push(outfile);
}
const r = spawnSync(process.execPath, ["--test", "--test-reporter=spec", ...files], { stdio: "inherit" });
if (r.status !== 0) process.exit(1);
