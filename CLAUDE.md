# bedbooking-mcp — wskazówki dla Claude

Serwer MCP dla API BedBooking. Projekt jest prowadzony według dokumentacji w `docs/` — przed pracą przeczytaj
`docs/ROADMAP.md` (co jest następne) i dokument dotyczący zmienianego obszaru.

## Zasady

- **Zawsze pisz sensowne testy.** Każda zmiana zachowania ma test, który by ją wykrył, gdyby się zepsuła.
  Bez testów-wydmuszek sprawdzających tylko, że kod się uruchamia. Szczegóły: `docs/TESTING.md`.
- **Źródłem prawdy o zakresie jest `docs/api/operation-policy.json`.** Każda operacja API ma tam grupę,
  poziom dostępu (`read` / `write` / `destructive` / `excluded`) i status. Po zmianie: `npm run catalog`.
  Po zaimplementowaniu narzędzia zmień jego status na `implemented`.
- **Postęp odnotowuj w `docs/ROADMAP.md`** (checkboxy) w tym samym commicie co pracę.
- **Bezpieczeństwo ma pierwszeństwo przed wygodą** (`docs/SECURITY.md`): żadnych sekretów w repo, logach,
  wynikach narzędzi ani argumentach procesu; endpointy konta i hasła pozostają `excluded`.
- Poziomu dostępu nie wolno wyprowadzać z metody HTTP — API ma odczyty przez `POST`.
- Testy nie łączą się z prawdziwym API, chyba że jawnie włączono testy „live" (tylko odczyt).
- **Jedyne dostępne konto BedBooking jest produkcyjne** (prawdziwe rezerwacje i dane gości, brak konta
  testowego). Nigdy nie wykonuj zapisu ani usunięcia na żywym API bez wyraźnej zgody właściciela na to
  konkretne żądanie. Danych z konta nie zapisuj w repo, fixtures ani zgłoszeniach.

## Polecenia

```sh
npm run check          # wszystko, co sprawdza CI — uruchom przed commitem
npm test
npm run catalog        # po zmianie operation-policy.json (i po spec:fetch)
npm run spec:fetch     # lokalna kopia specyfikacji API (nie trafia do repozytorium)
npm run build
```

## Konwencje

- Node.js 22.12+ (wymóg vitest). Testy uruchamiaj przez `npm test`, nie `npx vitest` — wrapper
  `scripts/run-vitest.mjs` omija błąd vitest przy małej literze dysku w ścieżce na Windows.
- Formatowanie: `npm run format` (prettier).
- Dokumentacja dla użytkownika (`README.md`, `docs/INSTALL.md`, `docs/DEPLOY.md`) po angielsku, z polskimi
  odpowiednikami `*_PL.md` — zmieniaj obie wersje w tym samym commicie, a każda linkuje do zasobów w swoim języku.
  Pozostała dokumentacja po polsku; kod, identyfikatory, nazwy narzędzi i komunikaty commitów po angielsku.
- Nazwa projektu w tekście dokumentów: **BedBooking-mcp**. Małymi literami (`bedbooking-mcp`) tylko tam, gdzie to
  identyfikator: polecenie, nazwa pakietu, ścieżka, adres repozytorium, wpis w magazynie poświadczeń, usługa.
- Nazwy narzędzi: `bedbooking_<grupa>_<akcja>`, snake_case.
- Specyfikacji dostawcy nie trzymamy w repozytorium. `npm run spec:fetch` pobiera ją lokalnie do
  `docs/api/swagger.json` (ignorowany przez git), a `npm run catalog` odświeża z niej
  `docs/api/operations-index.json` (metoda, ścieżka, krótki opis) — tego pliku nie edytuj ręcznie.
