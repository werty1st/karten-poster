import workerCode from "worker-code"; // gebautes src/worker.js als Text, siehe build.mjs
import { AUSGABEN, QUELLE } from "./geo.js";
import { kurzerLink } from "./teilen.js";
import { holeOrt, meterProGrad, sucheOrt } from "./osm.js";

const $ = (id) => document.getElementById(id);
const f = $("f").elements;
const arbeiter = new Worker(URL.createObjectURL(new Blob([workerCode], { type: "text/javascript" })));

const HINWEIS = {
  druck: "Beim Drucken „Tatsächliche Größe“ bzw. 100 % wählen.",
  gravur: "Schwarz gravieren, Grau (Wasser) schwächer gravieren, Rot ist der Außenrand zum Ausschneiden.",
  "3d": "Platte 1,2 mm, Wasser bis 1,6 mm, Straßen und Häuser bis 2,0 mm. Schichthöhe 0,2 mm. Blattgröße hier passend zum Druckbett wählen, beim Verkleinern im Slicer verschwinden dünne Linien. STL-Dateien im Slicer als ein Objekt mit mehreren Teilen laden.",
};

for (const [k, v] of Object.entries(AUSGABEN)) f.ausgabe.add(new Option(v.name, k));
for (const [feld, std] of [["titelSeite", "links"], ["plzSeite", "rechts"], ["koordSeite", "rechts"]]) {
  for (const s of ["links", "mitte", "rechts", "aus"]) f[feld].add(new Option(s === "aus" ? "ausblenden" : s, s, s === std, s === std));
}

// karte = was gerade zu sehen ist, lauf = Nummer des neuesten Auftrags, ortNr zählt die gesuchten Orte
let mitte, grenze, osm, warnung = "", karte, lauf = 0, ortNr = 0, suchNr = 0, sucht = false, offen = false, wecker;

function melde(text, fehler = false) {
  $("status").textContent = text;
  $("status").classList.toggle("fehler", fehler);
}
const sperre = (zu) => { offen = zu; document.querySelectorAll("[data-export], #kurz, #lang").forEach((b) => { b.disabled = zu; }); };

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
  $("quelleFeld").hidden = a !== "druck";
  $("hinweis").textContent = HINWEIS[a] + (a === "druck" && f.quelle.checked ? "" : ` Wenn du Drucke weitergibst, nenne die Quelle, zum Beispiel auf der Rückseite: „${QUELLE}“.`);
  document.querySelectorAll("[data-fuer]").forEach((b) => { b.hidden = b.dataset.fuer !== a; });
}

const optionen = () => ({
  ...Object.fromEntries(["ausgabe", "gebaeude", "ort", "teil", "plz", "titelSeite", "plzSeite", "koordSeite"].map((k) => [k, f[k].value.trim()])),
  ...Object.fromEntries(["b", "h", "steg", "details", "breite"].map((k) => [k, +f[k].value])),
  umkehren: f.umkehren.checked, quelle: f.quelle.checked, ...mitte, grenze,
});

function eingabenGueltig() {
  for (const [k, name] of [["b", "Breite"], ["h", "Höhe"], ["steg", "Kleinste Linie"]]) {
    if (f[k].checkValidity()) continue;
    if (k === "steg") document.querySelector("details").open = true; // sonst ist das Feld unsichtbar
    melde(`${name}: bitte einen Wert von ${(+f[k].min).toLocaleString("de")} bis ${f[k].max} mm eingeben.`, true);
    return false;
  }
  return true;
}

function aktualisiere() {
  if (!mitte) return;
  const nr = ++lauf;
  sperre(true);
  if (!eingabenGueltig()) return;
  arbeiter.postMessage({ typ: "zeichne", nr, o: optionen() });
}

arbeiter.onmessage = ({ data: d }) => {
  if (d.typ === "datei") return speichere(...d.datei);
  if (d.nr !== undefined && d.nr !== lauf) return; // überholt
  if (d.typ === "status") return melde(d.text);
  if (d.typ === "fehler") return melde(d.text, true);
  karte = { ...d, ortNr };
  $("blatt").innerHTML = d.svg;
  $("blatt").style.cssText = `--b:${d.b}mm;--h:${d.h}mm;--v:${d.b / d.h}`;
  $("seite").textContent = `@page { size: ${d.b}mm ${d.h}mm; margin: 0 }`;
  versatz = [0, 0];
  const w = warnung;
  warnung = "";
  if (w) melde(w, true);
  else melde(d.fehlt.length ? `Die Schrift kennt diese Zeichen nicht: ${d.fehlt.join(" ")}`
    : `${d.b} × ${d.h} mm, 1 mm = ${Math.round(1 / d.mm)} m. Karte ziehen verschiebt den Ausschnitt.`, d.fehlt.length > 0);
  sperre(false);
};
arbeiter.onerror = (e) => melde(`Rechenteil konnte nicht starten: ${e.message ?? "unbekannter Fehler"}`, true);

const bald = (ms) => { $("linkFeld").hidden = true; clearTimeout(wecker); lauf++; sperre(true); wecker = setTimeout(aktualisiere, ms); };

function setzeGrenze(t, waehlen) {
  [grenze, osm] = [t?.grenze, t?.osm];
  f.gebaeude.length = 2;
  if (grenze) f.gebaeude.add(new Option(`nur in ${t.name}`, "ort"));
  f.gebaeude.value = grenze && waehlen ? "ort" : "alle";
}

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
    setzeGrenze(t, t.teil);
    $("linkFeld").hidden = true;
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

