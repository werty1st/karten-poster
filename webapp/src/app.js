import workerCode from "worker-code"; // gebautes src/worker.js als Text, siehe build.mjs
import { AUSGABEN, QUELLE } from "./geo.js";
import { meterProGrad, sucheOrt } from "./osm.js";

const $ = (id) => document.getElementById(id);
const f = $("f").elements;
const arbeiter = new Worker(URL.createObjectURL(new Blob([workerCode], { type: "text/javascript" })));

const HINWEIS = {
  druck: "Beim Drucken „Tatsächliche Größe“ bzw. 100 % wählen.",
  gravur: "Schwarz gravieren, Grau (Wasser) schwächer gravieren, Rot ist der Außenrand zum Ausschneiden.",
  "3d": "Platte 1,2 mm, Wasser bis 1,6 mm, Straßen und Häuser bis 2,0 mm. Schichthöhe 0,2 mm. STL-Dateien im Slicer als ein Objekt mit mehreren Teilen laden.",
};

for (const [k, v] of Object.entries(AUSGABEN)) f.ausgabe.add(new Option(v.name, k));
for (const [feld, std] of [["titelSeite", "links"], ["plzSeite", "rechts"], ["koordSeite", "rechts"]]) {
  for (const s of ["links", "mitte", "rechts", "aus"]) f[feld].add(new Option(s === "aus" ? "ausblenden" : s, s, s === std, s === std));
}

// karte = was gerade zu sehen ist, lauf = Nummer des neuesten Auftrags, ortNr zählt die gesuchten Orte
let mitte, grenze, karte, lauf = 0, ortNr = 0, suchNr = 0, sucht = false, offen = false, wecker;

function melde(text, fehler = false) {
  $("status").textContent = text;
  $("status").classList.toggle("fehler", fehler);
}
const sperre = (zu) => { offen = zu; document.querySelectorAll("[data-export]").forEach((b) => { b.disabled = zu; }); };

function voreinstellung() {
  const a = f.ausgabe.value;
  f.steg.value = AUSGABEN[a].steg;
  f.details.value = AUSGABEN[a].details;
}
function zeige() {
  const a = f.ausgabe.value;
  $("breiteText").textContent = `${(f.breite.value / 1000).toLocaleString("de", { minimumFractionDigits: 2 })} km`;
  $("detailsText").textContent = +f.details.value ? `unter ${(+f.details.value).toLocaleString("de")} mm` : "nein";
  $("eigen").hidden = f.format.value !== "";
  const [b, h] = [+f.b.value, +f.h.value];
  if (b !== h) f.lage.value = b > h ? "quer" : "hoch";
  $("lage").disabled = b === h;
  $("umkehrenFeld").hidden = a !== "gravur";
  $("hinweis").textContent = HINWEIS[a] + (a === "druck" ? "" : ` Beim Weitergeben „${QUELLE}“ angeben.`);
  document.querySelectorAll("[data-fuer]").forEach((b) => { b.hidden = b.dataset.fuer !== a; });
}

const optionen = () => ({
  ...Object.fromEntries(["ausgabe", "gebaeude", "ort", "teil", "plz", "titelSeite", "plzSeite", "koordSeite"].map((k) => [k, f[k].value.trim()])),
  ...Object.fromEntries(["b", "h", "steg", "details", "breite"].map((k) => [k, +f[k].value])),
  umkehren: f.umkehren.checked, ...mitte, grenze,
});

function aktualisiere() {
  if (!mitte) return;
  const nr = ++lauf;
  sperre(true);
  for (const [k, name] of [["b", "Breite"], ["h", "Höhe"], ["steg", "Kleinste Linie"]]) {
    if (f[k].checkValidity()) continue;
    if (k === "steg") document.querySelector("details").open = true; // sonst ist das Feld unsichtbar
    return melde(`${name}: bitte einen Wert von ${(+f[k].min).toLocaleString("de")} bis ${f[k].max} mm eingeben.`, true);
  }
  arbeiter.postMessage({ typ: "zeichne", nr, o: optionen() });
}

