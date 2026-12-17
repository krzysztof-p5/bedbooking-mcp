# Tryby pracy i kontrola dostępu

API BedBooking nie ma zakresów uprawnień — token daje pełny dostęp do konta. Ograniczenia realizuje serwer MCP.

## Poziomy dostępu operacji

Każda operacja API ma jeden poziom, przypisany ręcznie w [api/operation-policy.json](api/operation-policy.json):

| Poziom | Znaczenie | Przykłady | Liczba |
|---|---|---|---:|
| `read` | Nie zmienia danych | lista rezerwacji, wolne pokoje, cennik | 34 |
| `write` | Tworzy lub zmienia dane, da się odwrócić kolejną edycją | dodanie rezerwacji, zmiana cen | 27 |
| `destructive` | Usuwa dane lub nadpisuje je hurtowo | usunięcie rezerwacji lub pokoju, reset szablonów | 5 |
| `excluded` | Nigdy nie jest udostępniane | zmiana hasła, rejestracja konta | 8 |

Poziomu **nie wyprowadzamy z metody HTTP**: `POST /room/free` i `POST /notification/index/...` to odczyty,
a `POST /calendar/days/` nadpisuje cały zestaw dni i jest destrukcyjne.

## Konfiguracja

| Zmienna | Flaga CLI | Wartości | Domyślnie |
|---|---|---|---|
| `BEDBOOKING_MODE` | `--mode` | `read-only`, `read-write` | `read-only` |
| `BEDBOOKING_ALLOW_DESTRUCTIVE` | `--allow-destructive` | `true`, `false` | `false` |
| `BEDBOOKING_GROUPS` | `--groups` | lista grup po przecinku, opcjonalnie z sufiksem `:ro` / `:rw` | wszystkie grupy |
| `BEDBOOKING_DENY_TOOLS` | `--deny-tools` | lista nazw narzędzi po przecinku | brak |
| `BEDBOOKING_DRY_RUN` | `--dry-run` | `true`, `false` | `false` |

