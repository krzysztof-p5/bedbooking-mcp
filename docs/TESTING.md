# Strategia testów

Zasada nadrzędna: **każda zmiana zachowania ma test, który wykryłby jej zepsucie.** Test ma sens, jeśli potrafimy
wskazać błąd, przy którym by nie przeszedł. Nie piszemy testów sprawdzających jedynie, że kod się uruchamia,
ani testów powtarzających implementację.

## Poziomy

| Poziom | Co sprawdza | Jak |
|---|---|---|
| Polityka operacji | Każda operacja API jest sklasyfikowana; niezmienniki bezpieczeństwa klasyfikacji | `test/api-catalog.test.mjs` na indeksie `operations-index.json`; przy lokalnej kopii specyfikacji także zgodność indeksu z nią |
| Jednostkowe | Konfiguracja, algorytm polityki, budowa ścieżek i ciał żądań, redakcja logów, TokenManager | Czyste funkcje, bez sieci |
| Kontraktowe | Żądanie zbudowane przez każde narzędzie zgadza się ze specyfikacją: metoda, ścieżka, nazwy i położenie parametrów, pola wymagane | Tabelarycznie, na podstawie specyfikacji (lokalna kopia z `npm run spec:fetch`) |
| Integracyjne MCP | Prawdziwy serwer i klient MCP połączone w pamięci, API zastąpione atrapą HTTP | `InMemoryTransport` z SDK + atrapa `fetch` |
| Live (opcjonalne) | Zgodność z prawdziwym API | Tylko odczyt, tylko lokalnie: `npm run test:live` (`test/live/`); zasady niżej, w sekcji „Praca na koncie produkcyjnym" |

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

### Tryb zdalny (`serve`)

- Prawdziwy serwer HTTP na `127.0.0.1` (port losowy), prawdziwy weryfikator tokenów i klient MCP z SDK; atrapą są
  tylko JWKS dostawcy tożsamości i API BedBooking. Tokeny podpisujemy kluczami generowanymi w teście.
- Odrzucenia: brak tokenu, token w adresie, wygasły, obcy `aud` / `iss`, bez `sub` lub `exp`, `alg: none`, HMAC
  z kluczem publicznym, inny klucz pod znanym `kid`, obce `sub`, brak zakresu — każde z właściwym kodem
  i nagłówkiem `WWW-Authenticate`, bez żadnego żądania do BedBooking.
- Zakres tokenu zawęża listę narzędzi i strażnika, ale nigdy nie rozszerza konfiguracji serwera.
- Token klienta MCP nie pojawia się w ruchu do BedBooking ani w logach; audyt nie zawiera argumentów ani danych.
- Sprawdzenia `Host`, `Origin`, limitu ciała i przekierowań przy pobieraniu JWKS mają testy, które przestają
  przechodzić po wyłączeniu danego sprawdzenia (sprawdzone mutacjami 2026-12-04).
- Logowanie przez BedBooking (`test/remote-login.test.ts`) — cały przepływ przez prawdziwe `run(["serve"])`:
  rejestracja, strona logowania, logowanie, wymiana kodu z PKCE, wywołanie narzędzia, odświeżenie z rotacją,
  restart z tym samym i innym sekretem. Atrapą jest tylko BedBooking. Odrzucenia: login spoza listy (bez żądania do
  BedBooking), złe hasło (jedno żądanie, potem już żadne), blokada po 5 próbach, zły / cudzy / powtórzony kod TOTP,
  obcy `Origin`, ponownie użyty kod, zły `code_verifier` / adres powrotu / `resource` / klient, klient poufny bez
  sekretu, pomylone rodzaje tokenów, adres powrotu spoza listy hostów, escapowanie nazwy klienta i `state`.
- Części składowe (`test/remote-login-units.test.ts`): TOTP na wektorach z RFC 4226 i 6238, base32 z RFC 4648,
  wyprowadzanie kluczy, podpis rejestracji klienta, dopasowanie adresów powrotu (RFC 8252), szyfrowane tokeny
  (zmiana bajtu, obcy klucz, wygaśnięcie), limity prób.
