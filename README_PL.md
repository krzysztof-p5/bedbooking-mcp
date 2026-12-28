# BedBooking-mcp

[![CI](https://github.com/krzysztof-p5/bedbooking-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/krzysztof-p5/bedbooking-mcp/actions/workflows/ci.yml)
[![Licencja: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.md) | **Polski**

Serwer [MCP](https://modelcontextprotocol.io) udostępniający asystentom AI (Claude, ChatGPT i innym klientom MCP)
[API BedBooking](https://api.bed-booking.com/docs/): rezerwacje, kalendarze, pokoje, cenniki, faktury i więcej.
Pytasz zwykłym językiem, np. *„Które pokoje są wolne w przyszły weekend?”* albo *„Pokaż jutrzejsze przyjazdy”*.

> **Projekt nieoficjalny.** Niezwiązany z BedBooking ani przez nich nie wspierany. Nazwa „BedBooking” służy
> wyłącznie do wskazania API, z którym serwer współpracuje.

## Możliwości

- **59 narzędzi**: 34 odczytu, 21 zapisu i 4 destrukcyjne — rezerwacje, pokoje, kalendarze, ceny, obiekty,
  faktury, powiadomienia, szablony i słowniki ([pełna lista](docs/API-CATALOG.md)).
- **Domyślnie tylko odczyt.** Zapis wymaga `--mode read-write`, usuwanie dodatkowo `--allow-destructive`.
  `--dry-run` pokazuje żądanie zapisu zamiast je wysyłać.
- **Zawężanie zakresu**: serwer można ograniczyć do wybranych grup narzędzi (np. tylko rezerwacje i pokoje) albo
  wyłączyć pojedyncze narzędzia.
- **Model nigdy nie widzi poświadczeń.** Lokalnie są w systemowym magazynie poświadczeń (Windows Credential
  Manager, macOS Keychain, Secret Service); nie ma narzędzi do haseł ani ustawień konta.
- **Dwa sposoby uruchomienia:**
  - **lokalnie** (stdio): serwer uruchamia klient MCP na Twoim komputerze (Claude Desktop, Claude Code);
  - **zdalnie** (Streamable HTTP + OAuth 2.1): jeden własny serwer dla wszystkich urządzeń, także claude.ai
    w przeglądarce i na telefonie oraz ChatGPT. Logujesz się loginem BedBooking, opcjonalnie z kodem z aplikacji
    uwierzytelniającej.

## Wymagania

- Node.js 22.12 lub nowszy (albo Docker dla serwera zdalnego)
- Konto BedBooking z dostępem do API (plan premium)

## Jak zacząć

| Chcę… | Instrukcja |
|---|---|
| Używać go na swoim komputerze z Claude Desktop lub Claude Code | [docs/INSTALL_PL.md](docs/INSTALL_PL.md) |
| Postawić własny serwer i połączyć claude.ai (przeglądarka, Desktop, telefon), Claude Code lub ChatGPT | [docs/DEPLOY_PL.md](docs/DEPLOY_PL.md) |

Aktualne wydanie to **[v0.3.0](https://github.com/krzysztof-p5/bedbooking-mcp/releases/latest)** ([wszystkie wydania](https://github.com/krzysztof-p5/bedbooking-mcp/releases),
[zmiany](CHANGELOG.md)). Instalacja lokalna w skrócie:

```sh
git clone --branch v0.3.0 https://github.com/krzysztof-p5/bedbooking-mcp.git
cd bedbooking-mcp
npm ci && npm run build
node dist/cli.js auth login          # pyta o login i hasło BedBooking
claude mcp add bedbooking --scope user -- node "$(pwd)/dist/cli.js"
```

Potem zapytaj: *„Pokaż status serwera BedBooking”*.

> **Dane produkcyjne.** Konto BedBooking zwykle zawiera prawdziwe rezerwacje i dane gości. Zacznij od trybu
> tylko do odczytu, a po włączeniu zapisu najpierw użyj `--dry-run`. Dane gości odczytane przez asystenta trafiają
> do dostawcy AI.

## Co obsługują klienci

| Klient | Lokalnie (stdio) | Serwer zdalny |
|---|---|---|
| Claude Desktop | tak | tak (własny konektor) |
| claude.ai w przeglądarce | nie | tak |
| Aplikacje mobilne Claude | nie | tak, konektory dodane w przeglądarce lub Claude Desktop |
| Claude Code | tak | tak |
| ChatGPT | nie | plany Business i Enterprise/Edu, tylko w przeglądarce (patrz [DEPLOY_PL.md](docs/DEPLOY_PL.md#chatgpt)) |

## Dokumentacja

Instrukcje dla użytkownika (po polsku; wersje angielskie bez `_PL` w nazwie):

| Dokument | Zawartość |
|---|---|
| [docs/INSTALL_PL.md](docs/INSTALL_PL.md) | Instalacja lokalna, Claude Desktop i Claude Code, opcje dostępu, problemy |
| [docs/DEPLOY_PL.md](docs/DEPLOY_PL.md) | Serwer zdalny: Docker lub systemd, reverse proxy, Cloudflare, łączenie Claude i ChatGPT |
| [CHANGELOG.md](CHANGELOG.md) | Zmiany między wersjami |

Dokumenty projektowe:

| Dokument | Zawartość |
|---|---|
| [docs/REMOTE.md](docs/REMOTE.md) | Projekt dostępu zdalnego: OAuth 2.1, tokeny, ochrona logowania, model zagrożeń |
| [docs/SECURITY.md](docs/SECURITY.md) | Przechowywanie loginu i hasła, model zagrożeń |
| [docs/ACCESS-MODES.md](docs/ACCESS-MODES.md) | Poziomy dostępu, tryby, grupy, egzekwowanie |
| [docs/SCOPE.md](docs/SCOPE.md) | Cel i zakres |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stos technologiczny, warstwy, specyfika API |
| [docs/TESTING.md](docs/TESTING.md) | Strategia testów |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Kamienie milowe i postęp prac |
| [docs/RELEASE.md](docs/RELEASE.md) | Publikacja wydania w npm i w rejestrze MCP |
| [docs/API-CATALOG.md](docs/API-CATALOG.md) | Każda operacja API: narzędzie, poziom dostępu, status (generowany) |

## Stan

Wersja 0.3.0. Tryb lokalny jest w codziennym użyciu; serwer zdalny (`serve`) sprawdzono z claude.ai przez
tymczasowy tunel. Całość sprawdzono na Windows; macOS i Linux są obsługiwane, ale mniej przetestowane. Pakietu nie
ma jeszcze w npm — instaluj z tagu wydania, jak w instrukcjach.

## Praca z repozytorium

```sh
npm ci
npm test               # testy jednostkowe (nigdy nie łączą się z prawdziwym API)
npm run test:live      # testy na żywym API, tylko odczyt, po `auth login` (nie w CI)
npm run check          # lint, formatowanie, typy, testy, katalog, build — to samo co CI
npm run build          # kompilacja do dist/
npm run catalog        # regeneracja docs/API-CATALOG.md po zmianie docs/api/operation-policy.json
npm run spec:fetch     # lokalna kopia specyfikacji API dostawcy (ignorowana przez git)
```

Zmiany są mile widziane. Każda zmiana zachowania wymaga testu, który wykryłby jej zepsucie
([docs/TESTING.md](docs/TESTING.md)). Problemy bezpieczeństwa zgłaszaj prywatnie przez
[GitHub security advisories](https://github.com/krzysztof-p5/bedbooking-mcp/security/advisories/new), nie
w publicznych zgłoszeniach.

## Licencja

Kod projektu jest udostępniony na licencji [MIT](LICENSE).

- Specyfikacja API należy do dostawcy i nie jest częścią repozytorium (`npm run spec:fetch` pobiera ją lokalnie).
  `docs/api/operations-index.json` zawiera tylko listę operacji (metoda, ścieżka, krótki opis) potrzebną do
  współpracy z API.
- Zależności mają własne licencje (MIT, ISC, BSD) — patrz `node_modules/*/LICENSE`.
