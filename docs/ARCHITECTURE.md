# Architektura

## Stos technologiczny

| Element | Wybór | Uzasadnienie |
|---|---|---|
| Język | TypeScript, Node.js 22.12+ | Oficjalny SDK MCP, uruchamianie przez `npx` w Claude Desktop i Claude Code bez instalowania środowiska |
| MCP | `@modelcontextprotocol/sdk` | Implementacja referencyjna; transport stdio |
| Walidacja | `zod` | Schematy wejścia narzędzi; SDK generuje z nich JSON Schema |
| HTTP | wbudowany `fetch` | Brak dodatkowej zależności |
| Poświadczenia | `@napi-rs/keyring` | Dostęp do magazynu systemowego |
| Testy | `vitest` | Szybkie, dobre mocki, testy tabelaryczne |

Zależności produkcyjne ograniczamy do tych trzech bibliotek.

## Warstwy

```
klient MCP (Claude)
      │ stdio
┌─────▼──────────────────────────────────────────────┐
│ server        rejestracja narzędzi, obsługa błędów │
│ tools         definicje narzędzi: schemat + opis   │
│ policy        tryb, grupy, decyzja zezwól/odrzuć   │◄── config (env, flagi CLI)
│ catalog       operacje API: metoda, ścieżka,       │◄── docs/api/operation-policy.json
│               kodowanie, grupa, poziom dostępu     │
│ api-client    budowa żądania, strażnik polityki,   │
│               mapowanie błędów                     │
│ auth          TokenManager (pamięć, odświeżanie)   │◄── credentials (magazyn / env)
│ logging       stderr + redakcja sekretów           │
└─────┬──────────────────────────────────────────────┘
      │ HTTPS
https://api.bed-booking.com/api/v2
```

Układ katalogów (pliki oznaczone ✅ istnieją):

```
src/
  cli.ts              ✅ punkt wejścia: serwer albo podkomenda `auth`
  server.ts           ✅ serwer MCP, narzędzie bedbooking_server_info
  config.ts           ✅ parsowanie i walidacja konfiguracji
  policy.ts           ✅ algorytm z ACCESS-MODES.md
  operation-policy.ts ✅ wczytanie docs/api/operation-policy.json (bez operacji excluded)
  catalog/            deklaratywne definicje operacji, po pliku na grupę
  tools/              budowanie narzędzi MCP z katalogu
  api/client.ts       ✅ wykonanie operacji, strażnik polityki, mapowanie błędów
  api/encoding.ts     ✅ ścieżki, form-urlencoded
  auth/credentials.ts ✅ magazyn systemowy, zmienne środowiskowe
  auth/token-manager.ts ✅ logowanie i odświeżanie tokenu
  auth/cli.ts         ✅ auth login / status / logout
  auth/terminal.ts    ✅ prompt bez echa
  auth/status.ts      ✅ stan uwierzytelnienia dla bedbooking_server_info
  logging.ts          ✅ stderr + redakcja sekretów
test/
docs/
```

### Jedno źródło prawdy

`docs/api/operation-policy.json` określa grupę, poziom dostępu i nazwę narzędzia każdej operacji. Kod importuje
ten plik bezpośrednio; `catalog/` dokłada do każdej operacji to, czego polityka nie zawiera (schemat parametrów,
kodowanie, opis dla modelu). Test pilnuje, by każda operacja ze statusem `implemented` miała definicję w
`catalog/` i odwrotnie.

### Narzędzia definiowane deklaratywnie

Jedna definicja operacji = metoda, szablon ścieżki, schemat `zod` parametrów, sposób kodowania. Z niej powstaje
narzędzie MCP, walidacja wejścia i żądanie HTTP. Dzięki temu 67 narzędzi nie oznacza 67 ręcznie pisanych
handlerów, a testy budowy żądań można prowadzić tabelarycznie.

## Specyfika API, którą trzeba obsłużyć

Ustalone na podstawie specyfikacji i odczytów z żywego API (2026-11-12, tylko struktura odpowiedzi, bez zapisywania
danych). Pozycje oznaczone ⚠ nadal wymagają potwierdzenia.

