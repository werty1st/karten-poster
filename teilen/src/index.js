// Kurze Links mit Vorschaubild für geteilte Karten.
// POST /api/karte speichert Einstellungen und Bild, GET /<id> zeigt Messengern das Bild und leitet Menschen weiter.

const TAGE = 14;
const MAX_BILD = 250_000; // Bytes
const [BILD_B, BILD_H] = [1200, 630];
const ID = /^\/([A-Za-z0-9]{8})(\.jpg)?$/;

// Erlaubte Einstellungen, alles andere wird verworfen
const zahl = (min, max) => (w) => w !== "" && Number(w) >= min && Number(w) <= max;
const eines = (...liste) => (w) => liste.includes(w);
const text = (max) => (w) => w.length <= max;
const seite = eines("links", "mitte", "rechts", "aus");
const FELDER = {
  lat: zahl(-85, 85), lon: zahl(-180, 180), ort: text(40), teil: text(40), plz: text(12),
  ausgabe: eines("druck", "gravur", "3d"), titelSeite: seite, plzSeite: seite, koordSeite: seite,
  breite: zahl(500, 8000), b: zahl(60, 1200), h: zahl(60, 1200), steg: zahl(0.05, 5), details: zahl(0, 0.6),
  umkehren: eines("1"), quelle: eines("1"), gebaeude: (w) => w === "keine" || /^[NWR]\d{1,15}$/.test(w),
};

export function pruefeEinstellungen(s) {
  const p = new URLSearchParams(s), d = {};
  for (const [k, gueltig] of Object.entries(FELDER)) {
    const w = p.get(k);
    if (w === null) continue;
    if (!gueltig(w)) return null;
    d[k] = w;
  }
  return d.lat && d.lon ? d : null;
}

// Nur echte JPEGs in genau der erwarteten Größe annehmen
export function jpegGroesse(u) {
  if (u[0] !== 0xff || u[1] !== 0xd8 || u.at(-2) !== 0xff || u.at(-1) !== 0xd9) return null;
  for (let i = 2; i + 9 < u.length && u[i] === 0xff;) {
    const art = u[i + 1];
    if (art >= 0xc0 && art <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(art)) {
      return [(u[i + 7] << 8) | u[i + 8], (u[i + 5] << 8) | u[i + 6]];
    }
    i += 2 + ((u[i + 2] << 8) | u[i + 3]);
  }
  return null;
}

const neueId = () => {
  const zeichen = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  while (id.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(12))) if (b < 248 && id.length < 8) id += zeichen[b % 62];
  return id;
};

const html = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const KOPF = {
  "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex",
  "Referrer-Policy": "no-referrer",
};

function dokument(kopf, inhalt, status, extra) {
  return new Response(`<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${kopf}
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;padding:24px;font:18px/1.5 system-ui,sans-serif;color:#222625;background:#e9ebea}h1{font-size:26px;margin:0}a{color:inherit}</style>
</head><body><main>${inhalt}</main></body></html>`, { status, headers: { ...KOPF, ...extra } });
}

function kartenSeite(d, id, basis, website) {
  const titel = html([d.ort, d.teil].filter(Boolean).join(" ") || "Karten-Poster");
  const ziel = `${website}#${new URLSearchParams(d)}`;
  const nonce = crypto.randomUUID();
  return dokument(`<title>${titel}</title>
<meta property="og:type" content="website">
<meta property="og:site_name" content="Karten-Poster">
<meta property="og:title" content="${titel}">
<meta property="og:description" content="Karten-Poster ansehen, anpassen und drucken">
<meta property="og:url" content="${basis}/${id}">
<meta property="og:image" content="${basis}/${id}.jpg">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="${BILD_B}">
<meta property="og:image:height" content="${BILD_H}">
<meta name="twitter:card" content="summary_large_image">`,
  `<h1>${titel}</h1><p><a id="ziel" href="${html(ziel)}">Karte öffnen</a></p>
<script nonce="${nonce}">location.replace(document.getElementById("ziel").href)</script>`, 200, {
    "Cache-Control": "public, max-age=300",
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
  });
}

async function istMensch(token, ip, env) {
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST", body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
  });
  const e = await r.json();
  return e.success === true && e.hostname === env.TURNSTILE_HOST;
}

async function speichere(request, env, basis) {
  const antwort = (status, inhalt) => Response.json(inhalt, {
    status, headers: { "Access-Control-Allow-Origin": env.HERKUNFT, Vary: "Origin", "Cache-Control": "no-store" },
  });
  if (request.headers.get("Origin") !== env.HERKUNFT) return antwort(403, { fehler: "Herkunft nicht erlaubt" });
  const laenge = Number(request.headers.get("Content-Length"));
  if (!laenge || laenge > MAX_BILD + 10_000) return antwort(413, { fehler: "Bild zu groß" });
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  if (!(await env.LIMIT.limit({ key: ip })).success) return antwort(429, { fehler: "Zu viele Karten in kurzer Zeit" });

  let f;
  try { f = await request.formData(); } catch { return antwort(400, { fehler: "Anfrage unlesbar" }); }
  const [token, bild, d] = [f.get("token"), f.get("bild"), pruefeEinstellungen(String(f.get("karte")))];
  if (!d || typeof token !== "string" || !(bild instanceof Blob) || bild.size > MAX_BILD) return antwort(400, { fehler: "Angaben ungültig" });
  const u = new Uint8Array(await bild.arrayBuffer());
  if (jpegGroesse(u)?.join() !== `${BILD_B},${BILD_H}`) return antwort(400, { fehler: "Bild ungültig" });
  if (!(await istMensch(token, ip, env))) return antwort(403, { fehler: "Bot-Prüfung nicht bestanden" });

  const id = neueId();
  await env.KARTEN.put(id, u, { expirationTtl: TAGE * 86400, metadata: d });
  return antwort(201, { link: `${basis}/${id}`, tage: TAGE });
}

export default {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url);
    if (pathname === "/api/karte" && request.method === "POST") return speichere(request, env, origin);
    if (!["GET", "HEAD"].includes(request.method)) return new Response("Nicht erlaubt", { status: 405 });
    if (pathname === "/") return Response.redirect(env.WEBSITE, 302);
    if (pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n"); // Vorschau-Bots brauchen Zugriff

    const [, id, jpg] = ID.exec(pathname) ?? [];
    const { value, metadata } = id ? await env.KARTEN.getWithMetadata(id, "arrayBuffer") : {};
    if (!value) {
      return dokument("<title>Link abgelaufen</title>", `<h1>Diese Karte gibt es nicht mehr</h1>
<p>Geteilte Links gelten ${TAGE} Tage. <a href="${env.WEBSITE}">Neue Karte erstellen</a></p>`, 404, { "Cache-Control": "no-store" });
    }
    if (!jpg) return kartenSeite(metadata, id, origin, env.WEBSITE);
    return new Response(value, {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" },
    });
  },
};
