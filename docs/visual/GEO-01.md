# GEO-01 – terrängmotorns kontrakt vid tre kameraavstånd

Undersökningen gäller `three-map-terrain@3.5.7` och MeshDisplays adapter vid
`2a57f2341f4789ff573e68f38c6760984d9f7df2`. Behåll bibliotekets plattor,
höjdsampling och vektorlager. För R5 behöver MeshDisplay välja detaljnivå utifrån
kameran, placera stationer i det aktiva terränglagrets referensram och verifiera
att det faktiskt finns laddad geometri.

## Mätning

Provet kör den installerade webbläsarmodulen i Chromium 160 med SwiftShader,
640 × 360 och DPR 1. Det använder adapterns 3 × 3 plattor, zoomval, 64 segment,
600 biblioteksenheter per platta, höjdöverdrift 3 och 150 m kjol. En lokal
PNG med konstant syntetisk höjd på 123,5 m gör avkodning och kjoldjup mätbara.
Färgerna visar plattgränser. Den gula staven är en 20 m lång mätstav.

| Kamerapose                                             | Kamera i terrängens lokala XYZ, avrundat | Laddade nivåer | Terräng + kjol, trianglar i minnet | Ritanrop | Ritade trianglar |
| ------------------------------------------------------ | ---------------------------------------- | -------------- | ---------------------------------: | -------: | ---------------: |
| [Regional](evidence/geo-01/regional.jpg)               | (187,33; −720,43; 400,73)                | 9              |                             78 336 |       19 |           78 368 |
| [Stationskontext](evidence/geo-01/station-context.jpg) | (−200,89; −194,18; 16,83)                | 9              |                             78 336 |       11 |           43 552 |
| [Närbild](evidence/geo-01/station-close.jpg)           | (−214,80; −174,88; 5,76)                 | 9              |                             78 336 |        9 |           34 848 |

Samtliga poser riktades mot samma markpunkt. Alla nio z9-plattor och deras
nio kjolar fanns kvar. Renderarens ritanrop och trianglar omfattar även
mätstaven med 32 trianglar. Kameraförflyttningen gav inga nya tileanrop.
Vid ett separat prov avbröt borttagningen av platta `9/278/153` dess pågående
HTTP-anrop med `net::ERR_ABORTED`. Efter `clean()` fanns noll cacheposter
och noll barn till terränggruppen. [Mätvärden och nätverksspår](evidence/geo-01/measurements.json).

## Kontrakt i den installerade versionen

Källrötterna nedan ligger i `node_modules/three-map-terrain/src`.
Typdeklarationerna levereras i `dist/terrain/map.d.ts` och `dist/sources/`.

| Funktion                  | Kontrakt och konsekvens för adaptern                                                                                                                                                                                                                                                                                                                                                                            | Källfil                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Koordinater och axlar     | `getPosition({lat,lon,alt},{loadTile:false})` och `getLocation({x,y,z})` ger den enskilda kartans lokala referensram. X pekar österut, Y norrut och Z uppåt. Origo bestäms av plattramen. Vid fixturens WGS84-origin blev X −215,264 och Y −174,049. Adaptern roterar runt X och skalar till scenens kilometer. Att placera stationen på (0,0) i horisontalplanet ger därför en annan punkt.                    | terrain/map.ts, geo/utils.ts                                                                   |
| Höjd, sampling och kjol   | Terrarium avkodar `256R + G + B/256 − 32768` meter. `zScale = exaggeration × tileSize / tileWidthMeters`. `getTerrainPositionSync` interpolerar på de ritade trianglarna och ger undefined vid saknad geometri. Ange `loadTile:false` för en passiv fråga. Mätningen gav 123,500003 m avkodad höjd och 150,000001 m kjoldjup efter division med zScale. Här motsvarar en horisontell biblioteksenhet 69,5486 m. | sources/elevation-source.ts, terrain/map.ts, terrain/tile.ts                                   |
| LOD och streaming         | En Map har ett zoomvärde. `addTileSegment(x,y)` och `removeTileSegment(x,y)` ändrar täckningen på samma nivå. `map.focus` prioriterar lagrens byggordning. För en annan nivå behövs en annan Map och explicit växling av täckning. `alignTo(other)` kan placera detaljkartans grupp i den regionala kartans plattram.                                                                                           | terrain/map.ts, layers/scheduler.ts                                                            |
| Noggrannhet mellan nivåer | Vid 57,7826° N, 14,1618° E gav samma WGS84-position 35,87 m skillnad i nordled när en z15-karta placerades med `alignTo` mot z9. X och höjd sammanföll. `getPosition` väljer en Mercator-platta och interpolerar latitud linjärt inom dess geografiska gränser. Kontrollera stationsankaret mot aktiv nivå och mät även närliggande landmärken i GEO-02.                                                        | terrain/map.ts, geo/utils.ts                                                                   |
| Readiness och fel         | `init()` väntar på startplattornas höjdladdningar. `whenReady()` väntar även på efterföljande laddningar, texturer och lagrens arbete. `fetchAndPlace` fångar plattfel. I ett separat enplattetest gav upprepade HTTP 503 slutligen `ready=true`, noll laddade plattor och undefined vid marksampling. Kräv laddad täckning vid fokuspunkten för lokal readiness.                                               | terrain/map.ts, io/fetch.ts                                                                    |
| Livscykel                 | Plattor äger geometri, material och avbrottssignaler. `removeTileSegment` tar bort en platta, `clean` tömmer hela kartan. Lager överlever `clean` och tas bort med `removeLayer`; adaptern anropar båda vid avmontering.                                                                                                                                                                                        | terrain/map.ts, terrain/tile.ts                                                                |
| Vektorer och material     | `VectorTiles` avkodar MVT och kan delas av Buildings, Roads, Water och Vegetation. De får plattlivscykeln via `addLayer`. Källdata kan läsas från en grövre förälder eller högst två nivåer djupare. `setMaterial` uppdaterar kartan och anslutna lager. `material.create` ger ett eget terrängmaterial. MVT-innehåll och lagergeometri verifieras i geografifixturen.                                          | sources/vector-tiles.ts, sources/source-tiles.ts, layers/feature-layer.ts, terrain/material.ts |

