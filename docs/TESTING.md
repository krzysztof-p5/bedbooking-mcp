# Strategia testów

Zasada nadrzędna: **każda zmiana zachowania ma test, który wykryłby jej zepsucie.** Test ma sens, jeśli potrafimy
wskazać błąd, przy którym by nie przeszedł. Nie piszemy testów sprawdzających jedynie, że kod się uruchamia,
ani testów powtarzających implementację.

## Poziomy

| Poziom | Co sprawdza | Jak |
|---|---|---|
| Polityka operacji | Każda operacja API jest sklasyfikowana; niezmienniki bezpieczeństwa klasyfikacji | `test/api-catalog.test.mjs` na migawce `swagger.json` — **istnieje** |
| Jednostkowe | Konfiguracja, algorytm polityki, budowa ścieżek i ciał żądań, redakcja logów, TokenManager | Czyste funkcje, bez sieci |
| Kontraktowe | Żądanie zbudowane przez każde narzędzie zgadza się ze specyfikacją: metoda, ścieżka, nazwy i położenie parametrów, pola wymagane | Tabelarycznie, na podstawie `swagger.json` |
| Integracyjne MCP | Prawdziwy serwer i klient MCP połączone w pamięci, API zastąpione atrapą HTTP | `InMemoryTransport` z SDK + atrapa `fetch` |
| Live (opcjonalne) | Zgodność z prawdziwym API | Tylko odczyt, tylko lokalnie, włączane zmienną `BEDBOOKING_LIVE_TESTS=1` |

## Co musi być pokryte

### Kontrola dostępu

- Macierz tryb × grupy × poziom operacji → oczekiwana decyzja, w tym przypadki brzegowe:
  `:rw` przy trybie read-only, `ALLOW_DESTRUCTIVE` bez read-write, nieznana grupa, pusta lista grup.
- W trybie domyślnym `tools/list` nie zawiera żadnego narzędzia `write` ani `destructive`.
- Strażnik klienta HTTP odrzuca operację zapisu w trybie read-only **nawet gdy zostanie wywołany z pominięciem
  rejestracji** — i nie wysyła żadnego żądania (asercja na atrapie).
- Operacje `excluded` nie mają definicji w kodzie.

### Poświadczenia i sekrety

- Do `/authorize` trafia `Basic base64(login:sha1(hasło))` — sprawdzane na znanym wektorze testowym.
- Sekret wstrzyknięty jako hasło, skrót i token nie pojawia się w: logach, komunikatach błędów, wynikach
  narzędzi, wyniku `auth status`.
- Kolejność źródeł poświadczeń; brak poświadczeń daje czytelny błąd, a nie wyjątek z zawartością.
- Token: odświeżenie przed wygaśnięciem (sterowany zegar), jedna powtórka po 401, brak pętli po odrzuceniu
  logowania, jedno odświeżenie przy równoległych żądaniach.
- Odrzucenie adresu bazowego innego niż HTTPS oraz przekierowań.

### Każde narzędzie

1. Zbudowane żądanie: metoda, ścieżka (w tym segmenty opcjonalne), ciało i jego kodowanie.
2. Walidacja wejścia: brak pola wymaganego, zły typ, wartości mogące zepsuć ścieżkę (`/`, `..`, spacje).
3. Mapowanie odpowiedzi: koperta `{messages, items}`, błąd 412 z komunikatami, 403.
4. Adnotacje zgodne z poziomem dostępu.

Punkty 1, 2 i 4 realizujemy testami tabelarycznymi generowanymi z katalogu, a nie kopiowaniem testu 67 razy.

## Zasady

- Testy nie korzystają z sieci. Atrapa `fetch` domyślnie **rzuca wyjątek** na nieoczekiwane żądanie.
- Testy nie dotykają prawdziwego magazynu poświadczeń — magazyn jest wstrzykiwany jako interfejs.
- Czas jest wstrzykiwany (zegar), nie ma `sleep` w testach.
- Dane testowe są zmyślone; żadnych prawdziwych danych gości ani zrzutów z konta produkcyjnego w repozytorium.
- Testy live nigdy nie wykonują zapisu i nie są uruchamiane w CI.
- Poprawka błędu zaczyna się od testu, który ten błąd odtwarza.

## CI

GitHub Actions na `push` i `pull_request`: Node 20 i 22, Windows i Linux — lint, kontrola typów, testy,
`npm run catalog:check`, `npm audit`. Planowane w M1.
