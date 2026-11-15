# Instalacja

Wersja 0.1.0 uruchamiana jest z lokalnej kopii repozytorium (publikacja w npm i paczka `.mcpb` — decyzja w M5).
Serwer działa w trybie **tylko do odczytu**: w tej wersji nie ma jeszcze żadnego narzędzia zapisu.

## Wymagania

- Node.js 22.12 lub nowszy (`node --version`)
- Konto BedBooking z dostępem do API (wymaga planu premium)
- Windows lub macOS; Linux z działającym Secret Service (GNOME Keyring / KWallet). Magazyn poświadczeń
  sprawdzono dotąd tylko na Windows.

## 1. Pobranie i zbudowanie

```sh
git clone https://github.com/krzysztof-p5/bedbooking-mcp.git
cd bedbooking-mcp
git checkout v0.1.0
npm ci
npm run build
```

Ścieżkę do `dist/cli.js` w tym katalogu podajesz niżej w konfiguracji klienta — zawsze **pełną** ścieżkę,
np. `C:\\Users\\jan\\bedbooking-mcp\\dist\\cli.js` lub `/Users/jan/bedbooking-mcp/dist/cli.js`.

## 2. Zapisanie danych logowania

```sh
node dist/cli.js auth login     # pyta o login i hasło BedBooking
node dist/cli.js auth status    # sprawdza, czy poświadczenia są zapisane
```

Login i skrót SHA-1 hasła trafiają do systemowego magazynu poświadczeń (Windows Credential Manager, macOS
Keychain, Secret Service). Nie wpisuj ich do pliku konfiguracyjnego klienta MCP. Szczegóły: [SECURITY.md](SECURITY.md).

`auth logout` usuwa zapisane poświadczenia.

## 3a. Claude Desktop

Otwórz plik konfiguracyjny (w aplikacji: *Settings → Developer → Edit Config*):

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

i dodaj serwer:

```json
{
  "mcpServers": {
    "bedbooking": {
      "command": "node",
      "args": ["C:\\Users\\jan\\bedbooking-mcp\\dist\\cli.js"]
    }
  }
}
```

Uruchom Claude Desktop ponownie. Narzędzia `bedbooking_*` pojawią się na liście narzędzi.

## 3b. Claude Code

```sh
claude mcp add bedbooking --scope user -- node /Users/jan/bedbooking-mcp/dist/cli.js
claude mcp list
```

`--scope user` udostępnia serwer we wszystkich projektach; bez tej opcji tylko w bieżącym katalogu.

## 4. Sprawdzenie

Poproś asystenta: *„Pokaż status serwera BedBooking”*. Narzędzie `bedbooking_server_info` pokaże wersję
(`0.1.0`), tryb (`read-only`), włączone grupy i to, czy serwer jest zalogowany. Potem np.:
*„Jakie mam rezerwacje w przyszłym tygodniu?”*

## Ograniczanie zakresu

Serwer można zawęzić do wybranych grup narzędzi albo wyłączyć pojedyncze narzędzia — argumenty dopisuje się
po ścieżce do `cli.js`, np. `"args": ["…\\dist\\cli.js", "--groups", "reservations,rooms,calendars"]`.
Wszystkie opcje: [ACCESS-MODES.md](ACCESS-MODES.md) (przykłady z `npx bedbooking-mcp` odpowiadają
`node <ścieżka>/dist/cli.js`).

## Aktualizacja

```sh
git fetch --tags
git checkout v<nowa wersja>
npm ci
npm run build
```

Następnie uruchom ponownie klienta MCP. Poświadczeń nie trzeba zapisywać ponownie.

## Problemy

| Objaw | Przyczyna i rozwiązanie |
|---|---|
| „BedBooking credentials are not configured. Run "bedbooking-mcp auth login"…” | Brak zapisanych poświadczeń — krok 2 (`bedbooking-mcp` w komunikatach to `node <ścieżka>/dist/cli.js`) |
| „BedBooking rejected the login or password…” | Złe dane logowania; serwer nie ponawia logowania, dopóki ich nie zmienisz (ochrona przed blokadą konta). Uruchom `auth login` ponownie |
| HTTP 403 przy narzędziach cenników | Plan abonamentowy nie obejmuje tej funkcji |
| Klient nie widzi serwera | Sprawdź pełną ścieżkę do `dist/cli.js` i czy wykonano `npm run build`; logi serwera trafiają na stderr (w Claude Desktop: *Settings → Developer*, w Claude Code: `claude mcp list`) |
