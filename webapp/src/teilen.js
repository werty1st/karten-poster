// Kurzer Link mit Vorschaubild über den Cloudflare Worker in /teilen.
import { FARBEN } from "./geo.js";

const DIENST = "https://karte.werty1st.de";
const SITEKEY = "0x4AAAAAAGtY9AJ2u0JAWXJL"; // öffentlich, gehört zu Turnstile
const [B, H] = [1200, 630]; // übliches Format für Linkvorschauen

// Poster mittig, dahinter dieselbe Karte groß und abgedunkelt
export async function vorschaubild({ svg, b, h }) {
  const bild = new Image();
  bild.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    await bild.decode();
    const c = Object.assign(document.createElement("canvas"), { width: B, height: H }), x = c.getContext("2d");
    x.fillStyle = FARBEN.land;
    x.fillRect(0, 0, B, H);
    const gross = (Math.max(B / b, H / h)) * 1.25; // Rand und Schrift liegen dadurch außerhalb
    x.globalAlpha = 0.18;
    x.drawImage(bild, (B - b * gross) / 2, (H - h * gross) / 2 + h * gross * 0.05, b * gross, h * gross);
    x.globalAlpha = 1;
    const m = Math.min((B - 60) / b, (H - 44) / h), [w, hoch] = [b * m, h * m], [px, py] = [(B - w) / 2, (H - hoch) / 2];
    x.fillStyle = FARBEN.weiss;
    x.fillRect(px, py, w, hoch);
    x.drawImage(bild, px, py, w, hoch);
    for (const q of [0.85, 0.7, 0.5, 0.3]) {
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= 240_000) return blob;
    }
    throw new Error("Vorschaubild ist zu groß");
  } finally { URL.revokeObjectURL(bild.src); }
}

let skript;
function ladeTurnstile() {
  skript ??= new Promise((ok, fehler) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.onload = ok;
    s.onerror = () => { skript = undefined; s.remove(); fehler(new Error("Bot-Schutz konnte nicht geladen werden")); };
    document.head.append(s);
  });
  return skript;
}

// Meist unsichtbar; nur im Zweifel erscheint in `feld` ein Häkchen
async function pruefe(feld, beiFrage) {
  await ladeTurnstile();
  let id;
  try {
    return await new Promise((ok, fehler) => {
      const nein = () => fehler(new Error("Bot-Prüfung nicht bestanden"));
      setTimeout(nein, 90_000);
      id = window.turnstile.render(feld, {
        sitekey: SITEKEY, appearance: "interaction-only", language: "de", callback: ok,
        "error-callback": () => { nein(); return true; }, "timeout-callback": nein, "before-interactive-callback": beiFrage,
      });
    });
  } finally { if (id !== undefined) window.turnstile.remove(id); }
}

export async function kurzerLink(karte, einstellungen, feld, beiFrage) {
  const [bild, token] = await Promise.all([vorschaubild(karte), pruefe(feld, beiFrage)]);
  const f = new FormData();
  f.set("karte", einstellungen);
  f.set("token", token);
  f.set("bild", bild);
  const r = await fetch(`${DIENST}/api/karte`, { method: "POST", body: f, signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.fehler ?? `HTTP ${r.status}`);
  return j.link;
}
