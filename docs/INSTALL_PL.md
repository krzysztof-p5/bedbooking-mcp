# Instalacja lokalna

[English](INSTALL.md) | **Polski** · [README](../README_PL.md)

Ta instrukcja opisuje tryb lokalny: serwer uruchamia klient MCP na Twoim komputerze (Claude Desktop, Claude Code)
z pakietu npm [`bedbooking-mcp`](https://www.npmjs.com/package/bedbooking-mcp) przez `npx` — niczego nie trzeba
ręcznie pobierać ani budować. Domyślnie serwer działa w trybie **tylko do odczytu**; zapis i usuwanie włącza się jawnie
([Zapis i usuwanie](#zapis-i-usuwanie)).

claude.ai w przeglądarce i na telefonie oraz ChatGPT nie uruchamiają serwerów lokalnych — potrzebują serwera
zdalnego (jeden serwer dla wszystkich urządzeń, z logowaniem kontem BedBooking): [DEPLOY_PL.md](DEPLOY_PL.md).

## Wymagania

- Node.js 22.12 lub nowszy (`node --version`)
- Konto BedBooking z dostępem do API (wymaga planu premium)
- Windows, macOS lub Linux — różnice opisuje [Uwagi dla systemów](#uwagi-dla-systemów). Całość sprawdzono
  dotąd tylko na Windows; macOS i Linux są obsługiwane, ale niezweryfikowane na żywo.

## 1. Zapisanie danych logowania

```sh
npx -y bedbooking-mcp@1.0.0 auth login     # pyta o login i hasło BedBooking
npx -y bedbooking-mcp@1.0.0 auth status    # sprawdza, czy poświadczenia są zapisane
```

Polecenia działają tak samo w PowerShell, Terminalu macOS i powłoce Linuksa. Pierwsze pobiera pakiet do pamięci
podręcznej npm; kolejne uruchomienia korzystają z tej kopii. Wersja jest przypięta celowo: klient uruchamia dokładnie
tę wersję, którą wybrałeś, a o aktualizacji decydujesz Ty ([Aktualizacja](#aktualizacja)). Najnowsza wersja jest na
stronie [Releases](https://github.com/krzysztof-p5/bedbooking-mcp/releases).

Login i skrót SHA-1 hasła trafiają do systemowego magazynu poświadczeń (Windows Credential Manager, macOS
Keychain, na Linuksie Secret Service). Nie wpisuj ich do pliku konfiguracyjnego klienta MCP. Szczegóły:
[SECURITY.md](SECURITY.md). Gdy systemowego magazynu nie ma (Linux bez pulpitu, kontener), `auth login` zgłosi
błąd od razu, zanim zapyta o hasło — wtedy [Linux bez pulpitu](#linux-bez-pulpitu).

`auth logout` usuwa zapisane poświadczenia.

## 2a. Claude Desktop

Otwórz plik konfiguracyjny (w aplikacji: *Settings → Developer → Edit Config*):

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

(Claude Desktop nie ma oficjalnej wersji na Linuksa — tam użyj Claude Code.) Dodaj serwer:

```json
{
  "mcpServers": {
    "bedbooking": {
      "command": "npx",
      "args": ["-y", "bedbooking-mcp@1.0.0"]
    }
  }
}
```

Na macOS Claude Desktop nie widzi PATH z Terminala, więc w `"command"` wpisz pełną ścieżkę do `npx` — patrz
[macOS](#macos). Uruchom Claude Desktop ponownie. Narzędzia `bedbooking_*` pojawią się na liście narzędzi.

## 2b. Claude Code

```sh
# macOS / Linux
claude mcp add bedbooking --scope user -- npx -y bedbooking-mcp@1.0.0
# Windows (PowerShell): npx to plik wsadowy, więc uruchamia go cmd
claude mcp add bedbooking --scope user -- cmd /c npx -y bedbooking-mcp@1.0.0

claude mcp list
```

`--scope user` udostępnia serwer we wszystkich projektach; bez tej opcji tylko w bieżącym katalogu.

## 3. Sprawdzenie

Poproś asystenta: *„Pokaż status serwera BedBooking”*. Narzędzie `bedbooking_server_info` pokaże wersję,
tryb (domyślnie `read-only`), włączone grupy i to, czy serwer jest zalogowany. Potem np.:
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
- **Claude Desktop nie widzi PATH z Terminala**, więc `npx` zainstalowany przez Homebrew lub nvm może nie
  zostać znaleziony („spawn npx ENOENT”). W `"command"` wpisz wynik `which npx`, np. `"/opt/homebrew/bin/npx"`.
  Przy nvm `npx` potrzebuje też `node` w PATH, więc dodaj go do środowiska serwera (ścieżka nvm zmienia się
  z wersją Node):

  ```json
  "bedbooking": {
    "command": "/Users/jan/.nvm/versions/node/v22.12.0/bin/npx",
    "args": ["-y", "bedbooking-mcp@1.0.0"],
    "env": { "PATH": "/Users/jan/.nvm/versions/node/v22.12.0/bin:/usr/bin:/bin" }
  }
  ```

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
npx -y bedbooking-mcp@1.0.0 auth status    # „source: env file"
```

`read -s` nie pokazuje hasła ani nie zapisuje go w historii powłoki. W pliku jest tylko skrót SHA-1 —
`BEDBOOKING_PASSWORD` (hasło jawne) serwer odrzuca. Odmówi też startu, gdy plik może czytać ktoś poza Tobą
(`chmod 600`) albo zawiera nieznany klucz. Plik może zawierać także opcje serwera, np. `BEDBOOKING_GROUPS`
([ACCESS-MODES.md](ACCESS-MODES.md)); zmienne ustawione w środowisku procesu mają pierwszeństwo.

Plik w innym miejscu wskazujesz opcją `--config-file`, np. `"args": ["-y", "bedbooking-mcp@1.0.0",
"--config-file", "/home/jan/bedbooking.env"]` (także `npx -y bedbooking-mcp@1.0.0 auth status --config-file …`).
Szczegóły i uzasadnienie: [SECURITY.md](SECURITY.md#zapasowe-zmienne-środowiskowe-i-plik-env).

## Zapis i usuwanie

Domyślnie serwer tylko czyta. Narzędzia zapisu (rezerwacje, ceny, pokoje, udogodnienia, obiekt, słowniki…)
włącza `--mode read-write`, a usuwanie i operacje nieodwracalne dodatkowo `--allow-destructive`, np.
`"args": ["-y", "bedbooking-mcp@1.0.0", "--mode", "read-write"]`. Konto BedBooking jest zwykle produkcyjne: zacznij od
`--dry-run`, który pokazuje żądanie zamiast je wysyłać. Szczegóły: [ACCESS-MODES.md](ACCESS-MODES.md).

## Ograniczanie zakresu

Serwer można zawęzić do wybranych grup narzędzi albo wyłączyć pojedyncze narzędzia — argumenty dopisuje się
po nazwie pakietu, np. `"args": ["-y", "bedbooking-mcp@1.0.0", "--groups", "reservations,rooms,calendars"]`.
Wszystkie opcje: [ACCESS-MODES.md](ACCESS-MODES.md).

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

Przeczytaj opis wydania na stronie [Releases](https://github.com/krzysztof-p5/bedbooking-mcp/releases), a potem zmień
wersję w konfiguracji klienta:

- Claude Desktop: `bedbooking-mcp@<nowa wersja>` w `"args"`, potem ponowne uruchomienie aplikacji;
- Claude Code: `claude mcp remove bedbooking --scope user`, a potem polecenie `claude mcp add` z [2b](#2b-claude-code)
  z nową wersją.

Poświadczeń nie trzeba zapisywać ponownie — zostają w systemowym magazynie poświadczeń.

## Uruchamianie z kodu źródłowego

Żeby wypróbować niewydane zmiany albo pracować nad serwerem, zbuduj go z repozytorium
([README](../README_PL.md#praca-z-repozytorium)):

```sh
git clone https://github.com/krzysztof-p5/bedbooking-mcp.git
cd bedbooking-mcp
npm ci
npm run build
```

Potem wszędzie tam, gdzie ta instrukcja ma `npx -y bedbooking-mcp@1.0.0`, użyj `node <pełna ścieżka>/dist/cli.js`,
np. `"command": "node", "args": ["C:\\Users\\jan\\bedbooking-mcp\\dist\\cli.js"]` (w JSON-ie ukośnik
wsteczny trzeba podwoić). Przed `npm ci` na Windows zamknij klientów MCP, którzy uruchamiają tę kopię: działająca
instancja trzyma otwarty natywny moduł magazynu poświadczeń (`node_modules\@napi-rs\keyring-win32-x64-msvc\*.node`)
i `npm ci` przerywa się błędem `EPERM`.

## Problemy

| Objaw | Przyczyna i rozwiązanie |
|---|---|
| „BedBooking credentials are not configured. Run "bedbooking-mcp auth login"…” | Brak zapisanych poświadczeń — krok 1 (`bedbooking-mcp` w komunikatach to `npx -y bedbooking-mcp@1.0.0`) |
| „BedBooking rejected the login or password…” | Złe dane logowania; serwer nie ponawia logowania, dopóki ich nie zmienisz (ochrona przed blokadą konta). Uruchom `auth login` ponownie |
| „the system credential store is unavailable…” (Linux) | Brak Secret Service — [Linux bez pulpitu](#linux-bez-pulpitu) |
| „env file … can be read by other users” | `chmod 600` na pliku `.env` |
| HTTP 403 przy narzędziach cenników | Plan abonamentowy nie obejmuje tej funkcji |
| „spawn npx ENOENT” (macOS) | Claude Desktop nie znalazł `npx` — pełna ścieżka w `"command"`, patrz [macOS](#macos) |
| „spawn npx ENOENT” (Windows) | Użyj `"command": "cmd"` z `"args": ["/c", "npx", "-y", "bedbooking-mcp@1.0.0"]` |
| Klient nie widzi serwera | Uruchom w terminalu `npx -y bedbooking-mcp@1.0.0 --version` — powinno wypisać wersję; logi serwera trafiają na stderr (w Claude Desktop: *Settings → Developer*, w Claude Code: `claude mcp list`) |
