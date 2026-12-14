# MeshDisplay – arbetskö för visuell utveckling

Kön följer avsnitt 14 i MeshDisplay-DOT-WORKPLAN.md, version 1.0 (2026-12-14).
Status avser verifierade acceptanskriterier. Flera av paketen har redan kod i
PR-stacken eller i den lokala R5-grenen. Kontrollera båda innan implementation.

## Kontrollpunkt 2026-12-14

[OPS-01 – miljö, reproduktion och baslinje](OPS-01.md).
Nästa paket är QA-01. Det befintliga testet levererar samma syntetiska höjdplatta
för varje koordinat. Lägg till koordinatbundna höjd- och vektorplattor för ett
mätbart kvarter, och använd samma plats för översikt och stationsfokus.

| Ordning | Paket     | PR   | Beroenden                                                                                                              | Status   |
| ------: | --------- | ---- | ---------------------------------------------------------------------------------------------------------------------- | -------- |
|       1 | `OPS-01`  | Alla | —                                                                                                                      | VERIFIED |
|       2 | `QA-01`   | #9   | OPS-01                                                                                                                 | VERIFIED |
|       3 | `GEO-01`  | #1   | OPS-01                                                                                                                 | VERIFIED |
|       4 | `GEO-02`  | #1   | GEO-01, QA-01                                                                                                          | TODO     |
|       5 | `GEO-03`  | #1   | GEO-01, GEO-02                                                                                                         | TODO     |
|       6 | `GEO-04`  | #1   | GEO-02, GEO-03                                                                                                         | TODO     |
|       7 | `GEO-05`  | #1   | GEO-01                                                                                                                 | TODO     |
|       8 | `VEC-01`  | #2   | GEO-01, QA-01                                                                                                          | TODO     |
|       9 | `VEC-02`  | #2   | GEO-02, VEC-01                                                                                                         | TODO     |
|      10 | `VEC-03`  | #2   | GEO-02, GEO-03, GEO-04, VEC-01                                                                                         | TODO     |
|      11 | `BUIL-01` | #3   | GEO-02, GEO-03, GEO-04, VEC-01, QA-01                                                                                  | TODO     |
|      12 | `GEO-06`  | #1   | GEO-02, GEO-03, GEO-04, GEO-05, QA-01, VEC-03, BUIL-01                                                                 | TODO     |
|      13 | `VEC-04`  | #2   | VEC-01, VEC-02, GEO-04                                                                                                 | TODO     |
|      14 | `VEC-05`  | #2   | GEO-03, GEO-04, VEC-02, VEC-04                                                                                         | TODO     |
|      15 | `BUIL-02` | #3   | BUIL-01, VEC-02                                                                                                        | TODO     |
|      16 | `BUIL-03` | #3   | BUIL-01, GEO-04                                                                                                        | TODO     |
|      17 | `BUIL-04` | #3   | BUIL-01, BUIL-02, BUIL-03, VEC-05                                                                                      | TODO     |
|      18 | `STA-01`  | #4   | GEO-02, GEO-04                                                                                                         | TODO     |
|      19 | `STA-02`  | #4   | STA-01, GEO-04                                                                                                         | TODO     |
|      20 | `STA-03`  | #4   | STA-01, STA-02                                                                                                         | TODO     |
|      21 | `STA-04`  | #4   | STA-01, STA-03, GEO-04                                                                                                 | TODO     |
|      22 | `STA-05`  | #4   | GEO-03, GEO-04, STA-02, STA-03                                                                                         | TODO     |
|      23 | `ATM-01`  | #6   | VEC-02, GEO-02                                                                                                         | TODO     |
|      24 | `ATM-02`  | #6   | GEO-04, STA-05, ATM-01                                                                                                 | TODO     |
|      25 | `ATM-03`  | #6   | ATM-02, VEC-04, BUIL-03                                                                                                | TODO     |
|      26 | `ATM-04`  | #6   | ATM-01, ATM-02, ATM-03, STA-05, VEC-04, BUIL-03                                                                        | TODO     |
|      27 | `VEC-06`  | #2   | VEC-04, VEC-05, BUIL-04, ATM-02                                                                                        | TODO     |
|      28 | `BUIL-05` | #3   | BUIL-02, BUIL-03, BUIL-04, VEC-06, STA-02, ATM-02                                                                      | TODO     |
|      29 | `CAM-01`  | #9   | GEO-03, GEO-04, GEO-05, STA-05, BUIL-01                                                                                | TODO     |
|      30 | `QA-02`   | #9   | QA-01, GEO-02, STA-05                                                                                                  | TODO     |
|      31 | `RF-01`   | #7   | OPS-01                                                                                                                 | TODO     |
|      32 | `HUD-01`  | #8   | STA-03, RF-01                                                                                                          | TODO     |
|      33 | `HUD-02`  | #8   | HUD-01, STA-03                                                                                                         | TODO     |
|      34 | `HUD-05`  | #8   | HUD-01, HUD-02                                                                                                         | TODO     |
|      35 | `QA-03`   | #9   | QA-02, GEO-06, VEC-06, BUIL-05, STA-01, STA-02, STA-03, STA-04, STA-05, ATM-01, ATM-02, ATM-03, ATM-04, CAM-01, HUD-05 | TODO     |
|      36 | `ATM-05`  | #6   | ATM-01, ATM-04, GEO-03                                                                                                 | TODO     |
|      37 | `GEO-07`  | #1   | GEO-03, GEO-04, VEC-03, ATM-05                                                                                         | TODO     |
|      38 | `VEC-07`  | #2   | VEC-03, VEC-04, VEC-05, VEC-06, GEO-03, ATM-05                                                                         | TODO     |
|      39 | `QA-04`   | #9   | QA-03, GEO-07, VEC-07, ATM-05, HUD-05, STA-04                                                                          | TODO     |
|      40 | `RF-02`   | #7   | RF-01                                                                                                                  | TODO     |
|      41 | `RF-03`   | #7   | RF-01, RF-02                                                                                                           | TODO     |
|      42 | `RF-04`   | #7   | RF-01                                                                                                                  | TODO     |
|      43 | `RF-05`   | #7   | STA-03, GEO-04, RF-03, RF-04, ATM-01                                                                                   | TODO     |
|      44 | `RF-06`   | #7   | RF-02, RF-03, RF-05                                                                                                    | TODO     |
|      45 | `RF-07`   | #7   | RF-01, RF-02, RF-03, RF-04, RF-05, RF-06                                                                               | TODO     |
|      46 | `HUD-03`  | #8   | HUD-01, RF-03, RF-06                                                                                                   | TODO     |
|      47 | `HUD-04`  | #8   | HUD-02, HUD-03, RF-06                                                                                                  | TODO     |
|      48 | `QA-05`   | #9   | RF-07, HUD-01, HUD-02, HUD-03, HUD-04, VEC-07, QA-03                                                                   | TODO     |
|      49 | `HUD-06`  | #8   | HUD-05, RF-06, STA-05                                                                                                  | TODO     |
|      50 | `HUD-07`  | #8   | GEO-02, HUD-02, HUD-05                                                                                                 | TODO     |
|      51 | `HUD-08`  | #8   | HUD-05, HUD-06, HUD-07, RF-06                                                                                          | TODO     |
|      52 | `QA-06`   | #9   | HUD-01, HUD-02, HUD-03, HUD-04, HUD-05, HUD-06, HUD-07, HUD-08, QA-04, QA-05                                           | TODO     |
|      53 | `CAM-02`  | #9   | CAM-01                                                                                                                 | TODO     |
|      54 | `CAM-03`  | #9   | CAM-02, STA-05, ATM-05                                                                                                 | TODO     |
|      55 | `CAM-04`  | #9   | CAM-02, HUD-06, QA-01                                                                                                  | TODO     |
|      56 | `CAM-05`  | #9   | GEO-03, VEC-07, ATM-03, RF-05, HUD-02, HUD-06                                                                          | TODO     |
|      57 | `CAM-06`  | #9   | CAM-03, CAM-04, CAM-05, RF-07, HUD-08, QA-06                                                                           | TODO     |
|      58 | `QA-07`   | #9   | QA-03, QA-04, QA-05, QA-06, CAM-04, CAM-06                                                                             | TODO     |
|      59 | `QA-08`   | #9   | CAM-05, QA-07                                                                                                          | TODO     |
|      60 | `QA-09`   | #9   | CAM-06, QA-08, GEO-05, RF-04                                                                                           | TODO     |
|      61 | `OPS-02`  | Alla | OPS-01                                                                                                                 | TODO     |
|      62 | `QA-10`   | #9   | QA-07, QA-08, QA-09, CAM-06, OPS-02                                                                                    | TODO     |