- Każde z 20 zabezpieczeń logowania (lista loginów przy logowaniu i przy wywołaniu narzędzia, PKCE, jednorazowy kod,
  wiązanie kodu z klientem i adresem powrotu, TOTP i jego powtórka, rotacja tokenu odświeżania, limity prób, pułap
  uprawnień, `resource`, sekret klienta, lista hostów powrotu, podpis `client_id`, dopasowanie adresu powrotu,
  escapowanie, `Origin`, `typ` tokenu, format kodu TOTP) ma test, który przestaje przechodzić po jego wyłączeniu
  (sprawdzone mutacjami 2026-12-15).

### Każde narzędzie

1. Zbudowane żądanie: metoda, ścieżka (w tym segmenty opcjonalne), ciało i jego kodowanie.
2. Walidacja wejścia: brak pola wymaganego, zły typ, wartości mogące zepsuć ścieżkę (`/`, `..`, spacje).
3. Mapowanie odpowiedzi: koperta `{messages, items}`, błąd 412 z komunikatami, 403.
4. Adnotacje zgodne z poziomem dostępu.

Punkty 1, 2 i 4 realizujemy testami tabelarycznymi generowanymi z katalogu, a nie kopiowaniem testu 66 razy.

## Zasady

- Testy nie korzystają z sieci. Atrapa `fetch` domyślnie **rzuca wyjątek** na nieoczekiwane żądanie.
- Testy nie dotykają prawdziwego magazynu poświadczeń — magazyn jest wstrzykiwany jako interfejs. Odczyt pliku
  `.env` testujemy na atrapie systemu plików (tryby, właściciel); jeden test sprawdza prawdziwy `chmod` na pliku
  w katalogu tymczasowym i działa tylko poza Windows (w CI na Linuksie). Testy CLI nigdy nie czytają prawdziwego
  `~/.config/bedbooking-mcp/.env`.
- Czas jest wstrzykiwany (zegar), nie ma `sleep` w testach.
- Dane testowe są zmyślone; żadnych prawdziwych danych gości ani zrzutów z konta produkcyjnego w repozytorium.
- Testy live nigdy nie wykonują zapisu i nie są uruchamiane w CI.
- Poprawka błędu zaczyna się od testu, który ten błąd odtwarza.

## Praca na koncie produkcyjnym

Nie istnieje konto testowe. API działa tylko dla kont premium, a jedyne dostępne konto jest używane w bieżącej
działalności właściciela: zawiera prawdziwe rezerwacje i dane gości, a błędny zapis ma realne skutki
(zablokowany termin, zmienione ceny w kanałach sprzedaży, wiadomość wysłana do gościa).

Dlatego podstawą pewności co do zapisów są testy kontraktowe względem specyfikacji, a kontakt z żywym API
jest ograniczony:

**Odczyt (testy live, M3)**

- Uruchamiane wyłącznie ręcznie, lokalnie: `npm run test:live` po `bedbooking-mcp auth login`. Pliki
  `test/live/*.live.ts` zbiera tylko `vitest.live.config.ts` (ustawia `BEDBOOKING_LIVE_TESTS=1`, bez którego
  testy się pomijają), więc `npm test` i CI ich nie uruchamiają.
- Dwie niezależne bariery przed zapisem: serwer działa w trybie `read-only` (strażnik polityki), a `fetch` jest
  owinięty przez `readOnlyFetch`, który przepuszcza tylko logowanie i żądania jednoznacznie pasujące do operacji
  `read` z polityki — wszystko inne odrzuca, zanim opuści proces. Strażnik ma własne testy w `npm test`
  (m.in. odrzucenie każdej operacji zapisu z polityki).
- Asercje porównują kształt (`test/live/shape.ts`): komunikat błędu podaje ścieżkę i typy, nigdy wartości.
- Ostatni test sprawdza, że wywołano każde zaimplementowane narzędzie odczytu — nowe narzędzie bez testu live
  go nie przejdzie.
- Fakturę sprawdza test włączany zmienną `BEDBOOKING_LIVE_INVOICE_RESERVATION=<ID rezerwacji z fakturą>` — ID podaje
  właściciel przy uruchomieniu, nie zapisujemy go w repozytorium.
- Sprawdzają kształt odpowiedzi (pola, typy), nie konkretne wartości.
- Odpowiedzi z prawdziwego konta **nie trafiają do repozytorium** — ani jako fixtures, ani w logach, ani
  w opisach zgłoszeń. Dane do testów piszemy ręcznie na wzór struktury.

**Zapis (M4)**

