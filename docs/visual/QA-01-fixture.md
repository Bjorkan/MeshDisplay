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
export VECTOR_ATTRIBUTION='MeshDisplay synthetic QA geography'
export SITE_LAT=57.78 SITE_LON=14.150390625 SITE_RADIUS_KM=1
export SITE_NAME='MeshDisplay'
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

## Visuellt testläge (får aldrig misstas för live)

Produktionsscenen monterar `VisualTestProbe` endast när Vite-bygget körs med
`--mode visual-test`:

```tsx
{
  isVisualTestBuild(import.meta.env.MODE) && <VisualTestProbe geo={geo} />
}
```

(`isVisualTestBuild` i `src/shared/readiness.ts`; `Scene.tsx`.)

Varje geografiscenario sätter platsnamnet till

```text
Synthetic geography · qa-neighborhood-v1
```

(`visualTestSiteName()` i samma kontrakt; `geographicScenarios` i
`scripts/ui-screenshots.mjs`.) Strängen är avsiktligt omisskännlig: ett
skärmbildsnamn, en manifestpost eller en fönsterrubrik som börjar med
`Synthetic geography ·` är en deterministisk fixtur, aldrig en livesändning.
CI bygger skärmbilder med `bun run build --mode visual-test`
(`.github/workflows/ui-screenshots.yml`); produktionsbygget monterar aldrig
proben och exponerar aldrig `window.meshDisplayVisualSample`.

## Readiness-kontrakt

Definitionen bor på ett ställe: `src/shared/readiness.ts`. Proben
(`src/engine/terrain/VisualTestProbe.tsx`) samplar den efter varje renderad
bildruta och skärmbildsharnesset (`waitForGeography` i
`scripts/ui-screenshots.mjs`) konsumerar probens rapport ordagrant — inga
tröskelvärden dupliceras i harnesset.

| Fält                       | Villkor                                                                                                                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `terrainReady`             | Minst en laddad terrängtile, och alla cachade tiles laddade (`terrainTiles > 0 && terrainTiles === totalTiles`).                                                                                                                            |
| `perLayer` / `vectorReady` | För vart och ett av `water`, `buildings`, `roads`, `vegetation`: `features > 0 && meshes > 0`. Båda räknarna inspekteras — features utan mesh betyder avkodat men aldrig ritat, mesh utan features betyder gammal eller främmande geometri. |
| `cameraSettled`            | Tre på varandra följande renderade bildrutor med identisk kameramatris (eps 1e-8). En stillastående bildräknare räknas aldrig som satt.                                                                                                     |
| `labelsReady`              | Minst en `.node-label` finns, och varje etikett är antingen dold eller synligt placerad (har transform). En synlig etikett utan transform blockerar readiness.                                                                              |
| `error`                    | Måste vara `null`. Med fel och kvarvarande tiles rapporteras `degraded`, med fel och noll tiles `error`.                                                                                                                                    |
| `ready`                    | Sant endast när alla ovanstående villkor gäller samtidigt.                                                                                                                                                                                  |

Livscykeln (`describeReadinessKind`) skiljer på `disabled` (ingen
tile-motor), `loading` (motorn finns men noll laddade tiles), `partial`
(några tiles eller ofullständiga vektorlager), `ready`, `degraded` och
`error`. Den är separat från de äldre DOM-attributen `data-terrain`
(`ready`/`fallback`) och `data-geo` (`disabled`/`loading`/`ready`) i
`Scene.tsx`, som lämnats oförändrade så att befintliga
regressionsväntor fortsätter gälla. `fallbackActive` i probrapporten är sann
närhelst terrängen inte är komplett — då är det den platta fallbacken (eller
äldre grid) som betraktaren ser, inte tile-motorn.

## Scenarioposer

| Scenario            | Radie | Himmel   | Urval                     | Motsvarighet         |
| ------------------- | ----- | -------- | ------------------------- | -------------------- |
| `geography-region`  | 8 km  | dag      | inget (översikt)          | R1 (regional dagvy)  |
| `geography-station` | 1 km  | skymning | QA-referensstationen vald | R2 (stationskontext) |

Båda kör `orbit=false, traffic=false, labels=true, quality=medium` på
1920 × 1080, DPR 1. Fixture-version, seed och origin hämtas från
`GET /fixture.json` och bäddas in i manifestet tillsammans med probens
`terrainTiles`, `perLayer`-räknare, `kind` och kameramatris.

## Manifestfält (QA-01a + QA-01b)

Varje `manifest.json` anger toppnivå-`sha` (harnessens `git rev-parse HEAD`,
`'unknown'` utan repometadata), `screenshots`, `failures`, `browser`,
`fixtureTime`, `captures` och en `fixture`-sträng. Per capture i `captures`:

| Fält                                                                                      | Betydelse                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sha`                                                                                     | Kodrevisionen skärmbilden togs mot                                                                                                                                                                                          |
| `capturedAt`                                                                              | Harnessens väggklocka (ISO) vid capturen — exkludera i byte-jämförelser                                                                                                                                                     |
| `pose`                                                                                    | Strukturerade kameraparametrar: `sky`, `quality`, `orbit`, `labels`, `traffic`, `kiosk`, `selected` (`null` vid frånvaro)                                                                                                   |
| `probe`                                                                                   | `window.meshDisplayVisualSample()`-rapporten vid `--mode visual-test`-byggen, annars `null` (dokumenterat beteende, ej fel)                                                                                                 |
| `fixtureVersion`, `seed`, `origin`                                                        | Fixturkontrakt från `/fixture.json` (endast `geography-*`-captures)                                                                                                                                                         |
| Probrapportfält                                                                           | `frame`, full `camera`-matris, `terrainTiles`/`totalTiles`, `terrainReady`, `layers`, `perLayer` (features+meshes), `vectorReady`, `labelCount`, `labelsReady`, `cameraSettled`, `error`, `kind`, `fallbackActive`, `ready` |
| `url`, `viewport`, `deviceScaleFactor`                                                    | Rå sid-URL, viewportgeometri (DPR låst till 1)                                                                                                                                                                              |
| `dataOrigin`, `sourceState`, `nodes`                                                      | Snapshot-proveniens och nodantal                                                                                                                                                                                            |
| `canvasPixels`, `terrain`, `geography`, `tileZoom`, `tileProgress`, `webgl2DrawsPerFrame` | Renderat tillstånd och GPU-ritanrop                                                                                                                                                                                         |

## Live-provider-test (separat beslut, ej del av QA-01-gaten)

Ett verkligt Jönköping/Vättern-test kräver nätverk, gör inga pixelbaselines
och ingår inte i QA-01-verifieringen. En sådan spike förvaras avsiktligt
utanför repohistoriken tills ägaren beslutar om ett spårat live-kontrakt
(se beslut F-C i paketets beslutslogg); skärmbildsflödet använder endast den
lokala deterministiska fixturen (`UI_GEO_FIXTURE_URL`).

## Kontrollera kontraktet

```bash
bun test tests/geography-fixture.test.ts
```

Testet läser höjden med backendens Terrarium-avkodare och kontrollerar alla
256 värden längs den gemensamma plattkanten. Det läser byggnaden, bron, ön
och skogen genom de OpenMapTiles-avkodare som den installerade terrängmotorn
använder. Den klippta vägen får samma WGS84-ändpunkt på båda sidor om sömmen.