| Cecha | Konsekwencja |
|---|---|
| Parametry w ścieżce w stylu `/klucz/wartość/` | Własny builder ścieżek z kodowaniem wartości; walidacja typów zapobiega wstrzyknięciu segmentów (`/`, `..`) |
| Opcjonalne segmenty ścieżki (np. `date_from`, `stage` w liście rezerwacji; `id_room` w cenniku) | Builder usuwa pominięty segment razem z kluczem, a filtry spoza szablonu dopisuje jako `/klucz/wartość`. Potwierdzone: filtry `date_from`+`date_to`, `id_room`, `stage` działają; samo `date_from` bez `date_to` jest po cichu ignorowane, dlatego narzędzie wymaga obu |
| Wszystkie wartości w odpowiedziach to napisy (`"id": "12"`, `"capacity": "4"`) | Narzędzia przyjmują liczby, a w wynikach zostawiają napisy z API |
| Obiekty mają dziesiątki pustych pól | Wyniki są kompaktowane (bez `null`, `""`, pustych tablic) — mniej tokenów dla modelu |
| Pokój zawiera `ical_token` — klucz do publicznego kanału iCal | Usuwany z każdego wyniku: to poświadczenie, nie dane pokoju |
| Obiekt zawiera poświadczenia PayU (`payu_posid`, `payu_posauth`, `payu_clientid`, `payu_secret`, `payu_signature`) | Usuwane z każdego wyniku. Dodatkowo `withoutSecrets` usuwa na każdej głębokości pola o nazwach typu `*secret*`, `*token*`, `*api_key*`, `*password*`, `*signature*` z wyników obiektów i ustawień integracji cenników |
| Macierz cen (`pricemulti/index`) to nie ceny dzienne, tylko okresy | Potwierdzone na żywym API: per pokój i kanał (`bedbooking`, `booking`, `airbnb`) lista okresów `price_day_from`–`price_day_to` z `standard` = cena za noc według liczby osób. Restrykcji tu nie ma (są w `pricemulti/settings`). Wynik opakowany w `{ rooms }`; okres zapytania do 366 dni |
| Ustawienia cennika i ustawienia pokoju przychodzą jako tablica jednoelementowa | Rozpakowywane do obiektu. Flagi to napisy `"1"`/`"0"` |
| ⚠ `id_room` w macierzy cen według specyfikacji przyjmuje „id lub tablicę id” — format tablicy w ścieżce nieznany | Narzędzie przyjmuje jeden pokój albo żaden (wszystkie). Potwierdzone: filtr jednego pokoju działa |
| Cenniki działają na planie właściciela (bez 403); w obiekcie z żywego API nie ma pól `payu_*` | Filtr PayU zostaje — inne konta mogą mieć skonfigurowane płatności online |
| Ciało `application/x-www-form-urlencoded` z tablicami (`days[]`, `rooms[]`, `kidsAge[]`) | Enkoder powtarzający klucz z `[]` |
| `pricemulti/index` i `pricemulti/batch` przyjmują JSON | Kodowanie wybierane per operacja |
| Odpowiedzi w kopercie `{ "messages": [...], "items": [...] }` | Jednolite rozpakowanie; `messages` przekazywane modelowi |
| Kody błędów 401, 403, 412 | 401 → odświeżenie tokenu i jedna powtórka; 403 → brak uprawnień lub funkcji w planie; 412 → błąd walidacji po stronie API |
| Format błędów (sprawdzone na żywym API, bez konta) | Zły token: 401 i `{"messages":["Unauthorized"],"items":[],"error":"Unauthorized"}`. Złe dane logowania: 400 i `{"error":"invalid_client","error_description":"..."}` |
| Daty jako znacznik czasu (`start_time`, `modify_date`) lub `YYYY-MM-DD` — zależnie od endpointu | Narzędzia przyjmują daty ISO i konwertują. Potwierdzone: `start_time`/`end_time` to północ UTC; wyniki dostają `start_date`/`end_date` w `YYYY-MM-DD` |
| Paginacja w ścieżce (`page_size` maks. 5000, `page`) | Domyślnie 50 rezerwacji / 100 pokoi na stronę. Koperta listy ma `next_page`, `max_page`, `count`; narzędzia zwracają je jako `pagination`. API ignoruje `page_size` poniżej 10 |
| PDF rezerwacji | Wbrew specyfikacji to JSON z polem `pdf` w base64 (nie odpowiedź binarna). Zwracany jako zasób MCP (`resource` z `mimeType: application/pdf`) |
| Wycena i wolne pokoje bez zdefiniowanego cennika | Wycena: 404 „Price not found for requested params”; wolne pokoje: pusta lista. Opisane w narzędziach, żeby model nie wnioskował „brak wolnych miejsc” |
| Słowniki przyjmują `lang` jako `pl`, `en`, `pt_BR` (potwierdzone; `pl` i `pl_PL` dają ten sam wynik). Specyfikacja błędnie podaje `integer` dla typów pokoi | Wspólne pole `lang` z walidacją `^[a-z]{2}(_[A-Z]{2})?# Architektura

## Stos technologiczny

| Element | Wybór | Uzasadnienie |
|---|---|---|
| Język | TypeScript, Node.js 22.12+ | Oficjalny SDK MCP, uruchamianie przez `npx` w Claude Desktop i Claude Code bez instalowania środowiska |
| MCP | `@modelcontextprotocol/sdk` | Implementacja referencyjna; transport stdio |
| Walidacja | `zod` | Schematy wejścia narzędzi; SDK generuje z nich JSON Schema |
| HTTP | wbudowany `fetch` | Brak dodatkowej zależności |
| Poświadczenia | `@napi-rs/keyring` | Dostęp do magazynu systemowego |
| Testy | `vitest` | Szybkie, dobre mocki, testy tabelaryczne |

Zależności produkcyjne ograniczamy do tych trzech bibliotek.

## Warstwy

```
klient MCP (Claude)
      │ stdio
