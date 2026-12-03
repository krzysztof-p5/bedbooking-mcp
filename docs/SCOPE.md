# Zakres projektu

## Cel

Umożliwić właścicielowi lub pracownikowi obiektu noclegowego obsługę konta BedBooking z poziomu asystenta AI:
„jakie mam przyjazdy w ten weekend?", „czy apartament 3 jest wolny 12–15 lipca i ile kosztuje?",
„dodaj rezerwację dla…", „podnieś ceny w sierpniu o 10%".

Odbiorcy: Claude Desktop, Claude Code oraz dowolny inny klient zgodny z MCP.

## Źródło API

- Dokumentacja: <https://api.bed-booking.com/docs/> (Swagger 2.0, wersja API 2.1.0)
- Specyfikacja należy do dostawcy i nie jest w repozytorium: `npm run spec:fetch` pobiera ją lokalnie do
  `docs/api/swagger.json`. W repozytorium jest tylko lista operacji: [api/operations-index.json](api/operations-index.json)
- API ma **75 operacji**; pełna lista z klasyfikacją: [API-CATALOG.md](API-CATALOG.md)

## W zakresie v1

| Obszar | Opis |
|---|---|
| Narzędzia MCP | 63 operacje w 11 grupach: 34 odczytu, 24 zapisu, 5 destrukcyjnych |
| Poświadczenia | Bezpieczne przechowywanie loginu i hasła, CLI do logowania — [SECURITY.md](SECURITY.md) |
| Tryby pracy | read-only (domyślny), read-write, osobna zgoda na operacje destrukcyjne, ograniczenie do grup — [ACCESS-MODES.md](ACCESS-MODES.md) |
| Transport | stdio (uruchamianie lokalne przez klienta MCP) |
| Platformy | Windows, macOS, Linux; Node.js 22.12+ |
| Jakość | Testy jednostkowe, kontraktowe i integracyjne MCP, CI — [TESTING.md](TESTING.md) |

Grupy narzędzi: `reservations`, `calendars`, `rooms`, `amenities`, `objects`, `prices`, `invoices`,
`notifications`, `templates`, `dictionaries`, `account`.

## Poza zakresem v1

| Co | Dlaczego |
|---|---|
| Rejestracja konta, reset i zmiana hasła, zmiana e-maila | Operacje na tożsamości konta — nigdy przez asystenta. Blokada jest wymuszona testem. |
| Upload i usuwanie logo obiektu | Wymaga przesyłania plików (multipart); mała wartość |
| `misc/info` | Endpoint techniczny aplikacji Android |
| `POST reservation/update` | Duplikat `PUT reservation/index`, który zastępuje cały rekord i czyści pominięte pola (sprawdzone 2026-11-16); edycja tylko przez `PUT` |
| Tworzenie kalendarza (`POST calendar/index/`) | Decyzja właściciela (2026-11-19): brak potrzeby drugiego kalendarza; pola nieopisane w specyfikacji, a kalendarza nie da się usunąć przez API |
| Transport HTTP (zdalny serwer MCP) | Wymaga własnego uwierzytelniania klientów i hostingu sekretów; do rozważenia po v1 |
| Obsługa wielu kont jednocześnie | v1 obsługuje jedno konto na proces; profile poświadczeń są przewidziane w formacie magazynu |
| Buforowanie danych na dysku | Dane gości to dane osobowe — nie utrwalamy ich lokalnie |

## Kryteria ukończenia v1

1. Wszystkie operacje z katalogu mają status `implemented` albo `excluded` z uzasadnieniem.
2. Serwer uruchomiony bez żadnej konfiguracji trybu udostępnia wyłącznie narzędzia odczytu.
3. Hasło nie występuje w żadnym pliku, logu, argumencie procesu ani wyniku narzędzia.
4. Testy przechodzą w CI na Windows i Linux; odczyty zweryfikowane ręcznie na prawdziwym koncie.
   Konta testowego nie ma — zapisy weryfikujemy według protokołu z [TESTING.md](TESTING.md#praca-na-koncie-produkcyjnym).
5. Instrukcja instalacji dla Claude Desktop i Claude Code.

## Otwarte pytania

Zebrane w [ROADMAP.md](ROADMAP.md#otwarte-pytania).
