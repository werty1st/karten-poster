// Packt alles (JS, WASM, Schriften) in eine einzige HTML-Datei.
import { build } from "esbuild";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const packe = async (datei, format, plugins = []) => (await build({
  entryPoints: [datei], bundle: true, minify: true, write: false, format, platform: "browser",
  target: "es2022", external: ["module", "node:*", "fs", "path", "url"],
  loader: { ".wasm": "binary", ".woff": "binary" }, plugins,
  ...(format === "iife" && { define: { "import.meta.url": '""' } }),
})).outputFiles[0].text;

// Klassischer Worker: Modul-Worker aus einem Blob lädt Chrome bei file:// nicht
const worker = await packe("src/worker.js", "iife");
const app = await packe("src/app.js", "esm", [{ // macht den Worker als Text importierbar, so bleibt alles in einer Datei
  name: "worker-code",
  setup(b) {
    b.onResolve({ filter: /^worker-code$/ }, () => ({ path: "worker-code", namespace: "worker" }));
    b.onLoad({ filter: /.*/, namespace: "worker" }, () => ({ contents: worker, loader: "text" }));
  },
}]);
const js = app.replaceAll("</script", "<\\/script");
const b64 = (g) => readFileSync(`node_modules/@fontsource/overpass/files/overpass-latin-${g}-normal.woff`, "base64");
const html = readFileSync("src/vorlage.html", "utf8")
  .replace("/*FONTS*/", () => [400, 700, 800].map((g) =>
    `@font-face{font-family:Overpass;font-weight:${g};src:url(data:font/woff;base64,${b64(g)})}`).join(""))
  .replace(/<!--VORLAGE-->.*<!--\/VORLAGE-->/, "")
  .replace("/*APP*/", () => js);
writeFileSync("../karten-poster.html", html);

// Lizenztexte der eingebauten Bibliotheken und der Schrift mitliefern
const pakete = Object.keys(JSON.parse(readFileSync("package-lock.json", "utf8")).packages)
  .filter((p) => p && !/node_modules\/(@esbuild\/|esbuild$)/.test(p));
writeFileSync("../lizenzen.txt", pakete.map((p) => {
  const datei = readdirSync(p).find((n) => /^licen[sc]e/i.test(n));
  if (!datei) throw new Error(`Lizenztext fehlt: ${p}`);
  return `=== ${p.replace("node_modules/", "")} ===\n\n${readFileSync(`${p}/${datei}`, "utf8").trim()}\n`;
}).join("\n\n"));
console.log(`karten-poster.html: ${(html.length / 1e6).toFixed(1)} MB`);
