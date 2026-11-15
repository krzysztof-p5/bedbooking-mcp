# Instalacja

Wersja 0.1.0 uruchamiana jest z lokalnej kopii repozytorium (publikacja w npm i paczka `.mcpb` — decyzja w M5).
Serwer działa w trybie **tylko do odczytu**: w tej wersji nie ma jeszcze żadnego narzędzia zapisu.

## Wymagania

- Node.js 22.12 lub nowszy (`node --version`)
- Konto BedBooking z dostępem do API (wymaga planu premium)
- Windows, macOS lub Linux. Na Linuksie z pulpitem poświadczenia trafiają do Secret Service (GNOME Keyring /
  KWallet / KeePassXC); bez niego — patrz [Linux bez pulpitu](#linux-bez-pulpitu). Magazyn poświadczeń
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

## Linux bez pulpitu

Na serwerze bez sesji graficznej, przez SSH, w kontenerze czy WSL zwykle nie ma Secret Service i `auth login`
kończy się komunikatem „the system credential store is unavailable". Wtedy poświadczenia trzymasz w pliku
`~/.config/bedbooking-mcp/.env` (lub `$XDG_CONFIG_HOME/bedbooking-mcp/.env`), który serwer czyta sam:

```sh
mkdir -p ~/.config/bedbooking-mcp
umask 077
read -rs -p 'Hasło BedBooking: ' P; echo
{
  echo 'BEDBOOKING_USERNAME=jan@example.com'
  printf 'BEDBOOKING_PASSWORD_SHA1=%s\n' "$(printf '%s' "$P" | sha1sum | cut -d' ' -f1)"
} > ~/.config/bedbooking-mcp/.env
unset P
chmod 600 ~/.config/bedbooking-mcp/.env
node dist/cli.js auth status    # „source: env file"
```

`read -s` nie pokazuje hasła ani nie zapisuje go w historii powłoki. W pliku jest tylko skrót SHA-1 —
`BEDBOOKING_PASSWORD` (hasło jawne) serwer odrzuca. Odmówi też startu, gdy plik może czytać ktoś poza Tobą
(`chmod 600`) albo zawiera nieznany klucz. Plik może zawierać także opcje serwera, np. `BEDBOOKING_GROUPS`
([ACCESS-MODES.md](ACCESS-MODES.md)); zmienne ustawione w środowisku procesu mają pierwszeństwo.

Plik w innym miejscu wskazujesz opcją `--config-file`, np. `"args": ["/opt/bedbooking-mcp/dist/cli.js",
"--config-file", "/home/jan/bedbooking.env"]` (także `node dist/cli.js auth status --config-file …`).
Szczegóły i uzasadnienie: [SECURITY.md](SECURITY.md#zapasowe-zmienne-środowiskowe-i-plik-env).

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
| „the system credential store is unavailable…” (Linux) | Brak Secret Service — [Linux bez pulpitu](#linux-bez-pulpitu) |
| „env file … can be read by other users” | `chmod 600` na pliku `.env` |
| HTTP 403 przy narzędziach cenników | Plan abonamentowy nie obejmuje tej funkcji |
| Klient nie widzi serwera | Sprawdź pełną ścieżkę do `dist/cli.js` i czy wykonano `npm run build`; logi serwera trafiają na stderr (w Claude Desktop: *Settings → Developer*, w Claude Code: `claude mcp list`) |
