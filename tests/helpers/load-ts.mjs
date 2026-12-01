import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname, extname } from "node:path";
import { createRequire } from "node:module";
import ts from "typescript";

/** Executes actual TS modules in Node's isolated test process without a web
 * server. External integrations can be stubbed; local imports remain real. */
export function createTsLoader(root, stubs = {}) {
  const cache = new Map();
  function load(file) {
    let path = resolve(root, file);
    if (!extname(path)) path = [path + ".ts", path + ".tsx", resolve(path, "index.ts")].find(existsSync) ?? path;
    if (cache.has(path)) return cache.get(path).exports;
    const native = createRequire(path);
    if (!/\.tsx?$/.test(path)) return native(path);
    const mod = { exports: {} };
    cache.set(path, mod);
    const { outputText, diagnostics } = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
      reportDiagnostics: true,
    });
    if (diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error)) throw new Error("Invalid TypeScript: " + path);
    const require = id => {
      if (Object.hasOwn(stubs, id)) return stubs[id];
      if (id.startsWith("@/")) return load(resolve(root, "src", id.slice(2)));
      if (id.startsWith(".")) return load(resolve(dirname(path), id));
      return native(id);
    };
    new Function("require", "module", "exports", "__dirname", "__filename", outputText)(require, mod, mod.exports, dirname(path), path);
    return mod.exports;
  }
  return load;
}