## Reproducera

Kör från projektroten efter installation av låsta beroenden och Playwright
Chromium. Provet startar en loopback-server på en ledig port och stänger den
efter körningen. Resultatet innehåller tre JPEG-bilder och ett JSON-manifest.

```bash
bun install --frozen-lockfile
bunx playwright install chromium
bun scripts/geo-contract-probe.mjs
```

Standardutdata är `ui-artifacts/geo-contract/`. Ett katalogargument väljer en
annan plats. GEO-01 mäter terrängbibliotekets beteende. För visuell bedömning
av stationsmodeller och verkliga kvarter behövs produktionsscenen och separat
geografisk verifiering. [Reproducerbart prov](../../scripts/geo-contract-probe.mjs)

## Beslut D-GEO-01 (2026-12-14) – adapterlösning och konsekvenser

- Status: teknisk VERIFIED (ej visuell ACCEPTED). Gates kvarstår NEEDS_RENDER/TODO; ingen R1–R5 ACCEPTED påstås. Gäller ej QA-01-readiness (ägs separat, rör ej `src/shared/*`).
- Beslut: behåll `three-map-terrain@3.5.7` + befintlig adapter. Ingen parallell tile-engine. Bibliotekets tiles, Terrarium-höjd och vektorlager (VectorTiles + Buildings/Roads/Water/Vegetation via `addLayer`) återanvänds; komplettera endast med avgränsad adapter (kamera-LOD-växling i GEO-03, georef i GEO-02, readiness-grind i GEO-05).
- Övervägda alternativ och motiv: (a) parallell tile-engine – avvisas, biblioteket löser kraven med adapter (mätningar nedan); (b) full omläggning av material/LOD nu – avvisas som scope-brott, hör till GEO-03/VEC-07; (c) ingen åtgärd – avvisas, kamera-LOD och readiness-gap blockerar R5.
- Stöd, reproducerat 2026-12-14 på bas `7c6aefa` (denna commit ligger direkt över basen på `visual/qa-geo-radio`):
  - `bun scripts/geo-contract-probe.mjs /tmp/opencode/geo-01-repro` → OK, identiskt med committad `docs/visual/evidence/geo-01/measurements.json` (z9, 9 tiles, 78336 tri i minnet; regional 19 draws/78368 tri, context 11/43552, close 9/34848; Terrarium 123.5000026 m; kjol 150.0000007 m; metersPerUnit 69.5486; cancel avbryter HTTP `net::ERR_ABORTED`, `clean()` → 0 tiles/0 barn).
  - `BEACON_URL='' bun test` → 65 pass / 0 fail / 601 expects (14 filer).
- Manifest/retention: `docs/visual/evidence/geo-01/measurements.json` (committad). JPEG (`regional.jpg`, `station-close.jpg`, `station-context.jpg`) stannar lokalt i `docs/visual/evidence/geo-01/` per Q-002 och committas ej. Repro: `bun install --frozen-lockfile`, `bunx playwright install chromium`, `bun scripts/geo-contract-probe.mjs`.
- Gap som beslutet inte döljer: (1) ingen kamera-LOD – samma 9× z9-tiles vid alla poser, inga nya tileanrop vid närmande; (2) align-fel −35,87 m N vid `alignTo` z15→z9 (`getPosition` interpolerar lat linjärt inom Mercator-platta); (3) outage ger `ready=true / 0 tiles / ground=null` (`fetchAndPlace` sväljer felfall) – ready-booleska får ej användas som lokal readiness.
- Konsekvens GEO-02 (gemensam georef): stationer/MVT/kamera/radio/labels ska använda bibliotekets lokala kart-ram (`getPosition`/`getLocation`), ej adapter-(0,0) eller legacy-projektion; validera stationsankare + närliggande landmärken mot aktiv nivå (toleransförslag ≤1 m i fixture kvarstår).
- Konsekvens GEO-03 (kamera-LOD): kamerastyrd detaljväxling med separat Map per nivå + explicit täckningsväxling; `alignTo` endast som placeringshjälp med mätt felbudget; requesttrace regional→50–300 m→tillbaka ska visa nya child-tiles och progressiv laddning; seam/skirt/z-fighting-budget dokumenteras där.
- Konsekvens GEO-05 (readiness-gap): lokal readiness = laddad täckning vid fokuspunkten (mesh + definierad ground-sample), ej `ready`/`whenReady`-booleska; parent/last-good-fallback vid detaljtile-503; sitebyte/avaktivering/unmount ska avbryta retry och gamla callbacks.
- Vektorer/material: MVT-decode och lagercykel stannar i biblioteket; geometrivalidering sker i QA-01-fixturen, ej i denna probe.
- Återöppna om: dokumenterad 3.5.7-funktion visar sig sakna det som krävs (→ parallell engine prövas), eller align-felet inte kan hållas inom GEO-02-tolerans med aktiv-nivå-ankare.
