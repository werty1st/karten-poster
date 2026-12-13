// Geometrie: OSM-Daten -> druckbare Flächen in mm. Kein DOM, läuft auch in Node.
import { STRASSEN, meterProGrad } from "./osm.js";

// steg = kleinste Linie und kleinste Lücke in mm, details = Wege weglassen, die maßstäblich schmaler sind (mm)
export const AUSGABEN = {
  druck: { name: "Laserdrucker", steg: 0.1, details: 0 },
  gravur: { name: "Lasercutter (gravieren)", steg: 0.2, details: 0.06 },
  "3d": { name: "3D-Drucker, 0,4-mm-Düse", steg: 0.46, details: 0.12 },
};
export const FARBEN = { land: "#222625", wasser: "#c6c8c8", weiss: "#ffffff" };
// Höhen in mm, Vielfache von 0,2 mm Schichthöhe
export const PLATTE = 1.2, H_WASSER = 0.4, H_WEISS = 0.8;
const BREITE_M = { ...STRASSEN, bahn: 2.5, bach: 5 };
// Hauptstraßen und Bäche bleiben dicker, auch wenn alles auf die Mindestbreite angehoben wird
const FAKTOR = { motorway: 2, trunk: 2, primary: 1.8, secondary: 1.8, tertiary: 1.5, bach: 1.5 };
const VERSAL = 0.72; // Höhe der Großbuchstaben in em

const randVon = (b, h) => Math.max(3, Math.min(b, h) * 0.04);

// 50.00914 -> 50°00'32.9"N
export function grad(wert, pos, neg) {
  const z = Math.round(Math.abs(wert) * 36000);
  const m = Math.floor(z / 600);
  return `${Math.floor(m / 60)}°${String(m % 60).padStart(2, "0")}'${((z % 600) / 10).toFixed(1).padStart(4, "0")}"${wert >= 0 ? pos : neg}`;
}

