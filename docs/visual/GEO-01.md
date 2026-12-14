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
