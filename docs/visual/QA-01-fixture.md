# QA-01 · Syntetiskt testkvarter

`qa-neighborhood-v1` har en fast mätstation vid 57,78° N och
14,150390625° Ö. På zoom 14 delar plattorna 8835/4953 och 8836/4953
stationens meridian. Platsens utformning är påhittad. Byggnader, vägar,
höjdmodell och stationsmått har genererats för MeshDisplays tester utan
extern kartdata. Ingen separat offentlig datalicens har angetts.
Källangivelsen i testet är **MeshDisplay synthetic QA geography**.

## Starta datakällan

```bash
bun install --frozen-lockfile
bun scripts/terrain-fixture.ts
```

Servern lyssnar på 127.0.0.1:3001. `FIXTURE_PORT` kan ange en annan port.
Sätt följande miljövariabler för en testinstans av MeshDisplays backend.

```bash
export BEACON_URL=''
export TERRAIN_ENABLED=true VECTOR_ENABLED=true VECTOR_URL=''
export TERRAIN_URL='http://127.0.0.1:3001/{z}/{x}/{y}.png'
export TERRAIN_ATTRIBUTION='MeshDisplay synthetic QA geography'
export VECTOR_TILEJSON_URL='http://127.0.0.1:3001/tilejson.json'
export SITE_LAT=57.78 SITE_LON=14.150390625 SITE_RADIUS_KM=1
export SITE_NAME='MeshDisplay synthetic QA geography'
DATA_DIR="$(mktemp -d)"
export DATA_DIR
```

`GET /fixture.json` hos datakällan ger version, seed, mätstation och kontrollhus.
Backend läser lokal TileJSON för att upptäcka vektorplattorna. Webbläsaren hämtar
PNG och PBF från appens ordinarie `/api/terrain/tiles/` och `/api/vectors/tiles/`.
Stations- och radioobservationer tillförs separat av skärmbildstestet. Terrängservern
skapar inga nätverkshändelser.

## Data och mätvärden

- Terrarium-PNG har 256 × 256 höjdpunkter per tile på zoom 0–15. Bildkanterna
  samplar samma koordinater i båda grannplattorna. Stationen står på 120 m.
  Kvarterets plana mitt övergår i kullar utanför 320 m radie. En analytisk
  höjdfunktion med seed 1 ger reproducerbara värden på varje zoom.
- Vektordata utgår från en fast lista geometrier i meter öster och norr om
  stationen. Generatorn konverterar till WGS84 och låter GeoJSONVT klippa varje
  lager till XYZ-plattor. PBF innehåller MVT version 2, extent 4096 och
  OpenMapTiles-fält. Zoomintervallet är 0–14. Utanför kvarteret är lagren tomma.
- Hus 31 ligger 38 m öster och 35 m norr om stationen. Det är 16 × 12 m,
  har en specificerad höjd på 7 m och ett sadeltak i källdatat. De två andra
  husen har höjderna 5 respektive 12 m. Bibliotekets extrudering kan läsa
  höjderna. Egenskapen `roof:shape` dokumenterar den avsedda takformen.
- Sjö 1 har en ö som representeras av ett hål i polygonen. En bro (väg 21)
  ansluter till vägar på båda stränderna. Väg 20, hus 32 och skog 10 korsar
  plattgränsen. Ytterligare en gata har korsning och vändplan. Gräsmark och
  bostadsmark finns i separata landcover- och landuse-features.

Mätpunkterna skiljer tiledata från skärmbildens upplösning. En liten byggnad
kan falla inom samma MVT-koordinat vid regional zoom. Pröva husets
dimensioner på zoom 14. Ett verifierat objekt i PBF visar att källdatat finns.
Antalet synliga meshinstanser i en kamerapose mäts i renderern.

## Kontrollera kontraktet

```bash
bun test tests/geography-fixture.test.ts
```

Testet läser höjden med backendens Terrarium-avkodare och kontrollerar alla
256 värden längs den gemensamma plattkanten. Det läser byggnaden, bron, ön
och skogen genom de OpenMapTiles-avkodare som den installerade terrängmotorn
använder. Den klippta vägen får samma WGS84-ändpunkt på båda sidor om sömmen.
