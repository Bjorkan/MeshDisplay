# OPS-01 – lokal baslinje för MeshDisplay

Den 14 december 2026 byggdes och kördes stacktoppen för PR #9 i en egen
arbetskatalog på grenen `visual/ops-01`. Underlaget är arbetspaketets version
1.0. [Arbetskön](DOT-TRACKER.md) innehåller samtliga 62 paket.

## Vilken kod ingår i baslinjen?

| Underlag                    | Revision                                   | Betydelse                                                                                                                               |
| --------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| dev                         | `1d4378b746eb1f94c647fc1773984758f9a435bd` | Bas för PR #1.                                                                                                                          |
| Planens stacktopp           | `73d2614bdaac4c998adc96edde7d372cceecb9aa` | Gemensam förfader för raderna nedan.                                                                                                    |
| Uppmätt stacktopp           | `2a57f2341f4789ff573e68f38c6760984d9f7df2` | Två senare commits i PR #9 ändrar enbart scripts/ui-screenshots.mjs. De tillför mätvärden och behåller webbläsarens animationstid.      |
| Lokal feat/r5-meter-closeup | `77135b606a047639e67f9da1e791bcec6c0bef8c` | Tre separata commits innehåller bl.a. gemensam georeferens, stationsmodell, fokusskuggor och närbildstest. Dessa behöver mätas separat. |

De åtta öppna PR:erna hade baskedjan dev → #1 → #2 → #3 → #4 → #6 → #7 → #8 → #9.
GitHub rapporterade lyckade verify-, live-beacon-, capture- och comment-jobb för #9.
[Verifiering i CI](https://github.com/Bjorkan/MeshDisplay/actions/runs/49206484829)
och [skärmbildskörning i CI](https://github.com/Bjorkan/MeshDisplay/actions/runs/49206484855).

## Reproducera

Bun 1.4.0, Node v26.13.1, three-map-terrain 3.5.7 och Playwright 1.66.0.
CI anger Bun 1.4.4. Kör kommandona i ett rent arbetsträd på den uppmätta
revisionen. Port 3001 används av projektets terrängserver. En ny temporär
datakatalog ger tomt underlag till scenariot som läser verklig lokal backend.

```bash
bun install --frozen-lockfile
bunx playwright install chromium
BEACON_URL='' bun test
bun run build
(
  set -e
  export BEACON_URL='' VECTOR_ENABLED=false TERRAIN_ENABLED=true
  export TERRAIN_URL='http://127.0.0.1:3001/{z}/{x}/{y}.png'
  export TERRAIN_ATTRIBUTION='Synthetic terrain fixture' SITE_NAME=MeshDisplay
  export PORT=4182 UI_BASE_URL=http://127.0.0.1:4182
  DATA_DIR="$(mktemp -d)"
  export DATA_DIR
  mkdir -p ui-artifacts
  bun scripts/terrain-fixture.ts >ui-artifacts/terrain.log 2>&1 &
  terrain_pid=$!
  bun server.ts >ui-artifacts/server.log 2>&1 &
  server_pid=$!
  trap 'kill "$server_pid" "$terrain_pid" 2>/dev/null || true; wait' EXIT
  curl -fsS --retry 8 --retry-connrefused --retry-delay 1 "$UI_BASE_URL/healthz"
  bun run ui:screenshots
)
```

Skärmbildstestet använder Chromium med SwiftShader, reducerad rörelse, DPR 1
och en fast klocka (2026-01-15 15:00 UTC). Desktopvyerna använder sex syntetiska
stationer kring Jönköping och en radie på 35 km. Terrarium-servern upprepar samma
höjdplatta för varje tile. Vektorer var avstängda för en lokal körning utan extern
karttrafik. Hus, vägar, träd och strandlinje behöver därför bedömas i en senare
körning med geografiskt definierade vektorplattor.

## Uppmätt resultat

Bygge, typkontroll och lint passerade. Bun rapporterade 57 godkända tester och
280 assertions. Chromium 160.0.8195.19 klarade sju scenarier och sparade 16
bilder. [Bildpar med översikt och stationsfokus](evidence/ops-01.jpg) och
[manifest med alla bilder, URL:er och råprover](evidence/ops-01.json).
Fullstora PNG-filer finns lokalt i `ui-artifacts/` och återskapas med kommandona ovan.

| Scenario                          | Terräng / geografimotor | Tile-zoom | WebGL2-ritanrop per bildruta |
| --------------------------------- | ----------------------- | --------: | ---------------------------: |
| 01, regional dagvy                | ready / ready           |         9 |                           70 |
| 16, North repeater i skymning     | ready / ready           |         9 |                           20 |
| 12, simulerat fel i höjdplattorna | fallback / loading      |         9 |                           54 |
| 13, samma vy efter återhämtning   | ready / ready           |         9 |                        40–56 |

Mätningen räknar fyra WebGL2-ritfunktioner över de senaste tolv bildrutorna med
ritanrop. De två jämförelsebilderna har 1920 × 1080 canvaspixlar, mediumkvalitet
och avstängd omloppsbana. URL och rörelseinställning identifierar kameraläget.
Kamerans slutliga matris och verklig GPU-bildtid ingår inte i mätningen.

Den regionala vyn visar sex stationer med etiketter och relationer. I
skymningsbilden syns masten under sin etikett mot nästan svart mark. Båda
vyerna rapporterar färdiga höjdplattor, zoom 9 och full laddning. För
R5 återstår att visa mastens proportioner i ett belyst kvarter och följa
samma hus och träd mellan översikt och närbild. Ingen av R1–R5 har godkänts.
