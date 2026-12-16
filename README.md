# bedbooking-mcp

Serwer [MCP](https://modelcontextprotocol.io) udostępniający asystentom AI (m.in. Claude Desktop i Claude Code)
[API BedBooking](https://api.bed-booking.com/docs/) — rezerwacje, kalendarze, pokoje, cenniki, faktury.

> **Status: wersja 0.2.0 — odczyt i zapis.** Działa wszystkich 59 narzędzi z zakresu: 34 odczytu (rezerwacje, pokoje,
> kalendarze, cenniki, obiekty, faktury, słowniki i inne), 21 zapisu (`--mode read-write`) i 4 destrukcyjne
> (`--allow-destructive`); domyślnie serwer tylko czyta.
> Instalacja: [docs/INSTALL.md](docs/INSTALL.md). Zmiany: [CHANGELOG.md](CHANGELOG.md). Zakres i postęp:
> [docs/ROADMAP.md](docs/ROADMAP.md) oraz [docs/API-CATALOG.md](docs/API-CATALOG.md).

## Założenia w skrócie

- **Dane logowania poza konfiguracją** — login i skrót hasła trzymane w systemowym magazynie poświadczeń
  (Windows Credential Manager / macOS Keychain / Secret Service), nigdy w pliku konfiguracyjnym klienta MCP.
  Na Linuksie bez pulpitu — w pliku `~/.config/bedbooking-mcp/.env` z uprawnieniami `600` (tylko skrót hasła).
- **Domyślnie tylko odczyt** — zapis i operacje destrukcyjne trzeba włączyć jawnie.
- **Ograniczanie do grup** — serwer można zawęzić np. do samych rezerwacji i pokoi.
- **Model nigdy nie widzi poświadczeń** i nie ma narzędzi do zmiany hasła ani konta.

## Dokumentacja

| Dokument | Zawartość |
|---|---|
| [docs/INSTALL.md](docs/INSTALL.md) | Instalacja i konfiguracja w Claude Desktop i Claude Code |
| [docs/REMOTE.md](docs/REMOTE.md) | Dostęp zdalny: serwer HTTP z logowaniem kontem BedBooking (OAuth 2.1) dla wszystkich urządzeń |
| [docs/SCOPE.md](docs/SCOPE.md) | Cel, zakres v1, co jest poza zakresem |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stos technologiczny, warstwy, specyfika API |
| [docs/SECURITY.md](docs/SECURITY.md) | Przechowywanie loginu i hasła, model zagrożeń |
| [docs/ACCESS-MODES.md](docs/ACCESS-MODES.md) | Tryby read-only / read-write, grupy, konfiguracja |
| [docs/TESTING.md](docs/TESTING.md) | Strategia testów |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Kamienie milowe i postęp prac |
| [docs/API-CATALOG.md](docs/API-CATALOG.md) | Każda operacja API: narzędzie, poziom dostępu, status (generowany) |

## Praca z repozytorium

Wymagany Node.js 22.12+.

```sh
npm install
npm test               # testy
npm run test:live      # testy na żywym API, tylko odczyt (po `auth login`; nie w CI) — docs/TESTING.md
npm run check          # lint, formatowanie, typy, testy, katalog, build — to samo co CI
npm run build          # kompilacja do dist/
node dist/cli.js --help
npm run catalog        # regeneracja docs/API-CATALOG.md po zmianie docs/api/operation-policy.json
npm run spec:fetch     # lokalna kopia specyfikacji API dostawcy (ignorowana przez git)
npm run catalog:check  # weryfikacja polityki i aktualności katalogu
```

## Licencja

Kod projektu jest udostępniony na licencji [MIT](LICENSE).

- To **nieoficjalny** projekt, niezwiązany z BedBooking ani przez nich nie wspierany. Nazwa „BedBooking"
  służy wyłącznie do wskazania API, z którym serwer współpracuje.
- Specyfikacja API należy do dostawcy i nie jest częścią repozytorium (`npm run spec:fetch` pobiera ją lokalnie).
  `docs/api/operations-index.json` zawiera tylko listę operacji (metoda, ścieżka, krótki opis) potrzebną do
  współpracy z API.
- Zależności mają własne licencje (MIT, ISC, BSD) — patrz `node_modules/*/LICENSE`.