arbeiter.onmessage = ({ data: d }) => {
  if (d.typ === "datei") return speichere(...d.datei);
  if (d.nr !== undefined && d.nr !== lauf) return; // überholt
  if (d.typ === "status") return melde(d.text);
  if (d.typ === "fehler") return melde(d.text, true);
  karte = { ...d, svg: null, ortNr };
  $("blatt").innerHTML = d.svg;
  $("blatt").style.cssText = `--b:${d.b}mm;--h:${d.h}mm;--v:${d.b / d.h}`;
  $("seite").textContent = `@page { size: ${d.b}mm ${d.h}mm; margin: 0 }`;
  versatz = [0, 0];
  melde(d.fehlt.length ? `Die Schrift kennt diese Zeichen nicht: ${d.fehlt.join(" ")}`
    : `${d.b} × ${d.h} mm, 1 mm = ${Math.round(1 / d.mm)} m. Karte ziehen verschiebt den Ausschnitt.`, d.fehlt.length > 0);
  sperre(false);
};
arbeiter.onerror = (e) => melde(`Rechenteil konnte nicht starten: ${e.message ?? "unbekannter Fehler"}`, true);

const bald = (ms) => { clearTimeout(wecker); lauf++; sperre(true); wecker = setTimeout(aktualisiere, ms); };

async function suche() {
  if (!f.suche.value.trim()) return melde("Bitte einen Ort oder eine PLZ eingeben.", true);
  const nr = ++suchNr;
  melde("Suche Ort …");
  sucht = true;
  try {
    const t = await sucheOrt(f.suche.value);
    if (nr !== suchNr) return;
    clearTimeout(wecker);
    mitte = { lat: t.lat, lon: t.lon };
    ortNr++;
    [f.ort.value, f.teil.value, f.plz.value] = [t.stadt, t.teil, t.plz];
    grenze = t.grenze;
    f.gebaeude.length = 2;
    if (grenze) f.gebaeude.add(new Option(`nur in ${t.name}`, "ort"));
    f.gebaeude.value = grenze && t.teil ? "ort" : "alle";
    aktualisiere();
  } catch (e) { if (nr === suchNr) melde(e.message, true); } finally { if (nr === suchNr) sucht = false; }
}

$("f").addEventListener("submit", (e) => { e.preventDefault(); suche(); });
$("f").addEventListener("input", ({ target }) => {
  if (target.name === "suche") return;
  if (target.name === "ausgabe") voreinstellung();
  if (target.name === "format" && target.value) {
    const [kurz, lang] = target.value.split("x");
    [f.b.value, f.h.value] = f.lage.value === "quer" ? [lang, kurz] : [kurz, lang];
  }
  if (target.name === "lage") {
    [f.b.value, f.h.value] = [f.h.value, f.b.value];
    f.breite.value = (f.breite.value * f.b.value) / f.h.value; // gleicher Maßstab, nur gedreht
  }
  zeige();
  bald(target.name === "breite" ? 400 : 150);
});

// Karte ziehen. versatz = Verschiebung des gezeigten Bilds in Pixeln, bis das neue fertig ist
let zug, versatz = [0, 0];
const schiebe = () => { $("blatt").firstElementChild.style.translate = `${versatz[0]}px ${versatz[1]}px`; };
$("blatt").addEventListener("pointerdown", (e) => {
  if (!karte || sucht || karte.ortNr !== ortNr) return;
  clearTimeout(wecker);
  lauf++; // laufende Rechnung verwerfen, damit das Bild nicht unter der Hand wechselt
  zug = { x: e.clientX - versatz[0], y: e.clientY - versatz[1], bewegt: false };
  $("blatt").setPointerCapture(e.pointerId);
  $("blatt").classList.add("zieht");
});
$("blatt").addEventListener("pointermove", (e) => {
  if (!zug) return;
  versatz = [e.clientX - zug.x, e.clientY - zug.y];
  zug.bewegt = true;
  schiebe();
});
function loslassen() {
  if (!zug) return;
  if (zug.bewegt) {
    const m = karte.b / $("blatt").firstElementChild.getBoundingClientRect().width / karte.mm; // Meter pro Pixel
    const [mx, my] = meterProGrad(karte.lat);
    mitte = { lat: karte.lat + (versatz[1] * m) / my, lon: karte.lon - (versatz[0] * m) / mx };
  }
  if (zug.bewegt || offen) bald(0);
  zug = null;
  $("blatt").classList.remove("zieht");
}
$("blatt").addEventListener("pointerup", loslassen);
$("blatt").addEventListener("pointercancel", loslassen);

function speichere(endung, inhalt, typ) {
  const name = [f.ort.value, f.teil.value].filter(Boolean).join("-").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-") || "karte";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([inhalt], { type: typ }));
  a.download = `${name}-${karte.b}x${karte.h}${endung}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
$("export").addEventListener("click", ({ target }) => {
  const art = target.dataset.export;
  if (art === "pdf") print();
  else if (art) arbeiter.postMessage({ typ: "export", art });
});

voreinstellung();
zeige();
suche();