┌─────▼──────────────────────────────────────────────┐
│ server        rejestracja narzędzi, obsługa błędów │
│ tools         definicje narzędzi: schemat + opis   │
│ policy        tryb, grupy, decyzja zezwól/odrzuć   │◄── config (env, flagi CLI)
│ catalog       operacje API: metoda, ścieżka,       │◄── docs/api/operation-policy.json
│               kodowanie, grupa, poziom dostępu     │
│ api-client    budowa żądania, strażnik polityki,   │
│               mapowanie błędów                     │
│ auth          TokenManager (pamięć, odświeżanie)   │◄── credentials (magazyn / env)
│ logging       stderr + redakcja sekretów           │
└─────┬──────────────────────────────────────────────┘
      │ HTTPS
https://api.bed-booking.com/api/v2
```

Układ katalogów (pliki oznaczone ✅ istnieją):

```
src/
  cli.ts              ✅ punkt wejścia: serwer albo podkomenda `auth`
  server.ts           ✅ serwer MCP, narzędzie bedbooking_server_info
  config.ts           ✅ parsowanie i walidacja konfiguracji
  policy.ts           ✅ algorytm z ACCESS-MODES.md
  operation-policy.ts ✅ wczytanie docs/api/operation-policy.json (bez operacji excluded)
  catalog/            deklaratywne definicje operacji, po pliku na grupę
  tools/              budowanie narzędzi MCP z katalogu
  api/client.ts       ✅ wykonanie operacji, strażnik polityki, mapowanie błędów
  api/encoding.ts     ✅ ścieżki, form-urlencoded
  auth/credentials.ts ✅ magazyn systemowy, zmienne środowiskowe
  auth/token-manager.ts ✅ logowanie i odświeżanie tokenu
  auth/cli.ts         ✅ auth login / status / logout
  auth/terminal.ts    ✅ prompt bez echa
  auth/status.ts      ✅ stan uwierzytelnienia dla bedbooking_server_info
  logging.ts          ✅ stderr + redakcja sekretów