// Linienzug -> Umriss mit Radius r: rechts hin, links zurück, runde Außenecken (für positive Füllregel)
export function strich(punkte, r) {
  const p = punkte.filter((q, i) => !i || Math.hypot(q[0] - punkte[i - 1][0], q[1] - punkte[i - 1][1]) > 1e-4);
  if (p.length < 2) return null;
  const runde = [...p, ...p.slice(1, -1).reverse()];
  const n = runde.length, um = [];
  const richtung = (i) => {
    const a = runde[i % n], b = runde[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  for (let i = 0; i < n; i++) {
    const [x, y] = runde[i], u = richtung(i + n - 1), v = richtung(i);
    const kreuz = u[0] * v[1] - u[1] * v[0], punkt = u[0] * v[0] + u[1] * v[1];
    um.push([x + u[1] * r, y - u[0] * r]);
    if (kreuz > 1e-9 || punkt < -0.999999) {
      const start = Math.atan2(-u[0], u[1]);
      const winkel = Math.abs(kreuz) <= 1e-9 ? Math.PI : Math.atan2(kreuz, punkt);
      const teile = Math.ceil(winkel / (Math.PI / 6));
      for (let k = 1; k < teile; k++) {
        const w = start + (winkel * k) / teile;
        um.push([x + Math.cos(w) * r, y + Math.sin(w) * r]);
      }
    } else if (kreuz < -1e-9) um.push([x, y]);
    um.push([x + v[1] * r, y - v[0] * r]);
  }
  return um;
}

// Setzt Textblöcke {b, h, seite} von unten nach oben: jeder rutscht so tief, wie er ohne Überlappung passt.
export function setze(bloecke, breite, rand) {
  const fertig = [];
  for (const t of bloecke) {
    const x = t.seite === "links" ? rand : t.seite === "rechts" ? breite - rand - t.b : (breite - t.b) / 2;
    let y = rand;
    for (const f of fertig) {
      if (x < f.x + f.b + 4 && f.x < x + t.b + 4) y = Math.max(y, f.y + f.h + Math.max(1.8, t.h * 0.3));
    }
    fertig.push({ ...t, x, y });
  }
  return fertig;
}

const dreh = (ring) => {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a < 0 ? [...ring].reverse() : ring;
};

function textUmriss(font, text, em, sperrung = 0) {
  const ringe = [];
  let r, x = 0, y = 0;
  const kurve = (f) => { for (let i = 1; i <= 6; i++) r.push(f(i / 6)); };
  for (const c of font.getPath(text, 0, 0, em, { letterSpacing: sperrung }).commands) {
    const [x0, y0] = [x, y];
    if (c.type === "M") ringe.push((r = [[c.x, -c.y]]));
    else if (c.type === "L") r.push([c.x, -c.y]);
    else if (c.type === "Q") kurve((t) => [(1 - t) ** 2 * x0 + 2 * t * (1 - t) * c.x1 + t * t * c.x,
      -((1 - t) ** 2 * y0 + 2 * t * (1 - t) * c.y1 + t * t * c.y)]);
    else if (c.type === "C") kurve((t) => [
      (1 - t) ** 3 * x0 + 3 * t * (1 - t) ** 2 * c.x1 + 3 * t * t * (1 - t) * c.x2 + t ** 3 * c.x,
      -((1 - t) ** 3 * y0 + 3 * t * (1 - t) ** 2 * c.y1 + 3 * t * t * (1 - t) * c.y2 + t ** 3 * c.y)]);
    if (c.type !== "Z") [x, y] = [c.x, c.y];
  }
  return ringe;
}

/**
 * o: { b, h, ausgabe, steg, details, lat, lon, breite, gebaeude: "alle"|"keine"|"ort", grenze: Ringe [lon, lat] für "ort",
 *      ort, teil, plz, titelSeite, plzSeite, koordSeite }   Seiten: "links"|"mitte"|"rechts"|"aus"
 * Liefert Flächen als CrossSection; mit frei() wieder freigeben.
 */
export function baue({ CrossSection: CS }, fonts, daten, o) {
  const alle = [];
  const t = (g) => (alle.push(g), g);
  const { b, h, steg, ausgabe } = o;
  const eck = (x0, y0, x1, y1) => t(new CS([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]]));
  const puffer = (g, d) => t(g.offset(d, "Round", 2, 16));
  const feiner = (g) => t(g.simplify(steg * 0.03));
  const schliessen = (g, d) => feiner(puffer(puffer(g, d / 2), -d / 2)); // füllt schmale Lücken
  const oeffnen = (g, d) => feiner(puffer(puffer(g, -d / 2), d / 2)); // entfernt schmale Stege
  const plus = (...g) => t(CS.union(g));
  const minus = (a, c) => t(a.subtract(c));
  const und = (a, c) => t(a.intersect(c));
  const teile = (g) => g.decompose().map(t);
  const ohneKruemel = (g, min) => {
    const gross = teile(g).filter((p) => p.area() > min);
    return gross.length ? plus(...gross) : t(new CS([]));
  };
  // --- Schrift und Kartenfenster ---
  const rand = randVon(b, h), platz = b - 2 * rand;
  const block = (text, em, font, seite, sperrung = 0) => {
    if (!text || seite === "aus") return null;
    let g = t(CS.nonZero(textUmriss(font, text, em, sperrung)));
    let r = g.bounds();
    const f = Math.min(1, platz / (r.max[0] - r.min[0]));
    g = t(t(g.translate([-r.min[0], 0])).scale(f));
    return { g, b: (r.max[0] - r.min[0]) * f, h: Math.max(em * VERSAL, r.max[1]) * f, /* Umlautpunkte ragen über die Versalhöhe */ em: em * f, seite };
  };
  const relief = ausgabe === "3d";
  const emInfo = Math.max(relief ? steg * 9.8 : 2.6, Math.min(b, h) * (relief ? 0.032 : 0.024));
  const infoFont = relief ? fonts.fett : fonts.normal;
  const titel = block(o.ort?.toUpperCase(), Math.min(b * 0.13, h * 0.08), fonts.titel, o.titelSeite, 0.05);
  // zweite Zeile so breit wie der Titel, höchstens 75 % seiner Größe
  let zweite = block(o.teil?.toUpperCase(), (titel?.em ?? h * 0.06) * 0.75, fonts.titel, o.titelSeite, 0.05);
  if (titel && zweite && zweite.b > titel.b && titel.b > platz * 0.2) {
    zweite = block(o.teil.toUpperCase(), (zweite.em * titel.b) / zweite.b, fonts.titel, o.titelSeite, 0.05);
  }
  const gesetzt = setze([
    block(`${grad(o.lat, "N", "S")} ${grad(o.lon, "E", "W")}`, emInfo, infoFont, o.koordSeite),
    block(o.plz, emInfo, infoFont, o.plzSeite), zweite, titel,
  ].filter(Boolean), b, rand);
  const unten = gesetzt.length ? Math.max(...gesetzt.map((z) => z.y + z.h)) + Math.max(2.5, h * 0.018) : rand;
  const schrift = plus(t(new CS([])), ...gesetzt.map((z) => t(z.g.translate([z.x, z.y]))));
  const blatt = eck(0, 0, b, h), fenster = eck(rand, unten, b - rand, h - rand);
  const mm = platz / o.breite;

  // --- Karte: Meter ab Datenmitte -> mm auf dem Blatt ---
  const [mx, my] = meterProGrad(daten.lat);
  const vx = (daten.lon - o.lon) * mx, vy = (daten.lat - o.lat) * my;
  const cx = b / 2, cy = (unten + h - rand) / 2;
  const punkt = ([x, y]) => [cx + (x + vx) * mm, cy + (y + vy) * mm];
  const sichtbar = (r) => { // grober Filter, genaues Zuschneiden macht der Schnitt mit dem Fenster
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return x1 > 0 && x0 < b && y1 > unten - 5 && y0 < h;
  };
  const flaechen = (liste) => t(new CS(liste.flatMap((ringliste) => {
    const r = ringliste.map((x) => x.map(punkt)).filter((x) => x.length > 3);
    if (!r.some(sichtbar)) return [];
    return r.length === 1 ? [dreh(r[0])] : t(CS.evenOdd(r)).toPolygons();
  })));
  const linien = (klassen) => t(new CS(klassen.flatMap((k) => (daten.linien[k] ?? []).map((w) => w.map(punkt))
    .filter(sichtbar).map((w) => strich(w, Math.max(BREITE_M[k] * mm, steg * (FAKTOR[k] ?? 1)) / 2)).filter(Boolean))));

  const wege = ["bahn", ...Object.keys(STRASSEN)].filter((k) => k === "bahn" || BREITE_M[k] * mm >= o.details)
    .filter((k) => k !== "einfahrt" || ausgabe === "druck");
  const strassen = schliessen(linien(wege), steg);
  let bau = t(new CS([]));
  if (o.gebaeude !== "keine") {
    bau = und(flaechen(daten.haeuser), fenster);
    if (o.gebaeude === "ort" && o.grenze) {
      bau = und(bau, flaechen([o.grenze.map((r) => r.map(([lon, lat]) => [(lon - daten.lon) * mx, (lat - daten.lat) * my]))]));
    }
    bau = schliessen(bau, steg);
    bau = minus(bau, puffer(strassen, steg));
    bau = ohneKruemel(oeffnen(bau, steg), 2 * steg ** 2);
  }
  const rahmen = minus(blatt, fenster);
  let weiss = plus(und(strassen, fenster), und(bau, fenster), rahmen);
  weiss = und(oeffnen(schliessen(weiss, steg * 0.95), steg * 0.95), blatt);
  weiss = minus(weiss, schrift);

  const wasser = und(schliessen(plus(flaechen(daten.wasser), linien(["bach"])), steg), fenster);
  let nass = minus(oeffnen(minus(wasser, weiss), steg * 0.95), weiss);
  nass = ohneKruemel(nass, 8 * steg ** 2); // Schnipsel zwischen Straßen weg
  return { b, h, blatt, weiss, nass, fenster, mm, frei: () => alle.forEach((g) => g.delete()) };
}

// --- Ausgabe ------------------------------------------------------------------

const pfad = (g, h) => g.toPolygons().map((r) => `M${r.map(([x, y]) => `${x.toFixed(2)} ${(h - y).toFixed(2)}`).join("L")}Z`).join("");
const svg = ({ b, h }, inhalt) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${b}mm" height="${h}mm" viewBox="0 0 ${b} ${h}">${inhalt}</svg>`;
const fuellung = (id, g, h, farbe) => `<path id="${id}" fill="${farbe}" fill-rule="evenodd" d="${pfad(g, h)}"/>`;
const schnittlinie = (id, g, h) => `<path id="${id}" fill="none" stroke="#ff0000" stroke-width="0.1" d="${pfad(g, h)}"/>`;

export function posterSvg(k, quelle) {
  return svg(k, fuellung("land", k.blatt, k.h, FARBEN.land) + fuellung("wasser", k.nass, k.h, FARBEN.wasser)
    + fuellung("strassen-gebaeude", k.weiss, k.h, FARBEN.weiss)
    + (quelle ? `<path id="quelle" fill="${FARBEN.land}" d="${quelle}"/>` : ""));
}

// Schwarz = gravieren, Grau = schwächer gravieren, Rot = schneiden
export function gravurSvg(k, umkehren) {
  const ohne = k.blatt.subtract(k.weiss), land = ohne.subtract(k.nass);
  const s = svg(k, fuellung("gravur", umkehren ? k.weiss : land, k.h, "#000000")
    + fuellung("gravur-wasser", k.nass, k.h, "#999999") + schnittlinie("schnitt", k.blatt, k.h));
  ohne.delete(); land.delete();
  return s;
}

export function netze(k) {
  return [["Platte", k.blatt, 0, PLATTE, FARBEN.land], ["Wasser", k.nass, PLATTE, H_WASSER, FARBEN.wasser],
    ["Strassen-Gebaeude", k.weiss, PLATTE, H_WEISS, FARBEN.weiss]]
    .filter(([, g]) => !g.isEmpty())
    .map(([name, g, z, hoehe, farbe]) => {
      const roh = g.extrude(hoehe), m = roh.translate([0, 0, z]), { vertProperties: v, triVerts, numProp } = m.getMesh();
      roh.delete(); m.delete();
      const punkte = [];
      for (let i = 0; i < v.length; i += numProp) punkte.push([v[i], v[i + 1], v[i + 2]]);
      return { name, farbe, punkte, dreiecke: triVerts };
    });
}

export function stl({ punkte, dreiecke }) {
  const n = dreiecke.length / 3, d = new DataView(new ArrayBuffer(84 + 50 * n));
  d.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 3; j++) punkte[dreiecke[3 * i + j]].forEach((w, a) => d.setFloat32(84 + 50 * i + 12 + 12 * j + 4 * a, w, true));
  }
  return new Uint8Array(d.buffer);
}

