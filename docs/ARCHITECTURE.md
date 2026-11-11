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

Ustalone na podstawie specyfikacji; pozycje oznaczone ⚠ wymagają potwierdzenia na żywym API.

| Cecha | Konsekwencja |
|---|---|
| Parametry w ścieżce w stylu `/klucz/wartość/` | Własny builder ścieżek z kodowaniem wartości; walidacja typów zapobiega wstrzyknięciu segmentów (`/`, `..`) |
| Opcjonalne segmenty ścieżki (np. `date_from`, `stage` w liście rezerwacji; `id_room` w cenniku) | Builder usuwa pominięty segment razem z kluczem, a filtry spoza szablonu dopisuje jako `/klucz/wartość`. ⚠ Założenie do potwierdzenia na żywym API |
| Ciało `application/x-www-form-urlencoded` z tablicami (`days[]`, `rooms[]`, `kidsAge[]`) | Enkoder powtarzający klucz z `[]` |
| `pricemulti/index` i `pricemulti/batch` przyjmują JSON | Kodowanie wybierane per operacja |
| Odpowiedzi w kopercie `{ "messages": [...], "items": [...] }` | Jednolite rozpakowanie; `messages` przekazywane modelowi |
| Kody błędów 401, 403, 412 | 401 → odświeżenie tokenu i jedna powtórka; 403 → brak uprawnień lub funkcji w planie; 412 → błąd walidacji po stronie API |
| Format błędów (sprawdzone na żywym API, bez konta) | Zły token: 401 i `{"messages":["Unauthorized"],"items":[],"error":"Unauthorized"}`. Złe dane logowania: 400 i `{"error":"invalid_client","error_description":"..."}` |
| Daty jako znacznik czasu (`start_time`, `modify_date`) lub `YYYY-MM-DD` — zależnie od endpointu | Narzędzia przyjmują daty ISO i konwertują; ⚠ strefa czasowa znaczników |
| Paginacja w ścieżce (`page_size` maks. 5000, `page`) | Rozsądny domyślny rozmiar strony (np. 50), żeby nie zalewać kontekstu modelu |
| PDF rezerwacji to odpowiedź binarna | Zwracany jako zasób MCP (`resource` z `mimeType: application/pdf`) |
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
