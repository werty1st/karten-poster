// Ort suchen (Nominatim) und Kartendaten laden (OpenFreeMap, Vektorkacheln im OpenMapTiles-Schema, ohne Key).
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";

const KARTE = "https://tiles.openfreemap.org/planet";
const ZOOM = 14; // feinste Stufe, alle Straßen und Gebäude, Raster ca. 0,4 m
const MAX_KACHELN = 250;

// Breite der Straßen in Metern auf dem Boden
export const STRASSEN = {
  motorway: 14, trunk: 14, primary: 12, secondary: 11, tertiary: 9,
  residential: 7, unclassified: 7, living_street: 7, pedestrian: 6,
  service: 3.5, einfahrt: 3.5, track: 3, footway: 2, path: 2, cycleway: 2, steps: 2,
};

async function nominatim(pfad, was, text) {
  const q = new URLSearchParams({ ...was, format: "json", addressdetails: 1, polygon_geojson: 1, "accept-language": "de" });
  const r = await fetch(`https://nominatim.openstreetmap.org/${pfad}?${q}`);
  if (!r.ok) throw new Error(`Ortssuche antwortet mit HTTP ${r.status}`);
  const [t] = await r.json();
  if (!t) throw new Error(`„${text}“ nicht gefunden`);
  const a = t.address, g = t.geojson;
  const stadt = a.city ?? a.town ?? a.village ?? a.municipality ?? t.name;
  const teil = t.name !== stadt && /suburb|district|quarter|neighbourhood|borough|hamlet|village/.test(t.addresstype) ? t.name : "";
  // Umriss des Orts als Liste von Ringen [lon, lat], null wenn OSM nur einen Punkt kennt
  const grenze = g?.type === "Polygon" ? g.coordinates : g?.type === "MultiPolygon" ? g.coordinates.flat() : null;
  return { lat: +t.lat, lon: +t.lon, stadt, teil, plz: a.postcode ?? "", name: t.name, grenze,
    osm: t.osm_type[0].toUpperCase() + t.osm_id };
}
export const sucheOrt = (text) => nominatim("search", { q: text, limit: 1 }, text);
export const holeOrt = (osm) => nominatim("lookup", { osm_ids: osm }, osm); // osm z. B. "R62782"

// Meter pro Grad. Flache Projektion, reicht für Ausschnitte bis ~50 km.
export const meterProGrad = (lat) => [111320 * Math.cos((lat * Math.PI) / 180), 111320];

const kachelX = (lon) => ((lon + 180) / 360) * 2 ** ZOOM;
const kachelY = (lat) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** ZOOM;
const kachelLon = (x) => (x / 2 ** ZOOM) * 360 - 180;
const kachelLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** ZOOM))) * 180) / Math.PI;

const BAHN = new Set(["rail", "transit"]), BACH = new Set(["river", "stream", "canal"]);

// Eigenschaften einer Linie aus der Kachel -> Klasse in STRASSEN, "bahn", "bach" oder null
export function klasse(ebene, p) {
  if (p.brunnel === "tunnel") return null;
  if (ebene === "waterway") return BACH.has(p.class) ? "bach" : null;
  if (BAHN.has(p.class)) return "bahn";
  if (p.class === "minor") return "residential";
  if (p.class === "path") return p.subclass in STRASSEN ? p.subclass : p.subclass === "platform" ? null : "path";
  if (p.class === "service" && ["driveway", "parking_aisle"].includes(p.service)) return "einfahrt";
  return p.class in STRASSEN ? p.class : null;
}

// Kachel -> Punkte in Metern ab (lat, lon), an d anhängen. Flächen sind Listen von Ringen, Löcher inklusive.
function lies(kachel, kx, ky, lat, lon, d) {
  const [mx, my] = meterProGrad(lat);
  for (const ebene of ["transportation", "waterway", "water", "building"]) {
    const l = kachel.layers[ebene];
    for (let i = 0; i < (l?.length ?? 0); i++) {
      const f = l.feature(i), p = f.properties, flaeche = ebene === "water" || ebene === "building";
      if (f.type !== (flaeche ? 3 : 2)) continue;
      const k = flaeche ? null : klasse(ebene, p);
      if (!flaeche && !k) continue;
      if (ebene === "water" && (p.class === "swimming_pool" || p.brunnel === "tunnel")) continue;
      const teile = f.loadGeometry().map((r) => r.map((q) =>
        [(kachelLon(kx + q.x / l.extent) - lon) * mx, (kachelLat(ky + q.y / l.extent) - lat) * my]));
      if (flaeche) (ebene === "water" ? d.wasser : d.haeuser).push(teile);
      else (d.linien[k] ??= []).push(...teile);
    }
  }
}

const speicher = new Map(); // URL -> Kachel, spart erneutes Laden beim Verschieben
let vorlage;

async function holeKachel(url) {
  if (speicher.has(url)) return speicher.get(url);
  for (let versuch = 0; ; versuch++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!r.ok && r.status !== 404) throw new Error(`HTTP ${r.status}`);
      const daten = r.ok ? await r.arrayBuffer() : new ArrayBuffer(0);
      const kachel = daten.byteLength ? new VectorTile(new PbfReader(daten)) : { layers: {} };
      speicher.set(url, kachel);
      return kachel;
    } catch (e) {
      if (versuch === 2) throw new Error(`Kartendaten nicht erreichbar (${e.message}). Bitte später nochmal versuchen.`);
      await new Promise((r) => setTimeout(r, 1000 * (versuch + 1)));
    }
  }
}

export async function ladeKarte(lat, lon, breite, hoehe) {
  const [mx, my] = meterProGrad(lat);
  const [dy, dx] = [hoehe / 2 / my, breite / 2 / mx];
  const [x0, x1] = [kachelX(lon - dx), kachelX(lon + dx)].map(Math.floor);
  const [y0, y1] = [kachelY(lat + dy), kachelY(lat - dy)].map(Math.floor);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_KACHELN) throw new Error("Ausschnitt zu groß. Bitte die Breite verkleinern.");
  vorlage ??= fetch(KARTE).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Kartendaten: HTTP ${r.status}`)))).then((j) => j.tiles[0]);
  let muster;
  try { muster = await vorlage; } catch (e) { vorlage = undefined; throw new Error(`Kartendaten nicht erreichbar (${e.message})`); }
  const orte = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) orte.push([x, y]);
  const kacheln = await Promise.all(orte.map(([x, y]) =>
    holeKachel(muster.replace("{z}", ZOOM).replace("{x}", x).replace("{y}", y))));
  const d = { lat, lon, breite, hoehe, wasser: [], haeuser: [], linien: {} };
  kacheln.forEach((k, i) => lies(k, ...orte[i], lat, lon, d));
  return d;
}
