// Läuft neben der Oberfläche: lädt Kartendaten, rechnet die Flächen und erzeugt die Dateien.
import { strToU8, zipSync } from "fflate";
import Module from "manifold-3d";
import wasm from "manifold-3d/manifold.wasm";
import { parse } from "opentype.js";
import normal from "@fontsource/overpass/files/overpass-latin-400-normal.woff";
import fett from "@fontsource/overpass/files/overpass-latin-700-normal.woff";
import titel from "@fontsource/overpass/files/overpass-latin-800-normal.woff";
import { baue, dreiMf, gravurSvg, netze, posterSvg, quellePfad, stl } from "./geo.js";
import { ladeKarte, meterProGrad } from "./osm.js";

const font = (u8) => parse(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
const fonts = { normal: font(normal), fett: font(fett), titel: font(titel) };
const modul = Module({ wasmBinary: wasm, locateFile: (x) => x }).then((M) => { M.setup(); return M; });

let daten, karte, optionen, neueste = 0;

// Reichen die geladenen Daten für diesen Ausschnitt?
function abgedeckt(o, hoehe) {
  if (!daten) return false;
  const [mx, my] = meterProGrad(daten.lat);
  return Math.abs(o.lon - daten.lon) * mx + o.breite / 2 <= daten.breite / 2
    && Math.abs(o.lat - daten.lat) * my + hoehe / 2 <= daten.hoehe / 2;
}

async function zeichne(nr, o) {
  neueste = nr;
  // Kurz warten: Aufträge, die während der letzten Rechnung kamen, überholen diesen hier
  await new Promise((r) => setTimeout(r, 10));
  if (nr !== neueste) return;
  const hoehe = (o.breite * o.h) / o.b;
  if (!abgedeckt(o, hoehe)) {
    postMessage({ typ: "status", nr, text: "Lade Kartendaten …" });
    const neu = await ladeKarte(o.lat, o.lon, o.breite * 1.25, hoehe * 1.25);
    if (nr !== neueste) return;
    daten = neu;
  }
  postMessage({ typ: "status", nr, text: "Rechne …" });
  const M = await modul;
  if (nr !== neueste) return;
  const neu = baue(M, fonts, daten, o);
  karte?.frei();
  [karte, optionen] = [neu, o];
  postMessage({
    typ: "bild", nr, b: o.b, h: o.h, lat: o.lat, lon: o.lon, mm: karte.mm, svg: DATEI[o.ausgabe === "gravur" ? "gravur" : "svg"]()[1],
    fehlt: [...new Set((o.ort + o.teil + o.plz).toUpperCase())].filter((c) => !fonts.titel.charToGlyphIndex(c)),
  });
}

const packe = (dateien) => zipSync(Object.fromEntries(Object.entries(dateien).map(([n, d]) => [n, typeof d === "string" ? strToU8(d) : d])));
// Art -> [Namensende, Inhalt, Typ]
const DATEI = {
  svg: () => [".svg", posterSvg(karte, optionen.ausgabe === "druck" && optionen.quelle && quellePfad(fonts.normal, karte.b, karte.h)), "image/svg+xml"],
  gravur: () => ["-gravur.svg", gravurSvg(karte, optionen.umkehren), "image/svg+xml"],
  "3mf": () => [".3mf", packe(dreiMf(netze(karte))), "model/3mf"],
  stl: () => ["-stl.zip", packe(Object.fromEntries(netze(karte).map((n, i) => [`${i + 1}-${n.name}.stl`, stl(n)]))), "application/zip"],
};

onmessage = async ({ data: { typ, nr, o, art } }) => {
  try {
    if (typ === "zeichne") await zeichne(nr, o);
    else postMessage({ typ: "datei", datei: DATEI[art]() });
  } catch (e) {
    console.error(e);
    postMessage({ typ: "fehler", nr, text: typ === "zeichne" ? e.message : `Speichern fehlgeschlagen: ${e.message}` });
  }
};