// Dateien einer 3MF: ein Objekt aus mehreren Teilen, jedes Teil mit eigenem Filament (Orca/Bambu)
export function dreiMf(teile) {
  const id = teile.length + 2;
  const kopf = '<?xml version="1.0" encoding="UTF-8"?>\n';
  return {
    "[Content_Types].xml": `${kopf}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`,
    "_rels/.rels": `${kopf}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`,
    "3D/3dmodel.model": `${kopf}<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><basematerials id="1">${teile.map((t) => `<base name="${t.name}" displaycolor="${t.farbe.toUpperCase()}"/>`).join("")}</basematerials>${teile.map((t, i) => {
      const v = t.punkte.map((p) => `<vertex x="${p[0].toFixed(5)}" y="${p[1].toFixed(5)}" z="${p[2].toFixed(5)}"/>`).join("");
      const d = [];
      for (let j = 0; j < t.dreiecke.length; j += 3) d.push(`<triangle v1="${t.dreiecke[j]}" v2="${t.dreiecke[j + 1]}" v3="${t.dreiecke[j + 2]}"/>`);
      return `<object id="${i + 2}" type="model" name="${t.name}" pid="1" pindex="${i}"><mesh><vertices>${v}</vertices><triangles>${d.join("")}</triangles></mesh></object>`;
    }).join("")}<object id="${id}" type="model" name="Karte"><components>${teile.map((_, i) => `<component objectid="${i + 2}"/>`).join("")}</components></object></resources><build><item objectid="${id}"/></build></model>`,
    "Metadata/model_settings.config": `${kopf}<config><object id="${id}"><metadata key="name" value="Karte"/><metadata key="extruder" value="1"/>${teile.map((t, i) => `<part id="${i + 2}" subtype="normal_part"><metadata key="name" value="${t.name}"/><metadata key="extruder" value="${i + 1}"/></part>`).join("")}</object></config>`,
  };
}

export const QUELLE = "OpenFreeMap © OpenMapTiles Data from OpenStreetMap";
// Quelle klein in den unteren Rand (Pflichtangabe)
export function quellePfad(font, b, h) {
  const p = font.getPath(QUELLE, 0, 0, 1.7), r = p.getBoundingBox();
  const rand = randVon(b, h);
  return font.getPath(QUELLE, b - rand - r.x2, h - rand * 0.35, 1.7).toPathData(2);
}
