// The mocks are only worth something while the real packages look the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import * as mock from "./decky-mock.mjs";

const PACKAGES = ["@decky/ui", "@decky/api"];
const program = ts.createProgram(["src/index.tsx"], {
  moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021, skipLibCheck: true, noEmit: true,
  jsx: ts.JsxEmit.ReactJSX,
});
const checker = program.getTypeChecker();
function realExports(name) {
  const file = ts.resolveModuleName(name, process.cwd() + "/src/index.tsx", program.getCompilerOptions(), ts.sys).resolvedModule.resolvedFileName;
  return new Set(checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(file)))
    .filter((symbol) => (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol).flags & ts.SymbolFlags.Value)
    .map((symbol) => symbol.name));
}
const real = Object.fromEntries(PACKAGES.map((name) => [name, realExports(name)]));

/** Names imported from a package, possibly including types. */
function imported(name) {
  const found = new Set();
  for (const file of readdirSync("src", { recursive: true }).filter((f) => /\.tsx?$/.test(f))) {
    const source = ts.createSourceFile(file, readFileSync("src/" + file, "utf8"), ts.ScriptTarget.Latest);
    for (const node of source.statements) {
      if (!ts.isImportDeclaration(node) || node.moduleSpecifier.text !== name || node.importClause?.isTypeOnly) continue;
      const names = node.importClause?.namedBindings;
      // perfStore.ts searches Steam's own modules and copes with missing names.
      if (file.replaceAll("\\", "/") === "overlay/util/perfStore.ts") continue;
      assert.ok(names && ts.isNamedImports(names), file + " must import names from " + name);
      for (const item of names.elements) if (!item.isTypeOnly) found.add((item.propertyName ?? item.name).text);
    }
  }
  return found;
}
/** Keys of an object literal declared in the browser preview. */
function previewKeys(variable) {
  const source = ts.createSourceFile("preview.tsx", readFileSync("tests/preview.tsx", "utf8"), ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  for (const node of source.statements)
    if (ts.isVariableStatement(node))
      for (const item of node.declarationList.declarations)
        if (item.name.text === variable && ts.isObjectLiteralExpression(item.initializer))
          return item.initializer.properties.map((property) => property.name.text);
  throw Error("Missing " + variable);
}

/** Not covered by the preview: Steam's own library menu, its file and colour pickers, and the entry point. */
const NOT_IN_PREVIEW = {
  ui: ["ColorPickerModal", "MenuItem", "afterPatch", "fakeRenderComponent", "findInReactTree", "findInTree", "findModuleByExport"],
  api: ["definePlugin", "openFilePicker"],
};

test("the unit test mock only has names that Decky exports", () => {
  for (const name of Object.keys(mock)) assert.ok(PACKAGES.some((p) => real[p].has(name)), name);
});
test("the browser preview mocks exactly what the plugin uses, under the real names", () => {
  for (const [name, variable] of [["@decky/ui", "ui"], ["@decky/api", "api"]]) {
    const keys = previewKeys(variable);
    assert.ok(imported(name).size > 1);
    for (const key of keys) if (key !== "_version") assert.ok(real[name].has(key), variable + "." + key + " does not exist in " + name);
    assert.deepEqual([...imported(name)].filter((key) => real[name].has(key) && !keys.includes(key)).sort(), NOT_IN_PREVIEW[variable]);
  }
});
