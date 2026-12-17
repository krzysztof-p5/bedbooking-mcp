# Instalacja lokalna

[English](INSTALL.md) | **Polski** · [README](../README_PL.md)

Ta instrukcja opisuje tryb lokalny: serwer uruchamia klient MCP na Twoim komputerze (Claude Desktop, Claude Code).
Wersja 0.2.0 uruchamiana jest z lokalnej kopii repozytorium; pakietu nie ma jeszcze w npm (`npx bedbooking-mcp`).
Domyślnie serwer działa w trybie **tylko do odczytu**; zapis i usuwanie włącza się jawnie
([Zapis i usuwanie](#zapis-i-usuwanie)).

claude.ai w przeglądarce i na telefonie oraz ChatGPT nie uruchamiają serwerów lokalnych — potrzebują serwera
zdalnego (jeden serwer dla wszystkich urządzeń, z logowaniem kontem BedBooking): [DEPLOY_PL.md](DEPLOY_PL.md).

## Wymagania

- Node.js 22.12 lub nowszy (`node --version`)
- Konto BedBooking z dostępem do API (wymaga planu premium)
- Windows, macOS lub Linux — różnice opisuje [Uwagi dla systemów](#uwagi-dla-systemów). Całość sprawdzono
  dotąd tylko na Windows; macOS i Linux są obsługiwane, ale niezweryfikowane na żywo.

## 1. Pobranie i zbudowanie

```sh
git clone https://github.com/krzysztof-p5/bedbooking-mcp.git
cd bedbooking-mcp
git checkout v0.2.0
npm ci
npm run build
```

Polecenia działają tak samo w PowerShell, Terminalu macOS i powłoce Linuksa. Ścieżkę do `dist/cli.js` w tym
katalogu podajesz niżej w konfiguracji klienta — zawsze **pełną** ścieżkę, np.
`C:\Users\jan\bedbooking-mcp\dist\cli.js`, `/Users/jan/bedbooking-mcp/dist/cli.js` lub
`/home/jan/bedbooking-mcp/dist/cli.js`.

## 2. Zapisanie danych logowania

```sh
node dist/cli.js auth login     # pyta o login i hasło BedBooking
node dist/cli.js auth status    # sprawdza, czy poświadczenia są zapisane
```

Login i skrót SHA-1 hasła trafiają do systemowego magazynu poświadczeń (Windows Credential Manager, macOS
Keychain, na Linuksie Secret Service). Nie wpisuj ich do pliku konfiguracyjnego klienta MCP. Szczegóły:
[SECURITY.md](SECURITY.md). Gdy systemowego magazynu nie ma (Linux bez pulpitu, kontener), `auth login` zgłosi
błąd od razu, zanim zapyta o hasło — wtedy [Linux bez pulpitu](#linux-bez-pulpitu).

`auth logout` usuwa zapisane poświadczenia.

## 3a. Claude Desktop

Otwórz plik konfiguracyjny (w aplikacji: *Settings → Developer → Edit Config*):

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

(Claude Desktop nie ma oficjalnej wersji na Linuksa — tam użyj Claude Code.) Dodaj serwer:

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

W JSON-ie ukośnik wsteczny trzeba podwoić (`C:\\Users\\…`); na macOS ścieżka wygląda zwyczajnie
(`"/Users/jan/bedbooking-mcp/dist/cli.js"`), a w `"command"` warto podać **pełną ścieżkę do node** — patrz
[macOS](#macos). Uruchom Claude Desktop ponownie. Narzędzia `bedbooking_*` pojawią się na liście narzędzi.

## 3b. Claude Code

```sh
# macOS / Linux
claude mcp add bedbooking --scope user -- node /home/jan/bedbooking-mcp/dist/cli.js
# Windows (PowerShell)
claude mcp add bedbooking --scope user -- node C:\Users\jan\bedbooking-mcp\dist\cli.js

claude mcp list
```

`--scope user` udostępnia serwer we wszystkich projektach; bez tej opcji tylko w bieżącym katalogu.

## 4. Sprawdzenie

Poproś asystenta: *„Pokaż status serwera BedBooking”*. Narzędzie `bedbooking_server_info` pokaże wersję
(`0.2.0`), tryb (domyślnie `read-only`), włączone grupy i to, czy serwer jest zalogowany. Potem np.:
*„Jakie mam rezerwacje w przyszłym tygodniu?”*

## Uwagi dla systemów

### Windows

- Poświadczenia: Credential Manager (*Panel sterowania → Menedżer poświadczeń → Poświadczenia systemu Windows*,
  wpis `bedbooking-mcp`). Jest zawsze dostępny, więc plik `.env` nie jest potrzebny i nie ma domyślnej lokalizacji.
- `--config-file` działa, ale serwer nie sprawdza uprawnień pliku (Windows używa list ACL, nie trybów `chmod`)
  — trzymaj go w swoim profilu (`C:\Users\jan\…`), nie w folderze współdzielonym.
- Serwer uruchomiony w WSL to osobny Linux — patrz [Linux bez pulpitu](#linux-bez-pulpitu). Z Claude Desktop
  prościej uruchomić go bezpośrednio w Windows.

### macOS

- Poświadczenia: pęk kluczy (aplikacja *Dostęp do pęku kluczy*, wpis `bedbooking-mcp`). Jeśli macOS zapyta,
  czy `node` może użyć danych z pęku (np. po aktualizacji Node), wybierz *Zawsze pozwalaj*.
- **Claude Desktop nie widzi PATH z Terminala**, więc `node` zainstalowany przez Homebrew lub nvm może nie
  zostać znaleziony („spawn node ENOENT”). W `"command"` wpisz wynik `which node`, np. `"/opt/homebrew/bin/node"`
  albo `"/Users/jan/.nvm/versions/node/v22.12.0/bin/node"` (ścieżka nvm zmienia się z wersją Node).

### Linux z pulpitem

- Poświadczenia: Secret Service — GNOME Keyring, KWallet lub KeePassXC z włączoną integracją Secret Service.
  Keyring musi być odblokowany (zwykle dzieje się to przy logowaniu do pulpitu).
- Serwer wymaga Secret Service i nie korzysta z keyringu jądra: wpis znikałby po restarcie i nie byłby widoczny
  dla klienta uruchomionego w innej sesji.
- Po zalogowaniu na tę maszynę przez SSH keyring sesji graficznej zwykle nie jest dostępny — wtedy jak niżej.

### Linux bez pulpitu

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

## Zapis i usuwanie

Domyślnie serwer tylko czyta. Narzędzia zapisu (rezerwacje, ceny, pokoje, udogodnienia, obiekt, słowniki…)
włącza `--mode read-write`, a usuwanie i operacje nieodwracalne dodatkowo `--allow-destructive`, np.
`"args": ["…\\dist\\cli.js", "--mode", "read-write"]`. Konto BedBooking jest zwykle produkcyjne: zacznij od
`--dry-run`, który pokazuje żądanie zamiast je wysyłać. Szczegóły: [ACCESS-MODES.md](ACCESS-MODES.md).

## Ograniczanie zakresu

Serwer można zawęzić do wybranych grup narzędzi albo wyłączyć pojedyncze narzędzia — argumenty dopisuje się
po ścieżce do `cli.js`, np. `"args": ["…\\dist\\cli.js", "--groups", "reservations,rooms,calendars"]`.
Wszystkie opcje: [ACCESS-MODES.md](ACCESS-MODES.md) (przykłady z `npx bedbooking-mcp` odpowiadają
`node <ścieżka>/dist/cli.js`).

## Uruchamianie i zatrzymywanie

Serwera nie uruchamiasz ani nie zatrzymujesz ręcznie — robi to klient MCP. Serwer jest jego procesem potomnym
(każdy klient i każda sesja ma własną instancję), komunikuje się przez stdin/stdout i kończy się sam, gdy klient
zamknie połączenie. Dlatego nie ma polecenia w rodzaju `npm stop`: zabicie procesu klient odebrałby jako awarię
serwera.

| Klient | Ponowne uruchomienie serwera (np. po aktualizacji lub zmianie konfiguracji) |
|---|---|
| Claude Desktop | Zamknij aplikację całkowicie — samo zamknięcie okna zostawia ją w zasobniku systemowym (Windows: ikona przy zegarze → *Quit*; macOS: *Claude → Quit*, ⌘Q) — i uruchom ją ponownie |
| Claude Code | Polecenie `/mcp` w sesji (ponowne połączenie serwera) albo nowa sesja |

Działające instancje można sprawdzić tak:

```sh
# Windows (PowerShell)
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -match 'bedbooking-mcp' | Select-Object ProcessId, CommandLine
# macOS / Linux
pgrep -fl bedbooking-mcp
```

`Stop-Process -Id <pid>` / `kill <pid>` tylko awaryjnie, gdy klient się zawiesił.

## Aktualizacja

Najpierw **zamknij klientów MCP**, którzy używają serwera. Na Windows działająca instancja trzyma otwarty
natywny moduł magazynu poświadczeń (`node_modules\@napi-rs\keyring-win32-x64-msvc\*.node`) i `npm ci` przerwie
się błędem `EPERM`, zostawiając `node_modules` niekompletne (wtedy zamknij klienta i powtórz `npm ci`).

```sh
git fetch --tags
git checkout v<nowa wersja>
npm ci
npm run build
```

Następnie uruchom klienta MCP ponownie. Poświadczeń nie trzeba zapisywać ponownie.

## Problemy

| Objaw | Przyczyna i rozwiązanie |
|---|---|
| „BedBooking credentials are not configured. Run "bedbooking-mcp auth login"…” | Brak zapisanych poświadczeń — krok 2 (`bedbooking-mcp` w komunikatach to `node <ścieżka>/dist/cli.js`) |
| „BedBooking rejected the login or password…” | Złe dane logowania; serwer nie ponawia logowania, dopóki ich nie zmienisz (ochrona przed blokadą konta). Uruchom `auth login` ponownie |
| „the system credential store is unavailable…” (Linux) | Brak Secret Service — [Linux bez pulpitu](#linux-bez-pulpitu) |
| „env file … can be read by other users” | `chmod 600` na pliku `.env` |
| HTTP 403 przy narzędziach cenników | Plan abonamentowy nie obejmuje tej funkcji |
| „spawn node ENOENT” (macOS) | Claude Desktop nie znalazł `node` — pełna ścieżka w `"command"`, patrz [macOS](#macos) |
| `npm ci` kończy się `EPERM … keyring….node` (Windows) | Serwer wciąż działa w kliencie MCP — zamknij klienta i powtórz `npm ci`, patrz [Aktualizacja](#aktualizacja) |
| Klient nie widzi serwera | Sprawdź pełną ścieżkę do `dist/cli.js` i czy wykonano `npm run build`; logi serwera trafiają na stderr (w Claude Desktop: *Settings → Developer*, w Claude Code: `claude mcp list`) |