- Żadnego automatycznego testu, który wykonuje zapis na żywym API. Nigdy.
- Najpierw tryb „na sucho": narzędzie pokazuje żądanie, które zostałoby wysłane; porównujemy je ze specyfikacją.
- Weryfikacja na żywo jest ręczna, pojedynczymi operacjami, każdorazowo po wyraźnej zgodzie właściciela
  na konkretne żądanie, w jego obecności.
- Wyłącznie na rekordach utworzonych do tego celu (np. rezerwacja w odległym terminie z danymi właściciela),
  nigdy na istniejących danych gości. Po weryfikacji rekord jest usuwany, a stan sprawdzany odczytem.
- Przed weryfikacją danej operacji ustalamy, czy wywołuje skutki poza kontem (e-mail/SMS, synchronizacja
  z booking.com / iCalendar). Jeśli tak i nie da się ich wyłączyć — nie weryfikujemy na żywo.
- Operacji hurtowych i nieodwracalnych (np. `calendar_days_replace`) nie weryfikujemy na żywo bez osobnej
  decyzji. Narzędzie zapisu, którego żądanie nigdy nie trafiło do żywego API, ma w opisie uwagę
  `NOT_VERIFIED_LIVE` („Not yet verified on the live BedBooking API…”); test w `npm test` pilnuje, że lista
  poniżej i opisy się zgadzają.

**Wnioski z weryfikacji (M4)**

- Specyfikacja bywa błędna właśnie przy zapisach: brakujące pola wymagane (`id_object` przy edycji obiektu),
  inny format niż w panelu (JSON zamiast formularza przy udogodnieniach i obiekcie), pola zapisywane pod inną
  nazwą (`ta_account_number` zamiast `account_number` — zapis według specyfikacji wyczyścił numer konta,
  właściciel przywrócił go w panelu), endpoint, który zawsze odpowiada 401 (`room/sort`). Gdy zapis dotyczy pól
  wrażliwych albo całego rekordu, najpierw właściciel podgląda żądanie panelu w narzędziach przeglądarki
  (wklejamy tylko adres, metodę i treść, bez nagłówka `Authorization`), a narzędzie odtwarza panel.
- Wiele zapisów zastępuje cały rekord: pole pominięte znika albo dostaje wartość domyślną (`size` pokoju,
  daty źródła rezerwacji). Narzędzia czytają rekord przed zapisem i odsyłają go w całości.
- Skrypt weryfikacji na żywo (tymczasowy, `test/live/tmp/`, usuwany po użyciu): przed pierwszym zapisem
  odczytuje i zapisuje stan (poza repozytorium) tak, żeby było wiadomo, co przywracać; `fetch` przepuszcza
  tylko zatwierdzone żądania (metoda, ścieżka, treść) z limitem liczby zapisów; po każdym zapisie porównuje
  odczyt ze stanem wyjściowym i przy pierwszej niezgodności się zatrzymuje, bez automatycznych napraw.

**Stan weryfikacji zapisów na żywo (2026-12-04)**

| Grupa | Sprawdzone na żywo | Tylko testy kontraktowe |
|---|---|---|
| `reservations` | `create`, `update`, `delete` | — |
| `calendars` | `calendar_days_add` | `calendar_days_remove`, `calendar_days_replace` |
| `prices` | `set`, `set_batch` (z Booking.com), cztery formularze ustawień | usuwanie przedziałów wieku dzieci; ceny Airbnb (odłożone) |
| `rooms` | `update` (w tym `position`), `create`, `delete` | czy zmiana pokoju dociera do Booking.com / Airbnb (odłożone) |
| `amenities`, `objects` | `amenities_set`, `objects_update` | — |
| `dictionaries` | `provenances_create` / `_update`, `payment_types_create` / `_update` | — |
| `notifications` | `mark_seen`, `mark_read`, `delete` (2026-12-04, na powiadomieniu o synchronizacji; każdy zmienia tylko swój stan, usunięte znika z listy) | — |
| `templates` | — | `templates_update` (każdy zapis zostawia własny szablon; warto najpierw podejrzeć żądanie panelu) |

## CI

GitHub Actions (`.github/workflows/ci.yml`) na `push` i `pull_request`: Node 22, 24 i 26, Windows i Linux — lint,
formatowanie, kontrola typów, testy, `npm run catalog:check`, build, `npm audit --omit=dev`.
Lokalnie to samo uruchamia `npm run check`.
