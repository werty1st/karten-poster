import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Module from "manifold-3d";
import opentype from "opentype.js";
import { AUSGABEN, baue, dreiMf, grad, netze, posterSvg, setze, stl, strich } from "./src/geo.js";
import { klasse, meterProGrad } from "./src/osm.js";

const M = await Module(); M.setup();
const font = (g) => {
  const d = readFileSync(`node_modules/@fontsource/overpass/files/overpass-latin-${g}-normal.woff`);
  return opentype.parse(d.buffer.slice(d.byteOffset, d.byteOffset + d.length));
};
const fonts = { titel: font(800), fett: font(700), normal: font(400) };
const basis = { b: 100, h: 150, lat: 0, lon: 0, breite: 1000, gebaeude: "alle", ort: "Testö", teil: "", plz: "12345",
  titelSeite: "links", plzSeite: "links", koordSeite: "rechts" };
const haus = (x, y, s) => [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]];
const daten = { lat: 0, lon: 0,  linien: { residential: [[[-600, 0], [600, 0]], [[0, -900], [0, 900]]], footway: [[[-600, 100], [600, 100]]],
    bach: [[[-450, -300], [-380, -340], [-300, -310], [-250, -400], [-100, -380]]] },
  wasser: [[...haus(200, 200, 200), ...haus(260, 260, 80)]], haeuser: [haus(-200, -200, 60), haus(100, -200, 60), haus(100, 50, 1), haus(-350, 300, 60)] };

test("Koordinaten", () => {
  assert.equal(grad(50.00914, "N", "S"), `50°00'32.9"N`);
  assert.equal(grad(-8.9999999, "E", "W"), `9°00'00.0"W`);
});

test("Strich hat überall volle Breite", () => {
  const g = new M.CrossSection([strich([[0, 0], [10, 0], [10, 10], [4, 2]], 1)]);
  assert.deepEqual(g.windingNumber([[5, -0.9], [5, 0.9], [10.9, 5], [10.6, -0.6], [-0.9, 0], [5, -1.1], [11.1, 5]]), [1, 1, 1, 1, 1, 0, 0]);
});

test("Textblöcke überlappen nie", () => {
  for (const p of ["links", "mitte", "rechts"]) for (const k of ["links", "mitte", "rechts"]) {
    const z = setze([{ b: 55, h: 3, seite: k }, { b: 12, h: 3, seite: p }, { b: 90, h: 9, seite: "links" }], 100, 4);
    z.forEach((a, i) => z.slice(i + 1).forEach((c) => assert.ok(
      a.x + a.b <= c.x || c.x + c.b <= a.x || a.y + a.h <= c.y || c.y + c.h <= a.y, `${p}/${k}`)));
  }
});

for (const [ausgabe, v] of Object.entries(AUSGABEN)) test(`Ausgabe ${ausgabe}: nichts schmaler als der Steg`, () => {
  const k = baue(M, fonts, daten, { ...basis, ausgabe, ...v });
  const karte = k.weiss.intersect(k.fenster);
  const duenn = karte.subtract(k.weiss.offset(-v.steg * 0.45, "Round", 2, 16).offset(v.steg * 0.48, "Round", 2, 16));
  assert.ok(duenn.area() < karte.area() * 0.005, `${duenn.area()} von ${karte.area()}`);
  assert.ok(!k.nass.isEmpty());
  assert.ok(!/NaN|undefined|Infinity/.test(posterSvg(k)));
  k.frei();
});

test("Umlautpunkte bekommen Platz", () => {
  const unten = (ort) => baue(M, fonts, daten, { ...basis, ort, ausgabe: "druck", ...AUSGABEN.druck }).fenster.bounds().min[1];
  assert.ok(unten("KÖLN") > unten("KOLN") + 1);
});

test("Gebäude nur im Gebiet", () => {
  const o = { ...basis, ausgabe: "3d", ...AUSGABEN["3d"] };
  const [mx, my] = meterProGrad(0);
  o.grenze = haus(-500, -500, 500).map((r) => r.map(([x, y]) => [x / mx, y / my]));
  const [alle, links, keine] = ["alle", "ort", "keine"].map((gebaeude) => baue(M, fonts, daten, { ...o, gebaeude }).weiss.area());
  assert.ok(alle > links + 10 && links > keine + 10);
});

test("3D-Netze sind geschlossen, STL und 3MF vollständig", () => {
  const k = baue(M, fonts, daten, { ...basis, ausgabe: "3d", ...AUSGABEN["3d"] });
  const n = netze(k);
  assert.equal(n.length, 3);
  for (const t of n) {
    const kanten = new Map();
    for (let i = 0; i < t.dreiecke.length; i++) {
      const s = `${t.dreiecke[i]}-${t.dreiecke[i % 3 === 2 ? i - 2 : i + 1]}`;
      kanten.set(s, (kanten.get(s) ?? 0) + 1);
    }
    for (const [s, z] of kanten) assert.equal(kanten.get(s.split("-").reverse().join("-")), z);
    assert.equal(stl(t).length, 84 + (50 * t.dreiecke.length) / 3);
  }
  const z = n[2].punkte.map((p) => p[2]);
  assert.ok(Math.abs(Math.min(...z) - 1.2) < 1e-5 && Math.abs(Math.max(...z) - 2) < 1e-5);
  assert.equal(dreiMf(n)["3D/3dmodel.model"].match(/<component /g).length, 3);
});

test("Kachel-Klassen", () => {
  const t = (p) => klasse("transportation", p);
  assert.deepEqual([t({ class: "minor" }), t({ class: "path", subclass: "steps" }), t({ class: "service", service: "driveway" }),
    t({ class: "rail" }), t({ class: "primary", brunnel: "tunnel" }), t({ class: "ferry" }), klasse("waterway", { class: "ditch" })],
  ["residential", "steps", "einfahrt", "bahn", null, null, null]);
});