test/
docs/
```

### Jedno źródło prawdy

`docs/api/operation-policy.json` określa grupę, poziom dostępu i nazwę narzędzia każdej operacji. Kod importuje
ten plik bezpośrednio; `catalog/` dokłada do każdej operacji to, czego polityka nie zawiera (schemat parametrów,
kodowanie, opis dla modelu). Test pilnuje, by każda operacja ze statusem `implemented` miała definicję w
`catalog/` i odwrotnie.

### Narzędzia definiowane deklaratywnie

Jedna definicja operacji = metoda, szablon ścieżki, schemat `zod` parametrów, sposób kodowania. Z niej powstaje
narzędzie MCP, walidacja wejścia i żądanie HTTP. Dzięki temu 67 narzędzi nie oznacza 67 ręcznie pisanych
handlerów, a testy budowy żądań można prowadzić tabelarycznie.

## Specyfika API, którą trzeba obsłużyć

Ustalone na podstawie specyfikacji i odczytów z żywego API (2026-11-12, tylko struktura odpowiedzi, bez zapisywania
danych). Pozycje oznaczone ⚠ nadal wymagają potwierdzenia.

| Cecha | Konsekwencja |
|---|---|
| Parametry w ścieżce w stylu `/klucz/wartość/` | Własny builder ścieżek z kodowaniem wartości; walidacja typów zapobiega wstrzyknięciu segmentów (`/`, `..`) |
| Opcjonalne segmenty ścieżki (np. `date_from`, `stage` w liście rezerwacji; `id_room` w cenniku) | Builder usuwa pominięty segment razem z kluczem, a filtry spoza szablonu dopisuje jako `/klucz/wartość`. Potwierdzone: filtry `date_from`+`date_to`, `id_room`, `stage` działają; samo `date_from` bez `date_to` jest po cichu ignorowane, dlatego narzędzie wymaga obu |
| Wszystkie wartości w odpowiedziach to napisy (`"id": "12"`, `"capacity": "4"`) | Narzędzia przyjmują liczby, a w wynikach zostawiają napisy z API |
| Obiekty mają dziesiątki pustych pól | Wyniki są kompaktowane (bez `null`, `""`, pustych tablic) — mniej tokenów dla modelu |
| Pokój zawiera `ical_token` — klucz do publicznego kanału iCal | Usuwany z każdego wyniku: to poświadczenie, nie dane pokoju |
| Obiekt zawiera poświadczenia PayU (`payu_posid`, `payu_posauth`, `payu_clientid`, `payu_secret`, `payu_signature`) | Usuwane z każdego wyniku. Dodatkowo `withoutSecrets` usuwa na każdej głębokości pola o nazwach typu `*secret*`, `*token*`, `*api_key*`, `*password*`, `*signature*` z wyników obiektów i ustawień integracji cenników |
| Macierz cen (`pricemulti/index`) to nie ceny dzienne, tylko okresy | Potwierdzone na żywym API: per pokój i kanał (`bedbooking`, `booking`, `airbnb`) lista okresów `price_day_from`–`price_day_to` z `standard` = cena za noc według liczby osób. Restrykcji tu nie ma (są w `pricemulti/settings`). Wynik opakowany w `{ rooms }`; okres zapytania do 366 dni |
| Ustawienia cennika i ustawienia pokoju przychodzą jako tablica jednoelementowa | Rozpakowywane do obiektu. Flagi to napisy `"1"`/`"0"` |
| ⚠ `id_room` w macierzy cen według specyfikacji przyjmuje „id lub tablicę id” — format tablicy w ścieżce nieznany | Narzędzie przyjmuje jeden pokój albo żaden (wszystkie). Potwierdzone: filtr jednego pokoju działa |
| Cenniki działają na planie właściciela (bez 403); w obiekcie z żywego API nie ma pól `payu_*` | Filtr PayU zostaje — inne konta mogą mieć skonfigurowane płatności online |
| Ciało `application/x-www-form-urlencoded` z tablicami (`days[]`, `rooms[]`, `kidsAge[]`) | Enkoder powtarzający klucz z `[]` |
| `pricemulti/index` i `pricemulti/batch` przyjmują JSON | Kodowanie wybierane per operacja |
| Odpowiedzi w kopercie `{ "messages": [...], "items": [...] }` | Jednolite rozpakowanie; `messages` przekazywane modelowi |
| Kody błędów 401, 403, 412 | 401 → odświeżenie tokenu i jedna powtórka; 403 → brak uprawnień lub funkcji w planie; 412 → błąd walidacji po stronie API |
| Format błędów (sprawdzone na żywym API, bez konta) | Zły token: 401 i `{"messages":["Unauthorized"],"items":[],"error":"Unauthorized"}`. Złe dane logowania: 400 i `{"error":"invalid_client","error_description":"..."}` |
| Daty jako znacznik czasu (`start_time`, `modify_date`) lub `YYYY-MM-DD` — zależnie od endpointu | Narzędzia przyjmują daty ISO i konwertują. Potwierdzone: `start_time`/`end_time` to północ UTC; wyniki dostają `start_date`/`end_date` w `YYYY-MM-DD` |
| Paginacja w ścieżce (`page_size` maks. 5000, `page`) | Domyślnie 50 rezerwacji / 100 pokoi na stronę. Koperta listy ma `next_page`, `max_page`, `count`; narzędzia zwracają je jako `pagination`. API ignoruje `page_size` poniżej 10 |
| PDF rezerwacji | Wbrew specyfikacji to JSON z polem `pdf` w base64 (nie odpowiedź binarna). Zwracany jako zasób MCP (`resource` z `mimeType: application/pdf`) |
| Wycena i wolne pokoje bez zdefiniowanego cennika | Wycena: 404 „Price not found for requested params”; wolne pokoje: pusta lista. Opisane w narzędziach, żeby model nie wnioskował „brak wolnych miejsc” |
, domyślnie `pl` |
| Źródła rezerwacji, typy płatności i usługi dodatkowe mają flagę `deleted`; usunięte pozycje API zwraca nadal (na koncie właściciela 8 z 18 źródeł) | Domyślnie ukrywane, `include_deleted: true` je pokazuje |
| Rekord użytkownika zawiera dane marketingowe (`utm_*`, `initial_referrer`), zgody cookies i flagi interfejsu | `bedbooking_account_get` zwraca tylko pola identyfikujące konto; czasy jako ISO UTC |
| Koperta bywa `{"messages":[""]}` — pusty komunikat | Klient odrzuca puste komunikaty, żeby nie opakowywały wyniku |
| Lista szablonów (`misc/templates`) zwraca szablony domyślne, dopóki właściciel ich nie zmieni; ich ID daje 404 w `template/index/id` | Opisane w obu narzędziach; lista zawiera pełną treść. Lista przyjmuje `lang` w zapytaniu (`?lang=`) — klient obsługuje parametry zapytania |
| ⚠ Faktura ma pole `link` do dokumentu; nie sprawdzono, czy otwiera fakturę bez logowania (wśród najnowszych rezerwacji właściciela nie ma faktur) | `link` usuwany z wyniku do czasu weryfikacji, jak `ical_token` |
| ⚠ Udogodnienia: `amentity/list` i `amentity/index` zwracają na koncie właściciela puste listy | Kształt elementów niepotwierdzony; wyniki tylko kompaktowane |
| Powiadomienia (`POST notification/index/...`) to odczyt; elementy mają zagnieżdżone `data` z tytułem, komunikatem i czasem jako znacznik Unix | Zwracane z paginacją, bez przekształceń |
| Formularze po kilkadziesiąt pól (rezerwacja 50, obiekt 94) | Schemat z polami wymaganymi + opcjonalnymi; opisy pól ze specyfikacji |
| Powtórzone `operationId` w specyfikacji | Operacje identyfikujemy kluczem `METODA ścieżka` |

## Obsługa błędów

- Błąd API → wynik narzędzia z `isError: true`, kodem HTTP i komunikatami z koperty; bez nagłówków żądania.
- Błąd polityki (strażnik) → jednoznaczny komunikat „operacja niedostępna w bieżącym trybie".
- Brak poświadczeń → komunikat kierujący do `bedbooking-mcp auth login`; serwer mimo to startuje, aby klient
  mógł pokazać przyczynę przez `bedbooking_server_info`.
- Limit czasu żądania i brak automatycznych powtórek dla zapisów (ryzyko zdublowania rezerwacji).

## Dystrybucja

v1: uruchamianie z repozytorium (`npx` ze ścieżki lokalnej lub z prywatnego repo GitHub). Publikacja w npm
i paczka `.mcpb` dla Claude Desktop — do decyzji w M5.
