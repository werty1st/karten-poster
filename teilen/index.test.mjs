import assert from "node:assert/strict";
import test from "node:test";
import worker, { jpegGroesse, pruefeEinstellungen } from "./src/index.js";

const jpeg = (b = 1200, h = 630) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2,
  0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, b >> 8, b & 255, 1, 1, 0x11, 0, 0xff, 0xd9]);
const KARTE = "lat=50.9&lon=6.96&ort=K%C3%B6ln+%22%3E%3Cscript%3E&breite=2000&b=210&h=297&fremd=1";

function umgebung({ frei = true, mensch = true, host = "werty1st.github.io" } = {}) {
  const kv = new Map();
  globalThis.fetch = async () => Response.json({ success: mensch, hostname: host });
  return {
    kv, HERKUNFT: "https://werty1st.github.io", WEBSITE: "https://werty1st.github.io/karten-poster/",
    TURNSTILE_HOST: "werty1st.github.io", TURNSTILE_SECRET: "x", LIMIT: { limit: async () => ({ success: frei }) },
    KARTEN: {
      put: async (id, value, o) => { kv.set(id, { value: value.buffer, ...o }); },
      getWithMetadata: async (id) => kv.get(id) ?? { value: null, metadata: null },
    },
  };
}
async function sende(env, { karte = KARTE, bild = jpeg(), origin = env.HERKUNFT, laenge } = {}) {
  const f = new FormData();
  f.set("karte", karte); f.set("token", "t"); f.set("bild", new Blob([bild], { type: "image/jpeg" }));
  const roh = new Response(f), body = await roh.arrayBuffer();
  return worker.fetch(new Request("https://karte.test/api/karte", { method: "POST", body, headers: {
    "Content-Type": roh.headers.get("Content-Type"), "Content-Length": String(laenge ?? body.byteLength), Origin: origin } }), env);
}
const hole = (env, pfad) => worker.fetch(new Request(`https://karte.test${pfad}`), env);

test("speichern, Vorschau, Bild", async () => {
  const env = umgebung(), r = await sende(env);
  assert.equal(r.status, 201);
  const { link, tage } = await r.json();
  assert.match(link, /^https:\/\/karte\.test\/[A-Za-z0-9]{8}$/);
  assert.equal(tage, 14);
  const [eintrag] = env.kv.values();
  assert.equal(eintrag.expirationTtl, 14 * 86400);
  assert.equal(eintrag.metadata.fremd, undefined);
  const pfad = new URL(link).pathname, seite = await (await hole(env, pfad)).text();
  assert.ok(seite.includes(`content="${link}.jpg"`) && seite.includes("https://werty1st.github.io/karten-poster/#lat=50.9"));
  assert.ok(!seite.includes('"><script>')); // Titel ist entschärft
  const bild = await hole(env, `${pfad}.jpg`);
  assert.equal(bild.headers.get("Content-Type"), "image/jpeg");
  assert.equal((await bild.arrayBuffer()).byteLength, jpeg().length);
});

test("Missbrauch wird abgelehnt und nicht gespeichert", async () => {
  for (const [erwartet, umg, was] of [
    [403, {}, { origin: "https://boese.example" }], [413, {}, { laenge: 900_000 }], [429, { frei: false }, {}],
    [403, { mensch: false }, {}], [403, { host: "boese.example" }, {}], [400, {}, { bild: jpeg(10, 10) }],
    [400, {}, { bild: new TextEncoder().encode("<svg onload=alert(1)>") }], [400, {}, { karte: "lat=999&lon=1" }],
    [400, {}, { karte: `lat=1&lon=1&ort=${"x".repeat(41)}` }], [400, {}, { karte: "" }],
  ]) {
    const env = umgebung(umg);
    assert.equal((await sende(env, was)).status, erwartet, JSON.stringify([umg, Object.keys(was)]));
    assert.equal(env.kv.size, 0);
  }
});

test("abgelaufene und falsche Adressen", async () => {
  const env = umgebung();
  for (const p of ["/aaaaaaaa", "/aaaaaaaa.jpg", "/../x", "/api/karte"]) assert.equal((await hole(env, p)).status, 404);
  assert.equal((await hole(env, "/")).headers.get("Location"), env.WEBSITE);
});

test("Prüffunktionen", () => {
  assert.deepEqual(jpegGroesse(jpeg()), [1200, 630]);
  assert.equal(jpegGroesse(new Uint8Array(3)), null);
  assert.equal(pruefeEinstellungen("lat=1&lon=2&gebaeude=R1'"), null);
  assert.deepEqual(pruefeEinstellungen("lat=0&lon=0&gebaeude=R28931&quelle=1"), { lat: "0", lon: "0", quelle: "1", gebaeude: "R28931" });
});