Flaga CLI ma pierwszeństwo przed zmienną środowiskową, a zmienna środowiskowa przed plikiem `.env`
(`--config-file <ścieżka>`, poza Windows domyślnie `~/.config/bedbooking-mcp/.env`; zasady pliku:
[SECURITY.md](SECURITY.md#zapasowe-zmienne-środowiskowe-i-plik-env)).

### Tryb

- **`read-only`** — tylko operacje `read`. Tryb domyślny: serwer uruchomiony bez konfiguracji niczego nie zmieni.
- **`read-write`** — `read` + `write`.
- **`read-write` + `ALLOW_DESTRUCTIVE=true`** — dodatkowo `destructive`. W trybie `read-only` ta opcja jest
  błędem konfiguracji (serwer nie startuje), żeby nie sugerować, że coś włącza.

### Grupy

`BEDBOOKING_GROUPS` to lista dozwolonych grup; pozostałe nie istnieją dla klienta. Sufiks ogranicza grupę
niezależnie od trybu globalnego:

```
BEDBOOKING_GROUPS=reservations,rooms,calendars        # tylko te trzy grupy
BEDBOOKING_GROUPS=reservations:rw,prices:ro,rooms:ro  # zapis tylko w rezerwacjach
```

Dostęp efektywny = **minimum** z trybu globalnego i sufiksu grupy. Sufiks `:rw` nie podnosi uprawnień ponad
tryb globalny — `reservations:rw` przy `BEDBOOKING_MODE=read-only` to błąd konfiguracji.

Dostępne grupy: `reservations`, `calendars`, `rooms`, `amenities`, `objects`, `prices`, `invoices`,
`notifications`, `templates`, `dictionaries`, `account`.

### Wykluczanie pojedynczych narzędzi

`BEDBOOKING_DENY_TOOLS=bedbooking_rooms_delete,bedbooking_prices_set_batch` usuwa wskazane narzędzia po
zastosowaniu trybu i grup. Jest tylko lista odmów — nie ma sposobu, by pojedynczym wpisem dodać narzędzie
ponad to, na co pozwalają tryb i grupy.

## Algorytm decyzji

Dla każdej operacji z katalogu:

1. `excluded` → odrzuć (takie operacje w ogóle nie trafiają do kodu serwera).
2. Grupa spoza `BEDBOOKING_GROUPS` → odrzuć.
3. Narzędzie na liście `BEDBOOKING_DENY_TOOLS` → odrzuć.
4. Wyznacz limit: `read-only` → `read`; `read-write` → `write`; z `ALLOW_DESTRUCTIVE` → `destructive`.
   Sufiks `:ro` grupy obniża limit do `read`.
5. Poziom operacji ≤ limit → zezwól, w przeciwnym razie odrzuć.

Kolejność poziomów: `read` < `write` < `destructive`.

## Egzekwowanie — dwie warstwy

1. **Rejestracja narzędzi.** Odrzucone operacje nie są rejestrowane, więc nie ma ich w `tools/list` i model
   nie wie o ich istnieniu.
2. **Strażnik przed żądaniem HTTP.** Klient API przyjmuje wyłącznie klucz operacji z katalogu i przed
   wysłaniem ponownie pyta politykę. Nie istnieje publiczna funkcja „wyślij dowolne żądanie".

Druga warstwa powoduje, że błąd w rejestracji nie wystarczy do wykonania zapisu w trybie read-only.

## Informacja dla klienta

- Każde narzędzie ma adnotacje MCP: `readOnlyHint` dla `read`, `destructiveHint` dla `destructive`.
  Klienci (w tym Claude) używają ich do decyzji o pytaniu użytkownika o zgodę.
- Narzędzie `bedbooking_server_info` jest dostępne zawsze i zwraca: wersję, tryb, aktywne grupy, liczbę
  narzędzi, stan uwierzytelnienia. Nie zwraca loginu ani niczego z poświadczeń.
- Błędy konfiguracji (nieznana grupa, tryb, nazwa narzędzia) zatrzymują start serwera z czytelnym komunikatem.

## Przykłady

Przykłady zakładają publikację w npm (decyzja w M5). Przy instalacji z repozytorium ([INSTALL_PL.md](INSTALL_PL.md))
zamiast `"command": "npx", "args": ["bedbooking-mcp", …]` wpisz `"command": "node", "args": ["<pełna ścieżka>/dist/cli.js", …]`.

Podgląd dla recepcji — nic nie da się zmienić:

```json
{ "mcpServers": { "bedbooking": { "command": "npx", "args": ["bedbooking-mcp"] } } }
```

Obsługa rezerwacji bez dostępu do cen i ustawień:

```json
{
  "mcpServers": {
    "bedbooking": {
      "command": "npx",
      "args": ["bedbooking-mcp", "--mode", "read-write", "--groups", "reservations,rooms:ro,calendars:ro,dictionaries:ro"]
    }
  }
}
```

Pełny dostęp właściciela:

```json
{
  "mcpServers": {
    "bedbooking": {
      "command": "npx",
      "args": ["bedbooking-mcp", "--mode", "read-write", "--allow-destructive"]
    }
  }
}
```

W żadnym z przykładów nie ma loginu ani hasła — pochodzą z magazynu systemowego, a tam, gdzie go nie ma,
z pliku `.env` ([SECURITY.md](SECURITY.md)).

## Tryb „na sucho"

`BEDBOOKING_DRY_RUN=true` (flaga `--dry-run`): narzędzia `write` i `destructive` są widoczne zgodnie z trybem
i grupami, ale zamiast wysłać żądanie zwracają jego opis — metodę, ścieżkę i ciało — z wyraźnym oznaczeniem,
że nic nie zostało zmienione. Odczyty działają normalnie.

Tryb służy do sprawdzenia, co asystent zrobiłby na koncie, bez ryzyka dla prawdziwych danych. Jest wymagany
przed pierwszym narzędziem zapisu, bo projekt nie ma konta testowego ([TESTING.md](TESTING.md)).
Blokada działa w strażniku klienta HTTP, czyli w tym samym miejscu co kontrola polityki.

Szczegóły działania:

- Najpierw polityka, potem blokada: tryb „na sucho" niczego nie odblokowuje. Narzędzie zapisu w trybie
  `read-only` dalej jest odrzucane, a błędne argumenty (np. wartość zmieniająca ścieżkę) dają ten sam błąd
  co przy prawdziwym wywołaniu.
- Przy zablokowanym żądaniu nie ma żadnego ruchu sieciowego — także logowania po token. Podgląd działa więc
  nawet bez skonfigurowanych poświadczeń.
- Wynik narzędzia ma pola `dry_run: true`, `notice` (że nic nie wysłano), `tool`, `access` i `request`:
  `method`, pełny `url` z parametrami zapytania, `contentType` i `body` — pola formularza dokładnie tak, jak
  zostałyby zakodowane (tablice pod kluczem `nazwa[]`), albo wysyłany JSON.
- Opis każdego narzędzia `write` / `destructive` zaczyna się wtedy od „[Dry-run mode: …]", żeby model już przed
  wywołaniem wiedział, że to podgląd, i nie zgłaszał użytkownikowi wykonania zmiany.
- Do logu trafia tylko klucz operacji z dopiskiem `not sent (dry run)`, bez ciała żądania.

## Rozszerzenia po v1

- Lista dozwolonych kalendarzy/obiektów (`BEDBOOKING_CALENDARS`) dla kont z wieloma obiektami.