// --- Teilen: alles Wichtige steht hinter dem # im Link und geht so an keinen Server ---
const TEXTE = ["ort", "teil", "plz"], WAHL = ["ausgabe", "titelSeite", "plzSeite", "koordSeite"];

function baueLink() {
  const p = new URLSearchParams({ lat: mitte.lat.toFixed(5), lon: mitte.lon.toFixed(5) });
  for (const k of [...TEXTE, ...WAHL, "breite", "b", "h"]) if (f[k].value.trim()) p.set(k, f[k].value.trim());
  for (const k of ["steg", "details"]) if (+f[k].value !== AUSGABEN[f.ausgabe.value][k]) p.set(k, f[k].value);
  if (f.umkehren.checked) p.set("umkehren", 1);
  if (f.quelle.checked) p.set("quelle", 1);
  if (f.gebaeude.value !== "alle") p.set("gebaeude", f.gebaeude.value === "ort" ? osm : f.gebaeude.value);
  // Aus der lokalen Datei heraus auf die Website verweisen, sonst könnte niemand den Link öffnen
  const seite = location.protocol === "file:" ? "https://werty1st.github.io/karten-poster/" : location.origin + location.pathname;
  return `${seite}#${p}`;
}

// Stellt die Karte aus dem Link ein. Werte kommen von außen, deshalb nur Erlaubtes übernehmen.
async function ausLink() {
  const p = new URLSearchParams(location.hash.slice(1));
  const [lat, lon] = [parseFloat(p.get("lat")), parseFloat(p.get("lon"))];
  if (!(Math.abs(lat) <= 85 && Math.abs(lon) <= 180)) return false;
  const nr = ++suchNr; // eine laufende Suche darf nicht dazwischenfunken
  sucht = false;
  clearTimeout(wecker);
  $("f").reset();
  for (const k of WAHL) if ([...f[k].options].some((o) => o.value === p.get(k))) f[k].value = p.get(k);
  voreinstellung();
  for (const k of TEXTE) f[k].value = (p.get(k) ?? "").slice(0, f[k].maxLength);
  for (const k of ["breite", "b", "h", "steg", "details"]) if (p.get(k) && Number.isFinite(+p.get(k))) f[k].value = p.get(k);
  f.umkehren.checked = p.get("umkehren") === "1";
  f.quelle.checked = p.get("quelle") === "1";
  const groesse = [+f.b.value, +f.h.value].sort((x, y) => x - y).join("x");
  f.format.value = [...f.format.options].some((o) => o.value === groesse) ? groesse : "";
  f.suche.value = [f.plz.value, f.ort.value, f.teil.value].filter(Boolean).join(" ");
  mitte = { lat, lon };
  ortNr++;
  setzeGrenze(null);
  zeige();
  const g = p.get("gebaeude");
  if (g === "keine") f.gebaeude.value = g;
  else if (/^[NWR]\d{1,15}$/.test(g)) {
    melde("Lade Ortsgrenze …");
    try {
      const t = await holeOrt(g);
      if (nr !== suchNr) return true;
      setzeGrenze(t, true);
    } catch (e) { console.error(e); }
    if (nr !== suchNr) return true;
    if (!grenze) warnung = "Ortsgrenze konnte nicht geladen werden, deshalb sind alle Gebäude zu sehen.";
  }
  aktualisiere();
  return true;
}

async function zeigeLink(knopf, hole) {
  const text = knopf.dataset.text ??= knopf.textContent;
  const nr = lauf;
  let link;
  try {
    // Zwischenablage sofort ansprechen: Safari erlaubt das nur direkt beim Klick, nicht erst nach dem Hochladen
    const versprochen = Promise.resolve(hole()).then((l) => (link = l));
    const kopiert = navigator.clipboard.write([new ClipboardItem({
      "text/plain": versprochen.then((l) => new Blob([l], { type: "text/plain" })),
    })]).then(() => true, () => false);
    await versprochen;
    const ok = await kopiert || await navigator.clipboard.writeText(link).then(() => true, () => false);
    if (nr !== lauf) { knopf.textContent = text; return; } // Karte wurde inzwischen geändert
    $("link").value = link;
    $("linkFeld").hidden = false;
    $("link").select();
    knopf.textContent = ok ? "Link kopiert" : "Bitte Link unten kopieren";
    setTimeout(() => { knopf.textContent = text; }, 2500);
  } catch (e) {
    console.error(e);
    knopf.textContent = text;
    melde(`Kurzer Link klappt gerade nicht (${e.message}). Der dauerhafte Link geht trotzdem.`, true);
  }
}

$("lang").addEventListener("click", () => zeigeLink($("lang"), baueLink));
$("kurz").addEventListener("click", async () => {
  $("kurz").dataset.text ??= $("kurz").textContent;
  $("kurz").textContent = "Link wird erstellt …";
  $("kurz").disabled = true;
  const k = karte, einstellungen = baueLink().split("#")[1];
  // gleiche Karte nur einmal hochladen
  await zeigeLink($("kurz"), async () => (k.kurz ??= await kurzerLink(k, einstellungen, $("bot"), () => {
    $("kurz").textContent = "Bitte unten kurz bestätigen";
    setTimeout(() => $("bot").scrollIntoView({ block: "center", behavior: "smooth" }), 300);
  })));
  $("kurz").disabled = offen;
});
// Der Bot-Schutz läuft nur auf der Website, nicht aus der lokalen Datei
if (location.protocol === "file:") $("kurz").hidden = $("kurzText").hidden = true;
addEventListener("hashchange", ausLink);

sperre(true); // bis die erste Karte da ist
voreinstellung();
zeige();
ausLink().then((da) => da || suche());
