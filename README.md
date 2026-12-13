# Karten-Poster

Minimalistische Karten von jedem Ort, fertig für Laserdrucker, Lasercutter und 3D-Drucker. Läuft komplett im Browser.

**[Karten-Poster öffnen](https://werty1st.github.io/karten-poster/)**

![Karten-Poster mit der Hamburger HafenCity](vorschau.png)

## Was es kann

- Ort oder PLZ suchen, Karte durch Ziehen verschieben, Ausschnitt per Regler wählen
- Gebäude überall, gar nicht oder nur im gesuchten Ortsteil zeigen
- Titel, PLZ und Koordinaten links, mittig, rechts oder ausgeblendet
- Fertige Karte teilen: kurzer Link mit Vorschaubild (14 Tage) oder dauerhafter Link ohne Speicherung
- 10 × 15 cm bis A3 oder eigene Größe, Hoch- und Querformat

| Ausgabe für | Kleinste Linie | Dateien |
|---|---|---|
| Laserdrucker | 0,1 mm | PDF (über den Druckdialog), SVG |
| Lasercutter (gravieren) | 0,2 mm | SVG: Schwarz und Grau gravieren, Rot schneiden |
| 3D-Drucker, 0,4-mm-Düse | 0,46 mm | 3MF mit drei Filamenten, STL |

Linien und Lücken, die das Gerät nicht schafft, werden verbreitert oder zusammengefasst. Die Grenze lässt sich unter „Feinheit anpassen“ ändern.

## Selbst bauen

```bash
cd webapp
npm ci
npm test
npm run build   # schreibt karten-poster.html ins Hauptverzeichnis
```

`karten-poster.html` ist eine einzelne Datei und läuft per Doppelklick, ohne Server.

### Kurze Links (optional)

`teilen/` ist ein Cloudflare Worker, der Vorschaubilder für Messenger ausliefert. Für eine eigene Kopie: KV-Speicher und Turnstile-Widget anlegen, Adressen und IDs in `teilen/wrangler.jsonc` und `webapp/src/teilen.js` anpassen, dann:

```bash
cd teilen
npm test
npx wrangler@4 secret put TURNSTILE_SECRET
npm run deploy
```

Ohne Worker funktioniert alles außer dem kurzen Link.

## Daten und Datenschutz

- Die Ortssuche fragt [Nominatim](https://nominatim.org), die Karte kommt von [OpenFreeMap](https://openfreemap.org). Beide Dienste sehen dabei die Anfrage und die IP-Adresse. Gerechnet wird nur im Browser.
- **Kurzer Link:** Einstellungen, Texte und Vorschaubild liegen 14 Tage bei Cloudflare, danach werden sie gelöscht. Beim Erstellen prüft Cloudflare Turnstile, ob ein Mensch klickt.
- **Dauerhafter Link:** Alle Angaben stehen hinter dem `#` im Link, es wird nichts gespeichert.
- Wer gedruckte Karten weitergibt, muss die Quelle nennen: „OpenFreeMap © OpenMapTiles Data from OpenStreetMap“. Beim Laserdrucker lässt sie sich klein aufs Blatt drucken, sonst passt sie auf die Rückseite.

Die Geometrie rechnet [Manifold](https://github.com/elalish/manifold) als WebAssembly. 

## Lizenz

[MIT](LICENSE). Lizenztexte der eingebauten Bibliotheken und der Schrift: [lizenzen.txt](https://werty1st.github.io/karten-poster/lizenzen.txt)
