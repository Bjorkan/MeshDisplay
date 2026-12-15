# MeshDisplay – Living Mesh: nästa pull request

**Föreslagen PR-titel:** `feat: immersive presentation mode, automatic camera tours and live packet storytelling`

**Baslinje:** [PR #17](https://github.com/Bjorkan/MeshDisplay/pull/17), i det skick den hade vid sammanställningen den 15 december 2026: [`7411b44e4e87e652d7007c0895f189ccaa6bcc7f`](https://github.com/Bjorkan/MeshDisplay/tree/7411b44e4e87e652d7007c0895f189ccaa6bcc7f). Utgå från `dev` efter att PR #17 har mergats. PR-numret för nästa ändring är inte fastställt.

**Tekniskt reviderad:** 15 december 2026. Kameraspecifikationen har dessutom skärpts: den nuvarande automatiska orbit-implementeringen ska ersättas, inte utökas. Bibliotek, byggkedja och integrationspunkter har kontrollerats mot samma commit, inklusive `package.json`, `bun.lock`, Dockerfile, Vite-konfiguration, CI, frontend, terrängrenderare och Beacon-backend. Versionsnumren nedan avser detta låsta kodläge, inte rekommenderade uppgraderingar.

**Implementation base:** PR #17 är mergad i `dev` via [7c203f2](https://github.com/Bjorkan/MeshDisplay/commit/7c203f23f7d7a06de0d96048a68a1629ec980463). Detta är startpunkten för det nya arbetet; specifikationens äldre SHA avser kodgranskningen före merge.

## 1. Produktmål

MeshDisplay är en levande, geografiskt förankrad retro-/voxel-/low-poly-värld som gör det roligt att betrakta ett verkligt MeshCore-nätverk. Den ska fungera på TV, smartboard, informationsskärm och vanlig dator, även vid kontinuerlig visning under flera timmar.

Tänk en digital modelljärnväg: repeatrar, room servers och observers är infrastrukturen; radiopaketen är det som rör sig i världen. Inspirationen är framför allt Transport Tycoon Deluxe, SimCity 2000, Townscaper och fysiska modelljärnvägar. Det är upplevelsen och formspråket som är referensen, inte en kopia av spelens menyer.

MeshDisplay kompletterar Beacon. Beacon ansvarar för nätverksanalys, historik, telemetri, detaljerad paketinspektion och felsökning. MeshDisplay ska inte duplicera dessa funktioner eller bli en traditionell dashboard eller chattklient.

**Överordnat krav: gör meshet roligare att betrakta utan att förvanska den faktiska radioaktiviteten.**

## 2. Baslinje och avgränsning

Följande funktioner finns redan i PR #17 och ska bevaras, inte implementeras på nytt:

- Separata livepakethändelser från Beacon, efter persistens, levererade via webbläsarens WebSocket med snapshots som reservmekanism.
- Flera självständiga paket på samma länk, sekventiella kända radiohopp och växande länkar i rätt riktning.
- Regional och inzoomad nodskala i Miniature, med mjuk krympning, omplacering och återgång. Avlägsna noder behåller regional storlek.
- Voxelmodeller för paket, kameravänd orientering, popcorn-animation och storlekslägen på nominellt 40/64/96 CSS-pixlar vid färdens mitt, med reservsymboler vid behov.
- Trafikankare oberoende av synliga nodmodeller, inklusive trafik som kommer in från eller fortsätter utanför kameravyn inom nätverkets datamässiga område.
- Grundläggande manuell kamerafokusering, kioskläge, nodetiketter, grafikprofiler och två ljuslägen (`day`/`night`). Befintlig manuell kameranavigation och gamla bokmärken ska bevaras. Den enkla automatiska orbit-loopen är däremot en känd brist och ska ersättas, inte bevaras som implementationsgrund.

**Viktig förändring i aktuell baslinje:** den tidigare MapLibre-motorn har tagits bort. Nästa PR ska byggas för Miniature/Three.js och ska inte återinföra MapLibre eller ett dubbelt motorgränssnitt. Delade rena funktioner kan fortfarande hållas oberoende av renderaren.

Baslinjen har ännu inte slutligt godkänd CI vid sammanställningen: [CI-körning 49631975512](https://github.com/Bjorkan/MeshDisplay/actions/runs/49631975512) har ett formateringsfel; live-Beacon-jobbet är godkänt. Produktionsbildernas workflow är godkänt, medan övriga UI-körningar ännu inte var färdiga vid kontrollen. Verifiera den faktiska merge-committen och åtgärda eventuella kvarstående regressioner innan ny funktionalitet läggs ovanpå den. Att kod finns i PR #17 är inte samma sak som att den är fullständigt testad.

## 3. Presentation och Explore

### Presentation: inget permanent UI

Presentationsläget ska som normalbild visa **endast den levande världen**. Inget permanent produktnamn, nätverksnamn, statistikfält, anslutningsindikator, sidfot, verktygsfält, kompass, inställningsknapp eller panel. Ingen permanent menyikon eller exit-knapp heller.

Tillåtna delar av presentationen är själva landskapet, nodmodellerna, radiolänkarna, flygande paket och tillfälliga världsförankrade nod- och paketetiketter. Vanliga nodnamn ska som standard inte ligga permanent över alla noder i Presentation. Tillfällig information ska försvinna igen och är en del av scenen, inte en HUD.

Kart- och dataleverantörernas obligatoriska attribution är ett separat licenskrav, inte en produktfunktion. Kontrollera de faktiska licensvillkoren för alla datakällor innan permanent attribution ändras. Om attribution får visas via en diskret åtkomlig informationsvy, välj det; om synlig attribution krävs ska den minsta tillåtna attributionen behållas. Dölj inte obligatoriska krediter i strid med licensen.

Presentation ska stödja två kamerabeteenden:

- **Autopilot:** automatisk kameratur mellan olika delar av nätverket.
- **Fast vy:** vald regional eller lokal kameravy, utan automatisk förflyttning.

Autopilot är föreslaget standardval för en ny presentationsprofil. En sparad preferens ska respekteras. Det ska gå att öppna en bokmärkt URL direkt i Presentation utan att först använda en meny.

### Explore: tillfälligt interaktivt gränssnitt

Mus-, tangentbords- eller touchinteraktion pausar autopiloten. Kontroller visas först vid aktiv interaktion. Explore ska ha de funktioner som behövs för att flytta, rotera, zooma, hitta eller välja en nod, ändra inställningar, öppna Beacon och växla mellan Presentation och Explore.

- Escape ska alltid ge en begriplig väg ut ur aktiv nodmarkering, öppet fönster eller presentationsläge. Touchanvändare ska kunna nå samma funktion utan tangentbord.
- Efter exempelvis 120 sekunders inaktivitet kan Presentation/autopilot återupptas om användaren har aktiverat detta. Detta får inte avbryta pågående användning eller inställningsredigering. Manuell permanent paus ska respekteras.
- Bevara URL-inställningar och sparad kameravy så långt de fortfarande är relevanta efter PR #17; stöd gamla `kiosk`/`orbit`-länkar genom en dokumenterad kompatibilitetsmappning. Autopilot får inte skriva kamerabokmärket varje bildruta.
- Helskärm ska erbjudas genom användarinteraktion enligt webbläsarens regler. Presentation får fungera även utan Fullscreen API eller efter avvisad fullscreen-begäran.
- Visa ett kort, tydligt fel- eller återanslutningstillstånd bara när det behövs. Behåll senaste kända landskap vid avbrott, men låtsas inte att gammal trafik är live.

## 4. Retrodesign utan AI-antimönster

Designen ska kännas handgjord, inte som en SaaS-mall med ett retrofilter. Terräng, voxelmodeller, sparsam typografi och konsekventa animationer ger produkten sin karaktär.

- Inga permanenta dashboardkort, bento-layout, KPI-rader, pillformade badges, glassmorphism, dekorativa gradienter, glow, accentstreck, CRT-scanlines, militär- eller cyberpunkdekor.
- Inga stora rubriker med generiska versala överrubriker eller upprepade informationsblock.
- Solida matta ytor och enkla kantiga kontroller där UI faktiskt behövs. Använd funktionella, projektspecifika pixel-/voxel-ikoner där de är begripliga; undvik ikonöverlastning.
- Endast Pixelify Sans (400–700) för logotyp, rubriker, stora statistikvärden och framträdande kartetiketter, samt Rubik (300–900) för läsbar stationsinformation, etiketter, menyer, knappar och löptext. Använd tabulära siffror där det behövs, inte ett tredje monospace-typsnitt. Båda levereras som lokala variabla fontfiler med SIL OFL 1.1 i `public/fonts/`; inga externa fonttjänster vid körning. Å, Ä och Ö ska fungera i båda.
- En neutral, landskapskompatibel palett. Tidigare oliv-/elfenbenspalett är en möjlig utgångspunkt, inte en fast stilregel. Bevara befintlig SNR-semantik och paketmodellernas färger.
- Anpassa text och tryckytor till TV-avstånd och smartboard. Testa ljus och mörk terräng, olika upplösningar, tangentbord, touch och `prefers-reduced-motion`. Normal text ska ha minst 4,5:1 kontrast där den renderas mot sin definierade bakgrund.
- UI får inte vara ett eget visuellt skådespel. Rörelse i gränssnittet begränsas till korta funktionella övergångar; radiotrafik och kameraregissering står för upplevelsen.

Dokumentera produktgränser i `docs/PRODUCT.md` och designregler i `docs/DESIGN.md` (föreslagna filnamn som följer befintlig `docs/`-struktur). Uppdatera `docs/ROADMAP.md` och README i samma PR så att äldre MapLibre- och dashboardplaner inte styr arbetet tillbaka mot fel produkt. Hänvisa från repositoryts agentinstruktioner om sådana finns; en rotfil `AGENTS.md` hittades inte vid den aktuella committen.

## 5. Autopilot – automatisk kameraregissör

Bygg om den automatiska kamerastyrningen från grunden. Inför en gemensam `CameraController` som äger kamerans rörelse och en testbar `CameraDirector` som väljer motiv och regisserar turen. Återanvänd Three.js-renderaren, `PerspectiveCamera`, koordinatsystemet och `OrbitControls` **för manuell interaktion**; återanvänd inte den befintliga automatiska orbit-loopen som grund för autopilot. Det behövs inte en ny kartmotor eller en extern tweenmotor.

### Varför nuvarande orbit inte räcker

I den granskade `MiniatureScene.tsx` finns en `setInterval(..., 1000)` som roterar kamerans offset runt `controls.target` en grad per tick och därefter anropar `controls.update()`. Den hoppar över tickar när `moving` är sant. Det är diskreta steg, inte en kontinuerlig, tidsbaserad rotation. `controls.update()` kan dessutom utlösa `change`, vilket går via `changed()` till `chunks.setMoving(true)`, ett fördröjt `settled()` (180 ms), terrängrequest, nätverksreconcile och `saveBookmark()`. Automatisk rotation kan alltså behandlas som upprepade manuella gester, med onödigt arbete och bokmärkesändringar. I samma kod använder manuell nodfokus `placeCamera()` för en direkt positionering utan en planerad kamerabana. Detta är identifierade arkitekturproblem i koden, inte en uppmätt diagnos av alla observerade visuella fel.

**Krav:** ta bort den sekundvisa orbit-timern och ersätt den med ett gemensamt, kontinuerligt rörelsesystem. Även enkel rotation runt ett fast motiv ska använda den nya kontrollern. Orbit är ett kamerabeteende, inte ett parallellt system. Autopilot får inte använda den manuellt valda noden som intern styrsignal; automatiskt fokus får inte öppna Explore, ändra `selected` eller starta om trafik.

### Kamerabeteenden

| Motiv              | Beteende                                                                 | Föreslagen varaktighet              |
| ------------------ | ------------------------------------------------------------------------ | ----------------------------------- |
| Regional överblick | Bred vy över nätverket, eventuellt långsam rotation                      | 30–60 s                             |
| Repeaterbesök      | Mjuk närbild, visa nodbubbla och lokal trafik                            | 20–40 s                             |
| Room server        | Visa noden och dess omgivning                                            | 20–40 s                             |
| Observer           | Visa observern eller dess association med primär nod                     | 20–40 s                             |
| Neighborhood       | Visa flera geografiskt närliggande noder                                 | 20–40 s                             |
| Flyover            | Lyft vid behov, förflytta, sjunk mjukt mot nästa motiv                   | 5–12 s                              |
| Rest               | Stilla vy med tid för tittaren att observera                             | Anpassas efter turen                |
| Packet follow      | Följ ett verkligt paket eller dess område när en lämplig känd rutt finns | Högst den naturliga trafiksekvensen |

Tiderna är startvärden, inte låsta produktkrav. Kameran ska inte röra sig konstant. Undvik att jaga varje inkommande paket eller abrupt byta motiv. Packet follow är ett senare delsteg efter stabil nodtour; om en rutt tar slut, försvinner eller är för kort, återgå mjukt till en normal vy utan att upprepa paketet.

### Motivval

Använd verifierade koordinater och kända nodtyper. Väg in aktuell aktivitet, geografisk variation, hur länge sedan noden visades, kända länkar och tillgänglig terräng. Aktiva repeaters får gärna prioriteras, men mindre aktiva repeaters, room servers och observers måste också kunna visas. Associerad observer ska inte ge en separat påhittad plats. Saknas en nodtyp i området, hoppa över den i stället för att hitta på ett motiv.

### Kamera och terräng

- Kontinuerliga, tidsbaserade förflyttningar av kamerans mål, avstånd, pitch och bearing. Härled kamerans position från denna pose, i stället för att interpolera position och mål oberoende på sätt som ändrar den avsedda radien. Använd mjuka hastighets- och accelerationsövergångar; inga sekundvisa hopp, plötsliga riktningsbyten eller onödiga 360°-rotationer.
- Vid ren orbit: behåll ett stabilt geografiskt mål, kameravstånd och pitch; ändra bearing mjukt med monotontid. Föreslaget utgångsvärde 0,5–1,5°/s, med mjuk start och stopp och möjlighet till helt stilla vy. Håll motivet i bild och anpassa zoom efter befintlig regional/nära nodstorlek.
- Vid längre resa: planera en bana med försiktig utzoomning/lyft, geografisk förflyttning och inflygning; kortare lokala resor kan göras direkt. Anpassa varaktighet till avstånd och zoomskillnad, inte en fast timeout för alla resor. Vänta med närbild tills terräng och motiv faktiskt är redo.
- Gör manuell nodfokus till en kort, avbrytbar övergång i samma kamerasystem, inte ett direkt hopp, utom vid reducerad rörelse eller uttrycklig direktnavigation. Användarens pan/zoom/rotation har alltid företräde. Vid övertagande ska nästa manuella rörelse börja exakt vid aktuell kamerapose, utan snap tillbaka till ett gammalt mål.
- Respektera zoom-/pitchbegränsningar, verklig markhöjd och ett verifierat säkerhetsavstånd till terräng och nodmodeller. Om säkert underlag saknas, behåll en fungerande vy eller välj annat motiv; påstå inte att enbart interpolering garanterar kollisionsfri flygning.
- Förbered nästa områdes terräng inom befintliga worker-, request- och cachebudgetar. Inga obegränsade förladdningar. Om höjddata saknas, vänta i säker överblick eller välj annat motiv.
- Återanvänd regional/nära nodtransformation från PR #17; inga nya storleksregler som motverkar den.
- Avbryt automatiska rörelser direkt vid manuell input. Vid reducerad rörelse, använd lugn fast vy eller omedelbara användarstyrda byten enligt preferensen, inte automatiska flyovers.
- Paketens klocka, hopföljd, länktillväxt och aktuella animationer ska överleva varje kameraförflyttning och lägesväxling.

## 6. Flytande nodbubblor

Ersätt den stora permanenta stationsinspektören med en liten världsförankrad, kantig pratbubbla när en nod markeras eller autopiloten visar upp den. Bubblan ska följa modellens aktuella position (inklusive transformation och kollisionsförskjutning), inte en fast skärmposition eller en föråldrad koordinat.

Exempel (illustrativt):

```text
┌───────────────────────┐
│ Huskvarna Höjd        │
│ Repeater              │
│ ↓ 7 in · ↑ 4 ut / 1m  │
└──────────┬────────────┘
           ▾
         [nod]
```

- Namn, nodtyp och högst en eller två korta rader om aktivitet eller senast hörd. Långa nodnamn kapas/hanteras utan att layouten växer okontrollerat.
- En huvudbubbla åt gången. Kort fly-by (cirka 2–4 s) eller längre vid ett avsiktligt stopp; manuellt markerad nod behåller bubblan tills den avmarkeras. Ingen konstant blinkning.
- Räkna unika, observerade och attribuerade inkommande/utgående paket eller paketben under ett tydligt rullande tidsfönster, föreslaget 60 s. Deduplicera mottagningar av samma paket/hopp. Beskriv dem som kända/observerade, inte som komplett sändningsstatistik. Skilj okänd data från noll aktivitet.
- En visuell RX-/TX-reaktion eller text som ”Tar emot” kan synkroniseras med ett faktiskt animerat hopp. Säg inte att en nod vidarebefordrar ett paket utan underlag för motsvarande hopp.
- Placera bubblan så att den inte täcker själva noden eller paketets viktigaste färdväg. Dölj vid terrängocklusion, bakom kameran eller utanför synfältet. Kort fade/uppåtglidning, utan ständig rörelse.
- I Explore ska ett diskret sätt att öppna mer information i Beacon finnas. Ingen ny fullständig analysinspektör.

## 7. Paketmetadata från Beacon

Paketanimationen ska kunna visa vem som ursprungligen skickade paketet och, vid riktad trafik, vem det är avsett för. En repeater som vidarebefordrar ett paket är inte automatiskt ursprunglig avsändare eller slutlig mottagare.

### Verifierade möjligheter

Tidigare API-kontroll mot Meshat.se:s Beacon-instans (v2.3.4) bekräftade:

- `GET /api/v1/packets` kan leverera `latestObserver.resolvedSource` och `resolvedDestination` med `confidence` och nodkandidater.
- `GET /api/v1/packets/{packetHash}` kan innehålla `originPubkey`, `parsedPayload` och kanal-/avkodningsinformation. Ett prov på Advert gav en ursprunglig publik nyckel.
- `GET /api/v1/messages` levererade i stickprov från Jönköpingsområdet `packetHash`, `channelHash`, `senderName`, `content` och `sentAt`.
- `GET /api/v1/channels` levererade bland annat `id`, `name`, `channelHash`, `keyKnown` och `isHashtag`. Standardkanalen heter `Public` (utan # i API:t). Kända hashkollisioner innebär att en kort kanalhash inte ensam säkert identifierar ett kanalnamn.
- Vid ett stickprov på tio direktmeddelanden hade ett entydig avsändare och mottagare; övriga hade flera kandidater. Detta är inte ett representativt mått på total träffsäkerhet.

Det är ännu inte verifierat vilka av dessa metadata som levereras direkt i Beacons WebSocket-händelser. Undersök den faktiska WS-kontraktsversionen innan implementation; utgå inte från att REST-fält finns i streamen.

### Föreslagen datamodell och pipeline

Behåll befintliga `TrafficEvent.from`/`to` som radiohoppets ändpunkter. Lägg till valfri paketreferens (full verifierad hash där tillgänglig) och separat, typad presentationsmetadata för ursprunglig avsändare, slutlig mottagare, kanal och godkänd meddelandepreview. Inkludera proveniens och tillförlitlighet där det behövs. Använd befintlig logisk paketkorrelation/tidsfönster för att inte blanda ihop återkommande hashvärden eller hash-lösa observationer.

1. Ta metadata direkt från giltig WS-observation om den finns där. Återanvänd befintligt nodregister för namnuppslag från entydig publik nyckel.
2. Berika annars asynkront via ett begränsat backendflöde: cache, sammanslagna förfrågningar, rate limit, kort TTL och backoff vid fel. En uppslagning per logiskt paket, aldrig ett REST-anrop per hop eller frame. Använd effektiv meddelandeström/backfill om tillgänglig i dokumenterat API.
3. Börja paketanimationen direkt med befintliga data; vänta aldrig på metadata. Leverera senare metadata som separat uppdatering kopplad till samma paketreferens utan att starta om animationen. Hantera sena uppdateringar även under efterföljande radiohopp.
4. Förnya relevanta typer, Zod-scheman, eventvalidering och WS-/snapshot-kompatibilitet. Äldre data utan metadata ska fungera oförändrat.
5. Visa bara namn vid exakt ursprungskälla eller en ensam högkonfidenskandidat utan motstridigt underlag. Vid okänd, tvetydig eller konfliktande identifiering, visa pakettypen i stället. Namn som kommer från avkodad kanaltext ska märkas/hanteras som uppgivet avsändarnamn, inte som kryptografiskt verifierad identitet om Beacon inte verifierat den.

## 8. Flytande paketetiketter och meddelanden

Etiketterna ska följa voxelpaketets projicerade skärmposition genom hela kända rutten. De visas tydligast runt popcorn-effektens mitt, men texten ska ha stabil och läsbar skärmstorlek. Kort fade in/ut; ingen stor chattyta, ingen permanent logg.

| Paket/metadata                               | Illustrativ etikett                                        |
| -------------------------------------------- | ---------------------------------------------------------- |
| Advert med känd ursprungsnod                 | `Jespers companion`                                        |
| Riktat paket med känd mottagare              | `Till Jesper`                                              |
| Riktat paket med båda kända                  | `Anna → Jesper`                                            |
| Endast avsändare känd                        | `Från Anna`                                                |
| Ingen säker identifiering                    | `Direktmeddelande`, `Request`, `ACK` eller motsvarande typ |
| Publikt gruppmeddelande, godkänt för visning | `Public · Jesper` + kort meddelandetext                    |

Använd samma regel för alla relevanta pakettyper där slutmottagare kan identifieras, inklusive request/response när underlaget stöder det. ACK får inte automatiskt få avsändare/mottagare baserat på ett gissat tidigare meddelande.

Advert och vanliga riktade paket behöver oftast bara en kort textrad ovanför modellen. Avkodade publika meddelanden kan få en liten kantig pratbubbla med kanal, uppgivet avsändarnamn och kort text (föreslaget max två textrader). Visa innehållet tillräckligt länge för läsning där det naturliga hoppet medger det; saknas utrymme/tid, visa endast kanal och avsändare. Förläng eller repetera inte radiotrafiken för att visa text.

### Integritet och skärmvisning

- Avsändar-/mottagarnamn ska kunna stängas av. Direktmeddelanden får visa entydig adressatmetadata om användaren har valt namnvisning; privata meddelandens innehåll ska aldrig visas.
- Visning av meddelandetext är **avstängd som standard**, särskilt i TV-/publika presentationsprofiler. Användaren väljer uttryckligen tillåtna offentliga kanaler (initialt `Public`, senare explicit allowlist för andra säkert identifierade publika kanaler).
- `keyKnown` eller lyckad avkryptering betyder inte automatiskt att en kanal är publik eller får visas. Kanalhashkollision, okänd kanal eller osäker klassificering ska ge ingen meddelandetext. Använd dokumenterad entydig kanalkoppling; om den inte kan säkerställas, låt endast neutral paketmetadata visas.
- Ingen klientavkryptering, inga privata kanalnycklar, ingen användarinmatad nyckelhantering, ingen kopiering av chattarkiv. Använd bara innehåll Beacon redan gjort tillgängligt för den uttryckligen godkända visningen.
- Tillämpa serverpolicy innan text levereras till webbläsaren (t.ex. konfigurerad tillåtelselista och opt-in; klientpreferenser kan ytterligare begränsa). Döljande CSS är inte ett sekretesskydd. Begränsa innehållslängd, rendera som ren text, logga inte innehåll eller hemligheter, använd kortlivad begränsad cache.

### Rendering och täthet

Återanvänd ett begränsat antal text-/bubbelelement. Visa inte en etikett på varje enskilt paket vid hög belastning; prioritera läsbara, synliga paket med relevant metadata och vald nod. Undvik överlappning med andra etiketter, viktig nodbubbla och bildkant. En etikett får försvinna utan att paketet försvinner. Ändra text/position utan att återskapa GLB-instansbatchar, terräng eller hela React-trädet vid varje frame.

## 9. Visuella nodreaktioner

Låt befintliga nodmodeller reagera diskret på verkliga animerade händelser:

- Repeater: kort mottagningsindikering vid landning och sändningsindikering vid nästa verifierade avfärd.
- Observer: aktivitet på modellens display när en verifierad observation är knuten till observern.
- Room server: kort reaktion när underlaget visar att noden faktiskt deltar i trafik; inte varje gruppmeddelande i området.
- Vald nod: en sparsam markering som samspelar med nodbubblan.

Använd redan befintliga modellkomponenter eller en lätt, instansierad indikator. Ingen konstant blinkning, dynamisk ljus-/skuggbelastning per paket eller fabricerad aktivitet. Vid tyst nät ska världen få vara tyst.

## 10. Dygnscykel, årstider och inställningar

Inför automatiskt ljusläge som följer vald lokal tid för den visade platsen (dokumenterad tidszon; webbläsarens lokaltid kan vara explicit fallback). PR #17:s aktuella `src/shared/appearance.ts` innehåller endast `day` och `night`; gryning, skymning, årstider och väder från äldre MapLibre-versioner är inte kvarvarande funktioner. Implementera i första hand `auto`, `day` och `night`, med mjuk interpolering mellan befintliga Three.js-ljus-/dimvärden. Gryning och skymning kan vara övergångar i auto utan att nya presets behöver införas. Årstidsanpassning är ett separat senare delsteg om det kan göras inom Miniatures befintliga terräng/materialpipeline; återinför inte borttagna väder- eller vegetationsmoduler. Illustrativt väder får inte beskrivas som verklig väderobservation.

Inställningar öppnas bara vid aktiv interaktion. Gruppera ett litet antal begripliga val:

| Grupp        | Inställningar                                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------------------------------- |
| Presentation | Autopilot/fast vy, återuppta efter inaktivitet, nodbubblor, textskala för TV                                          |
| Radiotrafik  | Trafik/länkar, paketstorlek, modell/reservsymbol/av, namnvisning, opt-in för publika meddelanden och godkända kanaler |
| Värld        | Ljusläge inkl. auto; årstid först när en riktig Miniature-implementation finns                                        |
| Grafik       | Befintlig grafikprofil och tillgängliga terränginställningar                                                          |

Ingen permanent statistik i Presentation, inte heller som standardvalbar HUD. Eventuell översikt eller felsökningsinformation är tillfälligt åtkomlig i Explore eller i befintliga diagnostikverktyg. Behåll funktionaliteten för verklig nätverksanalys i Beacon.

## 11. Teknisk integration och prestanda

Utgå från befintlig `src/engine/miniature/MiniatureScene.tsx`, `network.ts`, `stationPresentation.ts`, `src/engine/map/packetTraffic.ts`, `trafficTimeline.ts`, `src/shared/types.ts`, `api.ts`, `liveTraffic.ts`, Beacon-backend och `src/routes/index.tsx`. Slutlig filplacering bestäms efter faktisk merge; `map/`-namnet kan fortfarande innehålla gemensamma trafikkomponenter trots att MapLibre är borttagen.

Föreslagen ansvarsfördelning:

- `CameraDirector`: rent motivval, klocka och state machine; väljer motiv, inte individuella kamerapositioner.
- `CameraController`: gemensam pose-, rörelse- och ägarskapsmodell för mjuk orbit, inflygning, manuell nodfokus och överlämning till OrbitControls. Ersätter den gamla automatiska orbit-loopen.
- `PresentationShell`: lägeshantering, interaktionsdetektering, tillfälliga kontroller, tillgänglighet och kompatibilitet med sparade preferenser.
- `NodeActivity`: begränsad rullande statistik från deduplicerade verkliga händelser.
- `PacketMetadata`: backendcache, säker metadataresolution och separat uppdateringsflöde.
- `WorldOverlays`: poolade nod- och paketbubblor med projektion, synlighet och överlappningsprioritering.
- `NodeReactions`: tidsbegränsade visuella reaktioner kopplade till befintlig animationstidslinje.

Namnen är förslag på ansvar, inte krav på exakt filstruktur. Använd befintlig React/CSS/Three.js, inte ett nytt tungt UI-ramverk. Behåll renderarens begränsade trafikbudgetar, lazy-loaded instansierade modeller och on-demand-rendering när möjligt. Mät faktisk belastning i stället för att anta att ett visst antal draw calls eller FPS räcker.

Vid låg prestanda prioriteras stabil livetrafik och läsbara paket framför extra terrängdetaljer, dekorativa reaktioner och mängden etiketter. Undvik att nätverks-, UI- eller metadatauppdateringar triggar terrängrekonstruktion. Rensa timers, listeners, eventcache, DOM-pool och GPU-resurser vid unmount/omladdning. Stöd långvarig drift, automatiska återanslutningar, flikens visibility lifecycle och WebGL-återhämtning utan att spela upp gamla paket på nytt.

## 12. Verifierad teknikstack och konkreta integrationskontrakt

Denna sektion är normerande för implementationen. Utgå från den faktiska merge-committen av PR #17; länkarna här avser den verifierade PR-headen `7411b44e4e87e652d7007c0895f189ccaa6bcc7f`. Inga nya ramverk eller uppgraderingar krävs för det föreslagna PR:et. Om merge-head skiljer sig från denna version, gör en kort ny inventering och justera filhänvisningar/versionsuppgifter innan ändringar.

### 12.1 Bibliotek och runtime

Versioner hämtade från [`package.json`](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/package.json) och de faktiskt upplösta versionerna i [`bun.lock`](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/bun.lock). Bun-versionen är låst i Dockerfile och CI, inte i ett separat runtime-manifest.

| Komponent             | Låst version     | Roll i nästa PR                                                                                                  |
| --------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| Bun                   | 1.4.4            | Befintlig paketinstallation, backend, `Bun.serve`, `bun:sqlite`, testkörning och produktionsruntime              |
| React / React DOM     | 19.3.1           | Presentation/Explore, tillgängliga inställningar, tillfälliga UI-element, portalhantering                        |
| TanStack React Start  | 1.170.1          | Vite-baserad fullstack-/SSR-byggkedja; behåll befintlig serverentry                                              |
| TanStack React Router | 1.171.0          | Filbaserad routing, `validateSearch`, typade och kompatibla URL-preferenser                                      |
| TanStack React Query  | 5.108.7          | Befintlig snapshot-/map-config-cache, återhämtning och query-invalidering                                        |
| Three.js              | 0.186.0          | Befintlig Miniature-renderare, WebGLRenderer, PerspectiveCamera, OrbitControls, GLTFLoader, instanser och kurvor |
| Zod                   | 4.6.7            | Backendmiljö, upstream-API, delade wire-scheman och URL-validering                                               |
| @mapbox/vector-tile   | 3.0.0            | Avkodning av MVT i befintlig terrängworker, inte en separat kartmotor                                            |
| pbf                   | 5.2.1            | Protobuf-läsning i terrängworker                                                                                 |
| pngjs                 | 7.0.0            | Befintligt bild-/fixture- och browser-teststöd                                                                   |
| TypeScript            | 5.9.3            | Strikt ES2022/ESNext, bundler-modulresolution och `react-jsx`; kör separat typecheck                             |
| Vite                  | 8.4.2            | Devserver, React Start/React-plugin, klient- och serverbygge, worker-/asset-bundling                             |
| Playwright            | 1.66.0           | Chromium-baserad visuell och funktionell regression                                                              |
| ESLint / Prettier     | 10.17.0 / 3.10.2 | Befintlig lint och formattering i CI                                                                             |

**Arkitekturval:** använd React och vanlig CSS för kontroller, Three.js direkt för scenen och rena TypeScript-moduler för tidslinjer/motivval. Lägg inte till React Three Fiber, Drei, en separat kamera-/tweenmotor, Tailwind, shadcn, en ny kartmotor eller en ny state manager. TanStack DB, Pacer, Form, Table och Virtual nämns som framtidsidéer i äldre roadmap, men ingår inte i det aktuella paketmanifestet; de är inte förutsättningar för detta PR. Undvik att skapa parallella nätverkscachar eller nya generella datasystem.

### 12.2 Bygg- och driftkontrakt

Kontrollerade källor: [`vite.config.ts`](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/vite.config.ts), [`tsconfig.json`](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/tsconfig.json), [`Dockerfile`](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/Dockerfile), [`compose.yaml`](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/compose.yaml) och [`server.ts`](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/server.ts).

- Dev: Vite på 5173 proxyar `/api` och WS `/live` till Bun på 3000. TanStack Start och React är Vite-plugins. SSR/klientgränsen är befintlig `ClientOnly` och lazy-loaded `MiniatureScene` i indexrouten. WebGL, DOM, `window`, `matchMedia`, `ResizeObserver`, `performance` och Fullscreen API ska inte anropas under SSR. Följ nuvarande effekt-/ref-livscykel.
- Produktion: `bun run build` skapar `dist/client` och TanStack-serverbygget; `server.ts` laddar `dist/server/server.js` eller `dist/server/index.js`. Bun serverar API, `/live`, statiska assets och TanStack-handler på samma port. Ingen separat Node-server, Vite-server i produktion, reverse proxy, databascontainer eller ny broker.
- Docker: flerfasbygge med `oven/bun:1.4.4`, `bun install --frozen-lockfile` i byggfas, `bun install --production --frozen-lockfile` i runtime. Containern kör som `bun`, `NODE_ENV=production`, `PORT=3000`, `DATA_DIR=/data`, hälsokontroll `/healthz`. Compose har en tjänst, `restart: unless-stopped`, `.env` och namngiven datavolym. Befintlig SQLite-data ska överleva uppgradering.
- Nya backendmoduler ska ligga i `backend/` eller `src/shared/`, som redan kopieras till runtime. Nya frontendmoduler ska gå genom Vite-bygget. Lokala fonts/ikoner/modeller ska ligga i befintlig assetpipeline eller `public/` med licens; kontrollera att de faktiskt kommer med i `dist/client`. `assets/models/retro/manifest.json` och `packet_manifest.json` är auktoritativa för befintliga modeller; URL:erna använder `/models/retro`. Använd inte runtime-filer från en källkatalog som inte kopieras i Dockerfile.
- Behåll `bun.lock` och `--frozen-lockfile`. Lägg inte till beroenden, ändra inte Bun-versionen och gör ingen orelaterad byggkedjemigrering. Om en ny dependency blir nödvändig krävs motivering, uppdaterad lockfil och full containerverifiering.
- Backendkonfiguration läggs i befintligt Zod-schema i `backend/config.ts` samt `.env.example` och dokumentation. Endast offentliga visningspreferenser kan serialiseras till klienten. `BEACON_API_KEY` och nycklar för privata kanaler får aldrig hamna i `mapConfigSchema`, URL, klientbundle, screenshots eller loggar.

### 12.3 Frontend, routing och preferenser

| Befintlig integrationspunkt                                                                                                           | Konkret ändring                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`src/routes/__root.tsx`](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/src/routes/__root.tsx) | Behåll en stabil `QueryClient` via `QueryClientProvider`, global CSS och SSR-shell.                                                                                                                                                          |
| `src/routes/index.tsx`                                                                                                                | Dela upp `Display` så att lägeshantering och tillfälliga kontroller inte äger eller nycklar om kartkomponenten. Behåll `useQuery`, `useQueryClient`, `/api/snapshot`, `/api/map/config`, `/live`, `applySnapshotDelta` och snapshotfallback. |
| `src/styles.css`                                                                                                                      | Ersätt äldre header/footer/focus-card/kiosk-CSS med en enkel Explore-shell och diskreta världsetiketter. Ingen ny CSS-ramverksstack. Presentation döljer/avmonterar permanenta UI-element och deras tabbstopp; avmontera inte scenen.        |
| `src/components/FocusCard.tsx`                                                                                                        | Återanvänd vid behov rena upplösnings-/formateringsfunktioner, men ersätt den stora permanenta inspektören med kort nodbubbla.                                                                                                               |
| `src/shared/appearance.ts`                                                                                                            | Utöka nuvarande `day`/`night` först med `auto`; håll en upplöst numerisk ljusblandning separat från vald preferens.                                                                                                                          |
| `src/shared/quality.ts`, `mapConfig.ts`                                                                                               | Respektera aktuell quality-enum och serverns DEM-/vectorbegränsning. Importera inte de borttagna MapLibre-profilerna.                                                                                                                        |

Föreslaget URL-kontrakt (nya fältnamn är förslag, inte befintlig API): `mode=present|explore`, `autopilot=true|false`, `resume=true|false`, `nodeBubbles=true|false`, `packetNames=true|false`, `theme=auto|day|night`, och eventuellt `uiScale` med begränsat intervall. Använd Zod i befintliga `validateSearch`, TanStack Routers funktionella `navigate({search: old => …, replace: true})` och dokumenterade defaults. `kiosk=true` ska mappas till Presentation; `orbit=true` ska, om parametern bevaras, mappas till den nya kontrollerns mjuka rotation runt aktuell vy; `orbit=false` ska inte starta en oväntad automatisk rotation. Dokumentera företräde för uttryckliga nya preferenser. Detta är inte samma sak som autopilotens kameratur och får aldrig aktivera en separat timer. Bevara `labels`, `traffic`, `linkMode`, `packetDisplay`, `packetSize`, `quality`, `terrain`, `selected` och kamerahashen där relevanta. `packetSize` fortsätter använda gamla värden 3/6/12, som nu betyder nominell peak på 40/64/96 CSS-px, inte meter. Hantera `engine=miniature` och äldre `engine=native` utan att återinföra motorn. Inga hemligheter eller meddelandetext i URL. Låt manuell kamera och explicit sparad vy styra bokmärket; automatiska turer ska inte skriva sökparametern `selected` eller fylla historiken.

React äger lågfreventa preferenser/lägesändringar; kamerans position, paketförlopp och DOM-overlaypositioner uppdateras imperativt i befintlig frame-loop. Använd refs/avgränsade cacheobjekt för högfrekvent data. Lägg inte kamera- eller frame-tillstånd i React Query. `MiniatureScene` har en init-effekt med beroenden `[lat, lon, radiusKm, config]` och en uppdateringsref: håll `config` referensstabil för rena UI-/metadataändringar, så att en lägesväxling inte skapar ny renderer, worker eller timeline.

### 12.4 Autopilot och Three.js-rendering

Kontrollerade integrationspunkter: `src/engine/miniature/MiniatureScene.tsx`, `chunks.ts`, `geometry.ts`, `chunk.worker.ts`, `network.ts`, `stationPresentation.ts`, samt `src/engine/map/packetTraffic.ts`, `trafficTimeline.ts`, `packetInstances.ts`, `stationAssets.ts`, `retroAttachments.ts` och `linkGrowth.ts`.

- `MiniatureScene` skapar idag en `THREE.WebGLRenderer` (antialias av, pixelratio högst 1), `THREE.PerspectiveCamera` (FOV 40°), `OrbitControls` från `three/addons/controls/OrbitControls.js`, hemisfärljus och riktat solljus. Den har on-demand `invalidate()`/`requestAnimationFrame(render)`, egen wheel-interpolering, `rangeFor`, `zoom`, `placeCamera`, `settled`, `changed`, `saveBookmark` och context-loss-hantering. Respektera aktuell pitchgräns på 55°, zoomgränser, resize och markhöjd. Återanvänd `geometry.local`, `frameAt` och `geographic` för att omvandla verifierade koordinater, inte en ny projektion.
- Ny `CameraDirector` implementeras som en ren TS-klass/state machine i `src/engine/miniature/` med injicerad monoton klocka och deterministiskt motivval för tester. Föreslagna states: `overview`, `prepare`, `flyover`, `showcase`, `rest`, `paused`, `packetFollow`. Håll auto-fokus separat från `selectedId`. Regissören skickar kameramål och rörelseavsikt till kontrollern; den muterar inte själv `camera` eller `controls`.
- Ny `CameraController` samplar en `CameraPose` (lokalt mål, range, bearing, pitch) med befintliga `render(now)`/`invalidate()`. Återanvänd `THREE.Vector3`, `MathUtils` och den befintliga `placeCamera`-geometrin där lämpligt; bryt ut ren poseberäkning från omedelbar positionering. Interpolera mål och pitch mjukt, använd kortaste vinkelvägen för flyover och gärna logaritmisk range-interpolering vid stora zoomskillnader. Ren orbit använder kontinuerlig vinkel baserad på elapsed time och fast range/target; integrera inte en fast vinkel per frame. Återanvänd scratch-vektorer, undvik allokeringar per frame. Föreslaget max delta efter browserstall 100 ms eller återbasering av rörelseklockan; ingen ikappflygning efter tab suspend.
- **En kameraägare åt gången:** explicit `manual`/`focusTransition`/`director`-ägarskap (namn är förslag). Ta bort `setInterval`-orbit och dess cleanup helt. `OrbitControls` behålls för mänsklig navigation, inte som en extra automatisk rotationsloop (`autoRotate` ska inte samtidigt driva kameran). `OrbitControls.update()` kan utlösa `change` även vid programmatisk kameraändring; skydda uppdateringar med `adjusting`/source-aware spärr och synkronisera aktuellt `controls.target` och kamerapose inför återgång till manuell input. Avbryt auto direkt på faktiska pointer-/wheel-/touch-/tangentbordsgester; blockera inte den första manuella gesten. Rensa wheel-goal och gamla transitioner när ägarskapet byts. Inga gamla callbacks får återta ägarskapet efter avbrott.
- Skilj kameraaktivitet från terränginventering och bokmärkessparning. Ren rotation med oförändrat mål/cover/LOD ska inte skapa upprepade `chunks.request()`, `setMoving`, `settled`, nätverksreconcile eller `history.replaceState`. Uppdatera terränginventering vid verkligt cover-/LOD-behov och avgränsade övergångspunkter. Bevara visibility-/trafikuppdatering vid rotation. Låt renderer loopa medan en kameraövergång pågår, återgå till on-demand när den står still och ingen trafik/annan animation kräver frames. Pausa vid `document.hidden`/context loss, återbasera monoton tid och återgå mjukt vid resume, utan att spela upp gamla paket. Spara kamera-URL endast vid relevant avslutad manuell navigation eller explicit bokmärke.
- **Terrängsäkerhet:** använd `chunks.height` för faktiskt tillgänglig terräng, inte approximativa `trafficHeight`-ankare som bevis för säker kamerahöjd. Prova kamerans bana med begränsad sampling, säkerhetsmarginal över marken och scenens relevanta modeller; när mål eller väg saknar verklig höjddata, använd säker överblick/avvakta/avbryt. Respektera befintliga min/max-range och 55° pitchgräns. Inga högfrekventa raycasts mot all geometri. Mjuk anpassning av targethöjd får inte samtidigt konkurrera med kameraregissörens Y-position.
- `MiniatureChunks.request(x,z,zoom)` ersätter `wanted`-inventariet; `commit()` får nu byta färdiga covers även under rörelse. Naiv förladdning genom att kalla `request` för nästa motiv kan därför kasta nuvarande önskad cover eller blockera bytet under hela flygningen. Förladda närmaste nivå i färdriktningen i en separat inventarielista inom samma worker/cache; prioritera aktuell cover. Kameran fortsätter över verifierad resident DEM, men stannar fortfarande vid okänd terräng. Testa lång resa mellan två icke överlappande covers, långsam DEM, misslyckad tile och manuellt avbrott. Aktuell geometri: högst 25 aktiva tiles, cachegräns 64, DEM-grid 32, drape 128, nivå 3–14, högst 512 byggnader per högdetaljtile; pumpen tillåter högst 2 pågående requests vid rörelse och 4 annars. Behåll begränsningarna och LOD-fade. Mät även tillfällig outgoing/staged-geometri, inte bara aktiva tiles.
- `MiniatureNetwork` äger `placements`, trafikankare, modellbatchar, etiketter och `positionLabels()`. `StationPresentation.update()`/`setPresentation()` styr den befintliga 100/50-procentiga lokala transformationen. `prepareFrame()` driver `PacketTraffic` och länktillväxt. All autopilot måste använda samma nätverksobjekt och pipeline; skapa inte en andra scen eller separata animationer för presentation.
- Världsbubblor implementeras lämpligen som en liten återanvändbar DOM-pool i `MiniatureNetwork` eller en dedikerad overlayklass med samma host och kamera. Projektera faktiska `placement.label`/`tip` med `Vector3.project(camera)` efter `camera.updateMatrixWorld()`, och använd de uppdaterade koordinaterna efter nodtransformation. CSS-transform i CSS-px, inte renderbuffer-px. `pointer-events: none` för passiva etiketter; eventuella Explore-kontroller är separata tillgängliga knappar. Positionering sker i befintliga `positionLabels()`/renderloop; textinnehåll uppdateras bara när metadata/aktivitet ändras. Kontrollera frustum, skärmklippning, terräng-ocklusion med en begränsad strategi för de prioriterade bubblorna; DOM-labels har ingen automatisk depth-test. Inga per-frame React-portaler för varje paket, inga nya WebGL-renderare och inga raycasts mot hela terrängen för alla objekt varje frame.
- `PacketTraffic.render()` samplar `TrafficTimeline`, använder `QuadraticBezierCurve3.getPointAt(t)`, skärmstorleksfunktioner i `src/shared/packetModels.ts` och en instansierad GLB-/point-renderare. Ge overlaylagret en begränsad vy av de redan samplade, faktiskt renderade paketen (id, logisk paketreferens, `t`, projicerbar position och aktuell modell-/pulsstorlek). Sampla inte timeline en andra gång för etiketter eller packet follow. Återanvänd scratch-vektorer och buffertar. Paketets visuella position efter kameraförskjutning ska vara etikettens ankare. Bibehåll den befintliga popcorn-kurvan, GLB-budgeten 8/16/24 per profil och reservsymbolerna. Reducera antalet etiketter före modell-/trafikbudgeten när belastningen ökar.
- `TrafficTimeline` har redan `PACKET_DURATION_MS=2200`, 120 ms minsta avstånd i tid per länk, väntan på föregående hopp och monotontid. För nodreaktioner bör den exponera engångshändelser vid faktisk animerad start/ankomst, även när modellfallback används; hantera även hopp som slutförs före nästa sample. Ändra inte RF-tidsstämpel eller spela om händelser för att uppdatera en lysdiod. Fördelning av minnes-/GPU-resurser ska följa `StationAsset`, instansbatchar, `RetroCableBatch`, `PacketInstances` och deras befintliga dispose-ägarskap.
- Dygnscykeln använder befintliga `HemisphereLight.intensity`, `DirectionalLight.intensity`, `scene.background` och himlens gradient, med en liten mjuk blend vid ändrat tidsläge. Ändra inte `mapConfig` eller återskapa renderer för ljusövergång. Använd en dokumenterad IANA-tidszon, till exempel `Europe/Stockholm` för den konfigurerade Jönköpingsinstallationen; gör inte tidszonen globalt hårdkodad. Fast dag-/nattläge behålls. Den äldre README:n beskriver flera borttagna vädereffekter; de är inte befintlig teknik i denna head.

### 12.5 Beacon, SQLite och typad metadata utan replay

Den faktiska pipeline som ska utökas är `backend/beacon/stream.ts` → `sync.ts` → `backend/database.ts` → `server.ts` → `/live` → `src/routes/index.tsx` → `src/shared/liveTraffic.ts` → `TrafficTimeline`/`PacketTraffic`. Upstreamkontrakt valideras i `backend/beacon/types.ts`; klientkontrakt valideras i `src/shared/api.ts` och deklareras i `src/shared/types.ts`. `backend/beacon/client.ts` är befintlig HTTP-adapter, inklusive `FetchFn` för fixturetest, sammanslagna identiska GET, bodycap, timeout, bearer-header och 429/Retry-After-cooldown. Återanvänd denna, inte browserfetch direkt till Beacon.

| Befintligt kodkontrakt                          | Nytt arbete                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `wsPacketSchema`                                | Har `originPubkey` (valfri full 64-hexnyckel), payload/route-typ, scope; inget uttryckligt kanal-/meddelandefält.                                                                                                                                                                                                                                                                          |
| `wsObservationSchema`                           | Har `resolvedSource` och `resolvedPath`, inte `resolvedDestination` i nuvarande schema. Verifiera upstream WS innan detta fält läggs till. Zod strippar okända fält, så rådata får inte antas överleva nuvarande parser.                                                                                                                                                                   |
| `detailObservationSchema`                       | Har redan valfri `resolvedDestination` och `resolvedSource`. Återanvänd dess strukturer; kräv entydig högkonfidensresolution.                                                                                                                                                                                                                                                              |
| `beaconPacketDetailSchema`                      | Har packetHash, originPubkey, first/lastHeardAt och observations; `parsedPayload`, `channelHash`, `decrypted` saknas i det aktuella lokala schemat trots verifierat REST-stöd. Utöka försiktigt med minsta nödvändiga typade fält, inte obegränsat passthrough.                                                                                                                            |
| `createBeaconClient().getPacketDetail(hash)`    | Återanvänd för berikning och samordna med `sync.ts` befintliga `ingestDetails()`/poll. Lägg endast till validerade `message`/`channel`-GET-metoder som behövs. Public API eller prenumerationskontrakt ska verifieras mot Beacon-versionen innan de används.                                                                                                                               |
| `adaptWsObservation` / `adaptDetailObservation` | Behåll `senderId` och befintlig fullnyckel-/confidence-policy. Addera metadata separat; hoppen får inte ändras för att en etikett kommer in.                                                                                                                                                                                                                                               |
| `observationLegs` / `liveTrafficEvents`         | Nuvarande id korreleras som packetHash + 30-sekundersbucket + riktat nodpar (eller fallback för hash-löst). Exponera en uttrycklig logisk paketreferens och full 16-hexhash i wiretypen där verifierad. Sätt referens vid skapande, inte genom skör parsning av visnings-id. Hantera bucketgränser, återkommande hash, hash-löst och delvis löst path enligt befintlig korrelationspolicy. |
| `server.ts` / `traffic-events`                  | Publicerar i batchar om högst 32, dedup ca 60 s, separat från snapshotgeneration. Låt detta förbli den omedelbara vägen för hoppen. Lägg exempelvis till ett separat `packet-metadata`-meddelande med egen tydlig Zod-discriminator, logisk paketreferens, revisions-/tidsinformation och endast tillåtna presentationsfält. Föreslaget namn, inte befintligt.                             |
| `mergeTrafficMessages` / `trafficView`          | Behåll `receivedAt`, `heardAt`, `previousId` och event-id stabila. Lägg metadata i separat begränsad cache, slå upp vid rendering av samma paketreferens. Sen metadata får inte räknas som ett nytt hopp eller ändra `trafficGeneratedAt`.                                                                                                                                                 |

Wirekontraktet har `SNAPSHOT_VERSION=2`, `TRAFFIC_EVENT_WINDOW_MS=15000` och `MAX_TRAFFIC_EVENTS=128`. Gör valfria tillägg bakåtkompatibla, och utöka `parseSnapshot`, `trafficMessageSchema`, `snapshotDeltaSchema`/`applySnapshotDelta` bara där relevant. Om kontraktet i stället blir inkompatibelt måste versionshantering och fixtures uppdateras tillsammans. Webbläsarens snapshotfallback och överlappande livebatchar ska fortsatt fungera. Servern använder `Bun.serve` och topic `changes`, `backpressureLimit:65536` och stänger vid backpressure; metadata måste därför vara kort, batchbegränsad och få falla bort utan att blockera radiohopp. Skilj transportens tidsstämplar från animationsklockan.

Lägg `PacketMetadata`-resolver och begränsad uppslagskö i `backend/beacon/` eller motsvarande befintlig backendstruktur. Ett möjligt startvärde för **ytterligare** metadataarbete är högst två samtidiga REST-anrop, högst 30 anrop/minut och en kort cache för högst 512 logiska paket (förslag som ska mätas och samordnas med den befintliga pollingbudgeten). Prioritera direkt tillgängliga metadata och cache, avbryt utgångna uppslag, använd negativ cache/backoff och ge inte metadata en egen aggressiv retry-loop. Inga extra upstream-anrop per browser, per kamera, per radiohopp eller per frame. Koppla `packetHash` till `sentAt`/hörd tidsperiod och scope/IATA där API:t erbjuder det. Kanalhash är bara en byte i de verifierade svaren; `keyKnown`/`isHashtag` eller ensam hashmatch är inte tillräckligt för att garantera ett godkänt offentligt kanalnamn. Matchning mot full pakethash och entydig, tillåten kanal krävs, annars visa bara pakettypen.

Databasen använder `bun:sqlite` med tabeller för nodes, observers, packets, observations, neighbors, observer_nodes och sync_state. Observationer är unika per `(packetHash, observerId, time)`. Bevara persistens före livepublicering, migrationskompatibilitet, retention och identifieringsregler. Nodaktivitetens 60-s-fönster måste kunna hållas separat från timeline:s 15-s-deliveries, exempelvis i en bounded dedup-ring per observerat hopp; den är inte den visuella RX/TX-klockan. Äldre data som saknas ska inte förvandlas till noll eller användas för syntetisk liveanimation. Första snapshot kan innehålla färska catch-up-paket: skilj dem från äkta WS-live i tester och låt inte UI- eller metadataändringar återspela dem.

**Sekretessgräns i nuvarande drift:** `server.ts` publicerar till ett gemensamt topic och README avråder från att exponera den oautentiserade tjänsten direkt på internet. Föreslå därför en serverstyrd offentlig kanal-allowlist och meddelandetext av som standard; lägg inte text i allmän snapshotcache, generell broadcast, SQL-historik eller diagnostik om den inte uttryckligen får visas för alla klienter i installationen. Om olika klienter ska ha verkligt olika åtkomst till text krävs en separerad behörighets-/leveransmodell, inte ett frontend-toggle. UI-preferensen får alltid begränsa visning ytterligare. Förhandsvisningar renderas som text via React/textContent, aldrig `innerHTML`, med tecken-/radgräns och hantering av kontrolltecken. Undvik att lagra privata chattmeddelanden eller nycklar över huvud taget. Visning av ett avsändarnamn från grupptext är inte samma sak som kryptografiskt verifierad identitet. Säkerställ att screenshots använder syntetiskt, uttryckligen tillåtet innehåll.

### 12.6 Datakällor, attribution och dokumentation

`backend/config.ts` validerar bland annat `BEACON_URL`, `BEACON_IATAS`, `BEACON_API_KEY`, `SITE_LAT/LON`, `SITE_RADIUS_KM`, `TERRAIN_ENABLED`, `VECTOR_ENABLED`, `MAP_DEM_URL`, `MAP_VECTOR_URL`, attribution och `MAP_TERRAIN_EXAGGERATION`. Miniature hämtar Mapterhorn/OpenFreeMap via browserworker med `VectorTile` och `PbfReader`, använder en begränsad cache och transfererar typed arrays från workern. Ändra inte till server-side bulkdownload. Beacons radiodata och nycklar skickas inte till tileproviders.

Läs och uppdatera [`docs/DATA_SOURCES.md`](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/docs/DATA_SOURCES.md) före ny kameraförladdning eller förändrad attribution; den innehåller verifierade providerlänkar och äldre arkitekturbeskrivningar. Kontrollera aktuella villkor för Mapterhorn och OpenFreeMap/OpenMapTiles/OSM. Befintlig `Credits` i `MiniatureScene` renderas via `creditsHost`; flytta den vid behov utan att göra den beroende av ett dolt permanent footer-element. Behåll licenskrävd attribution även i Presentation. Nya automatiska kameraturer får inte bli otillåten bulkprewarming. Lägg inte till nya geodatakällor eller meteorologiska tjänster i detta PR.

README och `docs/ROADMAP.md` beskriver fortfarande äldre MapLibre, Landmarks, väder och framtida dashboard/TanStack-verktyg i denna head. Korrigera dokumentationen mot faktisk byggkedja och den beslutade produktvisionen; använd aktuell källkod/lockfil som teknisk sanning. Befintlig README:s utvecklingskommandon och containerdrift är fortfarande relevanta. Uppdatera `.env.example` när nya miljöval införs, och dokumentera kompatibla URL-exempel, standardval, tillgänglig attribution, datavisningspolicy och hur man återgår till Explore på touch/TV.

### 12.7 Befintlig test- och releasekedja

Enhetstester ska följa befintligt `bun:test` i `tests/`. Använd rena fixtures och injicerade klockor/fetchfunktioner för regissör, korrelation, metadata och sekretess. Utöka `tests/traffic-visibility.test.ts`, `tests/packet-models.test.ts` och befintliga timeline-, presentation-, backend- och API-tester i stället för att ta bort dem. Verifiera filnamn efter merge. Använd befintlig Playwright Chromium-runner i `scripts/ui-regression.mjs`, `scripts/terrain-fixture.ts`, `scripts/live-beacon-check.ts` och `scripts/live-screenshots.mjs`.

Kör samma kvalitetsgrindar som [CI-workflowen](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/.github/workflows/ci.yml) i samma ordning:

```sh
bun --version # 1.4.4 enligt baslinjen
bun install --frozen-lockfile
bun test
bun run format:check
bun run lint
bun run build
bun run typecheck
docker build -t meshdisplay:test .
```

Vid formateringsfel: kör `bun run format`, granska diffen och kör om kontrollerna. Smoke-testa den faktiska bilden med `docker run --rm -p 3000:3000 meshdisplay:test` och kontrollera `/healthz`, `/api/snapshot`, `/` och att produktionens worker, GLB-assets, eventuella fonts och nya UI-funktioner laddas. För ordinarie installation: `cp .env.example .env`, konfigurera och `docker compose up --build -d`. Använd inte användarens produktionsvolym i test; separat temporär `DATA_DIR`/testcontainer.

Lokal utveckling i separata terminaler:

```sh
bun run backend # bun server.ts --api-only, 3000
bun run dev     # vite dev, 5173
```

Deterministisk browserregression använder byggd produktion, tillfällig databas och lokal terrängfixture på 3001. [UI regression-workflowen](https://github.com/Bjorkan/MeshDisplay/blob/7411b44e4e87e652d7007c0895f189ccaa6bcc7f/.github/workflows/ui-regression.yml) installerar `bunx playwright install --with-deps chromium`, sätter `BEACON_URL=''`, `MAP_DEM_URL=http://127.0.0.1:3001/dem.json`, `MAP_VECTOR_URL=http://127.0.0.1:3001/vector.json` och fixtureattribution; startar `bun scripts/terrain-fixture.ts` samt `bun server.ts`, kör `bun run ui:regression`. Utöka runnerns befintliga snapshotfixture med riktiga wire-shapes för exempelpaket och en deterministisk test-WebSocket på `/live` (Playwrights WebSocket-routing kan användas om kompatibilitet bekräftas). Kontrollera att ny metadata ändrar etiketten utan nytt paket, att Presentation döljer även tabbstopp, att autopilot avbryts på verklig touch/wheel, och att befintliga länkar/packetModels fortsätter under kamerarörelse. Befintliga DOM-diagnostikfält från `MiniatureScene.diagnostics()` och `MiniatureNetwork.stats()` kan utökas med begränsade, innehållsfria director-/overlaymått. Testa via användarbeteenden och DOM/diagnostik, inte genom att skapa en särskild produktionsscreenshot-mode.

Separat livejobb kör den riktiga Meshat-Beacon-instansen över HTTPS/WS med temporär SQLite och `bun scripts/live-beacon-check.ts`, utan att sända radiodata. Behåll det som självständig releasegrind, utöka med verifiering av nya metadatafält när sådana verkligen finns, och håll syntetiska/privata meddelanden borta från real-Beacon-loggar och screenshots. Befintlig `bun run ui:screenshots` kör `node scripts/live-screenshots.mjs`; använd de produktionsworkflowar som redan finns för verkliga captures. Kontrollera att ändrade `day`/`night`/`auto`-presets motsvarar riktiga UI-val, inte borttagna MapLibre-effekter. Publicera misslyckade captures som misslyckade; ett screenshot-workflow som passerar är inte bevis på att animationer eller långtidsprestanda är korrekta.

**Mätning:** använd samma deterministiska trafik/terräng före och efter, samla rendergap/frame time, antal GLB-/pulsemodeller, overlays, draw calls, cache och requestbudget; lägg till ett faktiskt långt test på avsedd skärm-/GPU-hårdvara. Nuvarande Chromium/SwiftShader-regression är avsedd för funktionalitet, inte som absolut FPS-mål. CI:s befintliga timeout på 10 min (verify) och 12 min (UI regression) ska inte ersättas med ett 8-timmars soak-test; kör långtidstest separat och dokumentera resultatet. Godkänn inte PR på enbart `bun test`: lint, format, build, typecheck, container, liveintegration och browserregression måste också passera.

## 13. Arbetsordning inom det nya PR:et

PR:et kan byggas i självständiga commits med testning mellan delstegen. Om omfattningen blir för stor bör packet follow, avancerade nodreaktioner och dygnscykel delas ut i tydligt länkade uppföljnings-PR:er i stället för att blockera kärnupplevelsen.

- [ ] Verifiera merge-baslinjen, dokumentera produkt-/designregler och bevara befintliga regressionstester.
- [ ] Bygg Presentation/Explore och ta bort allt permanent presentations-UI. Säkerställ attribution, manuell återgång och URL-kompatibilitet.
- [ ] Ersätt den gamla orbit-timern och direkt hoppbaserad nodfokus med en gemensam testad `CameraController`. Verifiera manuell kamera, mjuk orbit, ägarskapsbyte, frame-rate-oberoende rörelse, terrängbudget och URL-beteende **före** automatiska turer.
- [ ] Implementera stabil kameraregissör ovanpå den nya kontrollern: regional vy, repeater/room/observer/neighborhood, lugna stopp och förflyttningar.
- [ ] Implementera förankrade nodbubblor och verkliga aktivitetsräknare.
- [ ] Verifiera Beacon WS-kontraktet och bygg begränsad metadataresolution för Advert, riktad trafik och godkända publika kanaler.
- [ ] Implementera paketetiketter och tillfälliga meddelandebubblor, inklusive integritetspolicy.
- [ ] Lägg till verkliga nodreaktioner, packet follow när lämpligt och automatisk dygnscykel. Årstider endast som uttryckligt verifierat delsteg eller uppföljning.
- [ ] Anpassa inställningar, TV-textskala, touch och reducerad rörelse.
- [ ] Kör visuell granskning, regression, verklig Beacon-integration och prestanda-/långtidstest.

## 14. Acceptanskriterier

### Produkt och visuellt uttryck

- [ ] Presentation har ingen permanent produkt-HUD: inget namn, statistikfält, statusfält, meny, sidfot eller fast kontroll. Endast eventuellt licenskrävd attribution enligt verifierade villkor.
- [ ] En TV kan starta direkt i Presentation; användaren kan alltid återgå till Explore via mus/touch/tangentbord.
- [ ] Autopiloten visar olika verkliga nodtyper och områden när de finns, utan att upprepa samma motiv i onödan eller jaga varje paket.
- [ ] Gamla 1-sekunds-orbitloopen är borttagen. Ren orbit är kontinuerlig, bibehåller mål/range/pitch och ger jämförbar vinkel över samma synliga tid vid 15, 30 och 60 FPS. Testa vinkelövergång 359°→0°, start/stopp, långa frame-gap, dold flik och context restore; ingen oväntad kamerasnap eller ikappflygning. Tidsvärden är testförslag, inte garantier om faktisk FPS.
- [ ] Automatisk och manuell kamera har exklusivt ägarskap. Pointer/wheel/touch avbryter pågående flyover eller nodfokus utan att första gesten förloras; programmatisk `change` får inte själv avbryta autopilot. Testa återupptagning från användarens nya position.
- [ ] En ren orbit med oförändrad cover/LOD orsakar inte periodiska tile-requests, onödiga fulla nätverkscommits eller URL-skrivningar. Lång flyover med skilda covers, långsam/felande DEM och ändrad viewport testas separat; inga osäkra närbilder eller kamera genom terrängen.
- [ ] Manuell input stoppar autopiloten, och valfri återupptagning sker först efter inaktivitet. Ingen oavsiktlig kamera- eller URL-ändring under manuell paus.
- [ ] Nodbubblor följer nodens visuella position, försvinner när de inte behövs och visar inga ogrundade aktivitetstal.
- [ ] Paketetiketter följer samma logiska paket genom kända radiohopp; ursprungsavsändare och slutmottagare blandas inte ihop med repeatrar.
- [ ] Tvetydiga identiteter och kanalhashar resulterar inte i gissade namn eller meddelandetext. Meddelandetext kräver uttryckligt opt-in och godkänd offentlig kanal; privat innehåll exponeras aldrig till klienten.
- [ ] Popcorn-effekt, växande länkar, nodtransformationer och inkommande trafik från utanför vyn är oförändrat fungerande under kameraturer.
- [ ] Ingen generisk AI-dashboard-estetik, permanent chattlogg eller duplicerad Beacon-analys.

### Testning

- [ ] Enhetstester: kamerans pose/interpolering, monotontid, kortaste vinkelväg, jämförbar rotation vid olika frame-intervall, avbrott/ägarskap, motivval, variation/fairness, state machine, manuell paus/resume, terrängfallback, deduplicerade nodräknare, metadataidentitet, kanalhashkollision, opt-in, sen metadata utan replay, etikettfallback.
- [ ] Browserregression: Presentation utan permanent UI, Explore och inställningar med touch/tangentbord, automatiska turer, fly-by och nodmarkering, offscreen-länkar, flera samtidiga paket, metadata som anländer efter start, reconnect och reducerad rörelse.
- [ ] Visuella captures i 1920×1080 och 3840×2160 samt mindre touch-/mobilvy: region, repeater, room server, dag/natt, tyst nät och hög aktivitet. Använd verkliga modeller och renderad produkt, inte fristående genererade mockups. Testfixtures ska tydligt särskiljas från verklig radioaktivitet.
- [ ] Verifiera via verklig Beacon-integration att radiohändelser och tillgängliga metadata matchar det faktiska flödet. Testa även saknade, tvetydiga och sena metadata. Inga riktiga privata chattmeddelanden i publika screenshots/loggar.
- [ ] Jämför samma kamera- och trafikfixture före/efter: frame time, draw calls, minne, terrängcache, metadataanrop och förlorade livehändelser. Kalibrera mål på avsedd TV-/smartboardhårdvara; SwiftShader är funktionell CI, inte ett rättvisande GPU-benchmark.
- [ ] Kör ett dokumenterat långtidstest (föreslaget minst 8 timmar) med autopilot, reconnect och varierande trafik. Ingen okontrollerad minnestillväxt, fastlåst kamera eller oändlig återuppspelning. Testa WebGL context loss om plattformen stödjer det.
- [ ] Samtliga relevanta tester, formattering, lint, typecheck, build och CI godkända på slutlig PR-commit. Kontrollera produktionscontainern med samma Bun-version och frozen lockfile. Dokumentera kvarvarande begränsningar i PR-beskrivningen.
- [ ] Inget nytt UI-, kamera-, state- eller kartbibliotek utan särskilt motiverat beslut; SSR/ClientOnly, Vite-worker, TanStack Router/Query och single-container-drift bevarade.
- [ ] README, roadmap, datakälleregister, produkt- och designregler samt `.env.example` överensstämmer med den slutliga Miniature-koden; inga utdaterade MapLibre-/väderinstruktioner för den nya funktionaliteten.

## 15. Utanför scope

Ingen ny fullskalig nodkatalog/analysdashboard, paketinspektör, telemetriplattform, chattklient, privata meddelandeavkodare, larmhantering eller nätverksadministration. Ingen återintroduktion av den borttagna MapLibre-motorn. Ingen syntetisk radiotrafik eller ändring av verkliga geografiska radiohopp i underhållningssyfte. Utökat geografiskt backend-scope utanför konfigurerad nätverksradie är inte samma sak som att visa trafik utanför kameravyn; det kräver ett separat produktbeslut.

## Definition of done

På en TV står MeshDisplay igång utan något permanent produktgränssnitt. Kameran visar meshet, flyger lugnt till olika repeaters, room servers och observers, och visar tillfälliga pratbubblor vid lämpliga motiv. Verkliga paket studsar längs identifierade radiohopp. Ett Advert kan visa sin avsändare, ett riktat paket sin entydiga mottagare och ett godkänt publikt kanalmeddelande sin korta text. När någon interagerar visas ett enkelt retrogränssnitt; när presentationen återupptas försvinner det igen.

**Världen är produkten. Beacon är analysverktyget. Gränssnittet finns bara när det behövs.**

## Extension: Beacon-first historical director subjects

Use Beacon's scoped `/stats/top-nodes` and `/stats/top-observers` to nominate station subjects while preserving visit fairness. Historical packet highlights use bounded `/packets` samples across the 24-hour window and `/packets/{hash}` evidence; reception count is a candidate heuristic, not the number of unique receivers. Sum only contiguous resolved geographical legs, count distinct mapped observer keys, and explicitly label candidate coverage. Do not query unscoped global history. Use the existing authenticated client, one request per idle scheduler step, bounded cache and backoff. SQLite is the fallback for unavailable highlight categories, not an independent analysis service. Historical shots remain isolated from live animation and never include message text. Additional Beacon statistics such as top advertisers and signal distributions may later nominate other shot types without duplicating Beacon analytics.

### Lower camera angles

Manual tilt and geographic bookmarks allow a polar angle up to 82° (8° above horizontal). The director targets 72° for station showcases, 64° for neighborhoods, 1° for north-up historical replays and 55° for overviews, while transit remains at 30°. Terrain safety may raise the camera angle; automatic approach requires known DEM and retains swept clearance checks, with a 12 m approach margin instead of the 220 m transit margin. Manual views are rechecked when terrain arrives. This is terrain clearance, not full collision detection against individual buildings.

### Fixed presentation defaults (supersedes older preference proposals)

Presentation wakes only on pointerdown (touch or mouse press); passive mouse movement, wheel and keyboard cannot interrupt it. Once awake, activity extends the existing optional idle-resume timer. Real 3D terrain is mandatory, fixed 2× relief. Only live traffic is drawn on the map; quality data may remain in station details. World text is determined by the CSS viewport short edge (100% below 1000px, 150% at 1000px, 200% at 1800px). Station bubbles, historical highlights and live packet follow are built-in; packet size is fixed to 64 CSS-pixel nominal peak. Ignore obsolete URL preferences for these features. Follow requires actual visible live packets; historical replay remains available during Autopilot independently of live-animation settings. Reduced-motion safety and terrain retry remain.

### Permanent presentation lifecycle (supersedes prior mode/exit proposals)

Start in Presentation by default. A press enters temporary Explore; after 120 seconds without deliberate interaction, close settings, clear selection and resume the director, even if a panel is open. Hover does not reset the timer. Remove traffic, orbit, autopilot, station details, exit presentation, fullscreen and auto-resume controls. Ignore legacy kiosk/traffic/orbit/tour/autoResume URL preferences. Keep explicit Resume presentation, station selection and world-anchored bubbles. A selected station deep link opens temporary Explore under the same timer. The director alone controls automatic camera rotation.

Packet models are always enabled (automatic model/pulse LOD); remove the Packet animation selector and ignore all legacy `packetDisplay` overrides. Maintain the existing performance budgets and reduced-motion behavior.

### IATA selection and horizon

All configured Beacon IATAs share one upstream ingest. Store membership supplied by Beacon, scope HTTP and live subscriptions independently per display, and preserve the bounded renderer. A full-screen region picker lists the directory's friendly names, supports multiple selection and All, and is hidden when `iata` is explicitly supplied. URL `iata=all` means all regions, not a literal upstream code. Public chat defaults on with canonical channel verification and no private message exposure. Explore toolbar uses retro SVG pixel icons. Keep the procedural day/night sky gradient but remove terrain fog; the bounded outer tile edge may be visible at grazing angles.

### North-up transit

Automatic camera flights rotate along the shortest bearing arc toward north during lift while the geographic target remains fixed. Transit begins only after north-up alignment, retains that bearing throughout horizontal travel, and restores the destination shot bearing only when descending into a closer view. Overview arrivals remain north-up. Manual pan, rotation and wheel gestures retain user control.

### Repeater context, horizon and regional isolation

Repeater visits use a 900 m camera range and reserve part of the existing showcase for up to two evidence-backed radio neighbors. The camera turns toward each neighbor while keeping the repeater as the geographic target; a temporary direction caption identifies the real station by name. No geographical-only guesses, no extra tour visits. Close detail covers retain their existing 25 tiles; a half-resolution clipped outer cover doubles terrain extent within the existing 64-entry cache, with no duplicate distant building geometry rendered. Close far clipping is extended to 40 km. Specific IATA scopes require exact observation IATA for traffic and historical signal aggregation, including cache keys. Unscoped neighbor records and global activity rankings are excluded from specific scopes; associations cannot grant membership to a primary radio. Explore uses centred title and toolbar, clear outline icons, and direct map selection instead of a station dropdown.

### Tight replays and city flyovers

Replay fits the north-up rectangular extent of the route and mapped receivers to the viewport, with modest padding and a 600 m minimum range. The camera remains almost directly overhead throughout playback.

The director searches the selected snapshot for compact groups of real stations. Recent connected radio links (the existing five-minute link window) take priority over quiet geographical clusters. Approach from the south and glide north at the established viewing altitude for 8–16 seconds, then hold the city view without orbiting. An active city holds for up to three minutes; 30 seconds without newly observed traffic between the selected sites ends the hold early. Repeated snapshots, old link measurements, persistent quality links without traffic and unrelated radio activity do not reset the silence timer. Quiet clusters retain the normal 25-second showcase. All motion remains terrain-gated and interruptible.

### Directed link expiration

Live miniature links retain full visibility for the existing five-minute lifetime. On expiry the visible segment retracts from the latest sender toward the receiver using the same 2200 ms duration as packet-driven creation. A new observation resets expiry. Persistent quality links do not retract; reduced motion removes expired links immediately. Retraction uses the existing beam shader and respects the existing visible-link budget and scoped node inventory.

### Frozen view and region selection

Explore includes a pause-shaped Freeze view control. It cancels all camera movement at the current pose, hides the same chrome as presentation, and keeps live packet traffic and lighting updates running. Frozen mode has no inactivity timeout. A tap or click anywhere (or Escape) returns to Explore without selecting a station; the normal two-minute inactivity deadline starts again. Terrain height corrections are suspended while frozen to preserve the exact view. The All regions control toggles all selections off when already active; an empty selection cannot be applied.

### Unobstructed station focus

Automatic station shots and explicit station selection check the line of sight to the lower visible part of the rendered model, not just camera clearance or the floating label. Sample real DEM along the sightline and conservatively test rendered building roof envelopes. Prefer the requested view, then try alternative bearings and progressively steeper angles at the same range; neighbor shots retain their directional bearing. Recheck after terrain/model updates and glide to a clear viewpoint when necessary. Do not orbit into a blocked view. Unknown elevation is not proof of visibility. Manual map movement and frozen mode are exempt. Building envelopes are conservative approximations, not full scene-wide mesh collision detection.

Click or tap a station sculpture, marker, or its attached MQTT observer terminal to focus the owning station. Repeated taps refocus rather than toggle selection. A blank map tap clears selection; drag/pinch gestures and taps on the information card do not.

### Continuous broad terrain backdrop

Close views maintain two complete nested lower-resolution terrain covers (intermediate and broad), with a nominal minimum 50 km surrounding terrain radius and 60 km minimum camera far plane. Backdrop tiles omit visible buildings, retain prior complete coverage until new tiles are resident, and use clipping against finer covers. The broad ring receives a worker slot during motion; the resident cache cap is 112 entries for transitions, not a target for steady-state allocations. Terrain providers and finite world boundaries still limit coverage; no synthetic fog is introduced.

### Live traffic priority

Presentation observes the scoped, resolved live traffic independently of camera flights. Six distinct packets or twelve distinct visible hop events in the last 15 seconds activate overview priority. Duplicated snapshots, historical replays and persistent link quality do not inflate activity. Busy mode ends after 30 seconds continuously at no more than two packets and five hops in the rolling window. A city cluster carrying at least half the live legs is preferred; geographically diffuse traffic uses the regional view. Active city holds keep their three-minute cap and 30-second local silence timeout. Individual station visits, neighbor turns, historical replays and packet-follow shots are deferred; interrupted station visits are retried and interrupted replay cooldowns released. Manual Explore and frozen views are unaffected.

### Station information and neighbor spotlight

A left-side station panel replaces the floating selected-name balloon. It shows scoped observed hops, mapped peers, MQTT observers, last-heard age, and optional allowlisted Beacon radio and MeshMapper metadata. Directory enrichment is bounded to four repeater details per two minutes; the existing node inventory also carries optional details. No upstream administrator lists or out-of-scope MeshMapper records are exposed. Neighbor quality reports measured SNR/RSSI, evidence age, direction and samples when available, never inferred strength. Presentation uses sparse collision-checked names in overview; Explore respects the label toggle.

During a neighbor hold, the two real station assemblies remain visible while unrelated station instances and link beams fade out over 450 ms. The viewed neighbor performs one restrained hop and turn before settling at its authored transform. Packet animation clocks continue; unrelated packet glyphs are suppressed during isolation. Reduced-motion mode skips the hop. The effect reverses on exit, interruption or manual interaction. Names have collision budgets (8 overview, 3 station, 1 neighbor, 20 Explore) and avoid the information panel, packet labels and blocked terrain.

### Isolated historical playback and recent station visits

Historical playback isolates its resolved route endpoints and, for receiver highlights, mapped receivers (including their associated station assemblies). All live beams, live packet glyphs, reactions and unrelated names are hidden during playback; the live timeline continues without inserting replay events. The replay uses the same payload-specific GLB catalogue as live packets, with the unknown model for unknown payloads and a temporary lightweight fallback while an asset loads or if it fails. Normal network visibility is restored after playback or interruption. Pixelify Sans is used for node names in both the map and station panel. Automatic station and neighbor visits require a real last-heard timestamp less than 24 hours old, including deferred visits and observer anchors. Quiet cluster selection uses recent nodes; stale nodes remain available in Explore, regional overviews and actual historical evidence.

### Deliberate pacing and regional packet glyphs

Director introduction 24 s, overview 70 s, station showcase 50 s (25 s before neighbor turns), each neighbor hold 20 s, rest 16 s, flyover 16–32 s, active city maximum 5 min with the existing 30 s local silence exit. Automatic flight duration is multiplied by 1.65; manual flight and live packet animation timing remain unchanged. Historical replay holds for 5 s before playback, takes 6 s per recorded hop and holds for 7 s afterwards. Auto packet models retain camera-relative pixel size even at regional scale, subject to the existing model-count budget and asset availability.

Public chat previews are displayed only in a compact overview sidebar, in first scoped reception order, for 60 seconds. The sidebar is hidden when empty, frozen, or focused on a station, neighbor, flight or replay. It uses only verified canonical Public channel messages matched to actual observed packet occurrences. Flying glyphs carry no message bodies. Node labels use unobtrusive outlined pixel typography rather than opaque boxes.

Selected IATA GeoJSON borders are fetched from Beacon on demand, refreshed daily, and draped over loaded terrain. Polygon and MultiPolygon geometry (including holes) constrain the scoped station inventory and radio legs; a leg crossing outside is suppressed, not rewritten. Terrain remains visible outside the boundary. Regions without GeoJSON retain membership filtering; mixed selections retain the fallback for nodes belonging to missing-boundary regions. All-regions mode keeps its previous behavior.

Receiver highlights preserve all distinct resolved contiguous observation segments and all mapped receivers in the scoped inventory. They frame every branch and show the union of observed radio legs. Each observed segment plays at the same six-second-per-hop pace in parallel; common hops in the same stage are deduplicated. Unresolved receptions are marked at the receiver without fabricating a link. The longest-route highlight remains a single observed route. Model-budget overflow uses small fallback glyphs. Counts and coverage are subject to the retained history or Beacon candidate sample.
