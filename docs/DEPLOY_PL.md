# Serwer zdalny: wdrożenie i łączenie klientów

[English](DEPLOY.md) | **Polski** · [README](../README_PL.md)

`bedbooking-mcp serve` uruchamia serwer przez MCP Streamable HTTP z logowaniem OAuth 2.1. Jeden własny serwer
obsługuje wszystkie Twoje urządzenia: claude.ai w przeglądarce, Claude Desktop, aplikacje mobilne Claude, Claude Code
i ChatGPT. Na urządzeniach niczego się nie instaluje. Logujesz się loginem i hasłem BedBooking oraz (zalecane) kodem
z aplikacji uwierzytelniającej.

Każdy właściciel obiektu stawia **własną instancję** dla swojego konta BedBooking. Nie uruchamiaj jednego wspólnego
serwera dla kilku obiektów: przechodziłyby przez niego dane gości cudzych firm.

Projekt (tokeny, ochrona logowania, model zagrożeń) opisuje [REMOTE.md](REMOTE.md). Ta instrukcja to część
praktyczna.

```text
klient MCP ──HTTPS :443──> reverse proxy (TLS) ──HTTP──> bedbooking-mcp serve (127.0.0.1:8787) ──HTTPS──> api.bed-booking.com
(claude.ai, ChatGPT,        Apache / Caddy /                ├─ /mcp        narzędzia
 Claude Code…)              nginx, Cloudflare               ├─ /oauth/*    strona logowania i tokeny
                                                            └─ /.well-known/*  metadane OAuth
```

## Spis treści

1. [Co jest potrzebne](#co-jest-potrzebne)
2. [Pobranie kodu](#1-pobranie-kodu)
3. [Plik konfiguracji](#2-plik-konfiguracji)
4. [Uruchomienie serwera](#3-uruchomienie-serwera): [Docker](#wariant-a-docker) albo [systemd](#wariant-b-systemd-bez-dockera)
5. [Reverse proxy z HTTPS](#4-reverse-proxy-z-https) i [Cloudflare](#cloudflare)
6. [Sprawdzenie serwera](#5-sprawdzenie-serwera)
7. [Aplikacja uwierzytelniająca](#6-aplikacja-uwierzytelniająca-totp)
8. [Łączenie klientów](#7-łączenie-klientów): [Claude](#claude-claudeai-claude-desktop-aplikacje-mobilne), [Claude Code](#claude-code), [ChatGPT](#chatgpt)
9. [Codzienna obsługa](#codzienna-obsługa)
10. [Próba bez własnej domeny](#próba-bez-własnej-domeny)
11. [Opis ustawień](#opis-ustawień)
12. [Problemy](#problemy)

## Co jest potrzebne

- Serwer z Linuksem osiągalny z internetu, z Dockerem (Compose v2) **albo** Node.js 22.12+ i gitem.
- Nazwa hosta używana **tylko** przez ten serwer, np. `mcp.example.com` (serwer odpowiada w korzeniu: `/oauth/*`,
  `/.well-known/*`), z certyfikatem TLS — własna domena albo Cloudflare.
- **Port 443.** Claude łączy się tylko ze standardowym portem HTTPS; adres w rodzaju `https://example.com:8443/mcp`
  nie zadziała.
- Login BedBooking (plan premium z dostępem do API) i aplikacja uwierzytelniająca w telefonie (Google
  Authenticator, Microsoft Authenticator, Aegis, 1Password, Bitwarden…).

claude.ai i ChatGPT łączą się z serwerem **ze swojej chmury**, a nie z Twojego telefonu czy komputera. Adres z sieci
lokalnej, VPN ani Tailscale im nie wystarczą; działają tylko dla klientów uruchomionych na Twoich urządzeniach
(Claude Code).

## 1. Pobranie kodu

```sh
git clone --branch v0.3.0 https://github.com/krzysztof-p5/bedbooking-mcp.git
cd bedbooking-mcp
```

## 2. Plik konfiguracji

Serwer czyta ustawienia z pliku `.env`. Zacznij od [`deploy/bedbooking.env.example`](../deploy/bedbooking.env.example)
(gdzie leży plik, zależy od sposobu uruchomienia — krok 3). Minimum:

```sh
BEDBOOKING_MODE=read-write
BEDBOOKING_PUBLIC_URL=https://mcp.example.com/mcp
BEDBOOKING_SERVER_SECRET=...                  # wynik: openssl rand -base64 32
BEDBOOKING_ALLOWED_USERS=twoj-login@example.com
BEDBOOKING_TOTP_REQUIRED=true
# Odkomentuj, aby dopuścić ChatGPT (zostaw hosty Claude):
#BEDBOOKING_OAUTH_REDIRECT_HOSTS=claude.ai,claude.com,chatgpt.com
```

- `BEDBOOKING_MODE` to **najwięcej**, co może dostać urządzenie; każde wybiera swój poziom przy logowaniu. Zalecane
  zdalnie: `read-write` bez `BEDBOOKING_ALLOW_DESTRUCTIVE`. Zostaw `read-only`, jeśli chcesz tylko czytać.
- `BEDBOOKING_PUBLIC_URL` to dokładny adres, którego użyją klienci, ze ścieżką `/mcp`. Serwer odrzuca żądania,
  których nagłówek `Host` się z nim nie zgadza.
- `BEDBOOKING_SERVER_SECRET` chroni wszystkie tokeny — traktuj go jak hasło. Jego zmiana wylogowuje wszystkie
  urządzenia i zmienia klucze aplikacji uwierzytelniającej.
- `BEDBOOKING_ALLOWED_USERS`: loginy BedBooking, które mogą się zalogować, rozdzielone przecinkami. Inne loginy są
  odrzucane, zanim cokolwiek trafi do BedBooking.
- `BEDBOOKING_TOTP_REQUIRED=true` jest w praktyce wymagane przy serwerze z internetu: bez tego każdy, kto zna Twój
  login, może sprawdzać hasła na Twoim koncie BedBooking (5 prób na 15 minut).
- `BEDBOOKING_OAUTH_REDIRECT_HOSTS`: dokąd może wrócić logowanie. Domyślnie `claude.ai,claude.com` (localhost
  zawsze, dla Claude Code). Dla ChatGPT dopisz `chatgpt.com`.

Hasła BedBooking w tym pliku **nie ma**: każda osoba loguje się swoim loginem BedBooking, a narzędzia działają w jej
imieniu. Wszystkie ustawienia: [Opis ustawień](#opis-ustawień).

Plik musi należeć do użytkownika, jako który działa serwer, i mieć uprawnienia `600`. Serwer to sprawdza, odrzuca
nieznane klucze i nie startuje przy brakującej lub błędnej wartości (kod wyjścia 2, powód w logu).

## 3. Uruchomienie serwera

### Wariant A: Docker

[`deploy/compose.yaml`](../deploy/compose.yaml) uruchamia obraz jako użytkownik bez roota (uid 1000), z systemem
plików tylko do odczytu, bez uprawnień (capabilities), z limitami pamięci i procesów, z portem opublikowanym tylko na
`127.0.0.1:8787` hosta. Konfiguracja trafia do kontenera jako sekret Dockera, a nie jako zmienne środowiskowe
widoczne w `docker inspect`.

```sh
cp deploy/bedbooking.env.example deploy/bedbooking.env    # uzupełnij (git i Docker pomijają *.env)
nano deploy/bedbooking.env
sudo chown 1000:1000 deploy/bedbooking.env && sudo chmod 600 deploy/bedbooking.env
docker compose -f deploy/compose.yaml up -d --build
docker compose -f deploy/compose.yaml logs -f            # oczekiwane „remote server started”
```

Po `chown` edytuj plik przez `sudo` (np. `sudo nano deploy/bedbooking.env`), a zmiany zastosuj poleceniem
`docker compose -f deploy/compose.yaml up -d`.

### Wariant B: systemd (bez Dockera)

Sprawdź, czy Node.js to 22.12 lub nowszy (`node --version`; pakiety Debiana i Ubuntu bywają starsze — użyj
NodeSource albo oficjalnych binariów). Jednostka zakłada `/usr/bin/node`; jeśli `which node` pokazuje inną ścieżkę,
zmień `ExecStart` w jednostce.

```sh
# Użytkownik systemowy bez powłoki logowania
sudo useradd --system --create-home --home-dir /home/bedbooking-mcp --shell /usr/sbin/nologin bedbooking-mcp

# Kod i budowanie jako ten użytkownik (jego katalog domowy może być zamknięty dla innych, więc nie wchodź do niego przez cd)
sudo -u bedbooking-mcp -H git clone --branch v0.3.0 https://github.com/krzysztof-p5/bedbooking-mcp.git /home/bedbooking-mcp/bedbooking-mcp
sudo -u bedbooking-mcp -H sh -c 'cd ~/bedbooking-mcp && npm ci && npm run build'

# Konfiguracja: ~bedbooking-mcp/.config/bedbooking-mcp/.env, właściciel bedbooking-mcp, uprawnienia 600
sudo -u bedbooking-mcp -H mkdir -p /home/bedbooking-mcp/.config/bedbooking-mcp
sudo install -o bedbooking-mcp -g bedbooking-mcp -m 600 /home/bedbooking-mcp/bedbooking-mcp/deploy/bedbooking.env.example /home/bedbooking-mcp/.config/bedbooking-mcp/.env
sudoedit /home/bedbooking-mcp/.config/bedbooking-mcp/.env

# Usługa
sudo cp /home/bedbooking-mcp/bedbooking-mcp/deploy/systemd/bedbooking-mcp.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now bedbooking-mcp
journalctl -u bedbooking-mcp -f                           # oczekiwane „remote server started”
```

Jednostka ([`deploy/systemd/bedbooking-mcp.service`](../deploy/systemd/bedbooking-mcp.service)) jest utwardzona
(`ProtectSystem=strict`, `ProtectHome=read-only`, `NoNewPrivileges`, filtr wywołań systemowych). Serwer niczego nie
zapisuje na dysku.

## 4. Reverse proxy z HTTPS

Serwer nasłuchuje tylko na `127.0.0.1:8787`; TLS kończy reverse proxy. Wymagania wobec każdego proxy:

- przekazuj **cały host** (nie ograniczaj do `/mcp`: logowanie używa `/oauth/*` i `/.well-known/*`);
- **zachowaj oryginalny nagłówek `Host`** — inaczej każde żądanie dostanie `403`;
- limit czasu powyżej 120 s (własny limit żądania w serwerze).

**Apache** (mod_proxy), gotowy plik: [`deploy/apache/bedbooking-mcp.conf`](../deploy/apache/bedbooking-mcp.conf).
Zmień `ServerName` i ścieżki certyfikatu, potem:

```sh
sudo a2enmod ssl proxy proxy_http
sudo cp <repozytorium>/deploy/apache/bedbooking-mcp.conf /etc/apache2/sites-available/
sudo a2ensite bedbooking-mcp && sudo apachectl configtest && sudo systemctl restart apache2
```

Zalecane: włącz też HSTS, aby przeglądarki łączyły się z tym hostem tylko przez HTTPS. Wykonaj `sudo a2enmod headers`,
odkomentuj w skopiowanym pliku linię `Header always set Strict-Transport-Security` i zrestartuj Apache.

**Caddy** (sam pobiera certyfikat Let's Encrypt i domyślnie zachowuje `Host`):

```caddy
mcp.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

**nginx:**

```nginx
server {
    listen 443 ssl;
    server_name mcp.example.com;
    ssl_certificate     /etc/ssl/mcp.example.com.pem;
    ssl_certificate_key /etc/ssl/mcp.example.com.key;
    add_header Strict-Transport-Security "max-age=31536000" always;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_read_timeout 130s;
    }
}
```

W zaporze otwórz tylko port 443 (i SSH). Port 8787 nie może być osiągalny z zewnątrz.

### Cloudflare

Opcjonalnie, ale przydaje się jako osłona przed serwerem:

- rekord DNS `mcp` **proxied**; SSL/TLS w trybie **Full (strict)** z certyfikatem *Origin CA* na serwerze;
- do portu 443 wpuszczaj tylko Cloudflare: *Authenticated Origin Pulls* (zakomentowane linie w pliku Apache) albo
  zapora z adresami Cloudflare — inaczej da się obejść Cloudflare, łącząc się wprost z IP serwera;
- **wyjątek w WAF dla tego hosta**: bez *Bot Fight Mode*, bez blokowania botów AI i bez wyzwań (challenge) dla
  `/mcp`, `/oauth/token`, `/oauth/register` i `/.well-known/*`. Łączą się z nimi serwery Anthropic i OpenAI, które
  nie przejdą wyzwania JavaScript. Strona logowania (`/oauth/authorize`) otwiera się w Twojej przeglądarce;
- reguła ograniczania liczby żądań (*Rate limiting rules*), np. dla `POST` na `/oauth/authorize`;
- Cloudflare przerywa odpowiedź po 100 s, czyli przed limitem serwera (120 s) — dla narzędzi to wystarczy.

## 5. Sprawdzenie serwera

Z komputera spoza serwera, przez publiczny adres:

```sh
curl https://mcp.example.com/.well-known/oauth-protected-resource/mcp
# JSON z "resource" i "authorization_servers": ["https://mcp.example.com"]
curl https://mcp.example.com/.well-known/oauth-authorization-server
# metadane z endpointami /oauth/...
curl -i -X POST https://mcp.example.com/mcp
# 401 z nagłówkiem "WWW-Authenticate: Bearer resource_metadata=..."
```

Jeśli coś nie działa, powód jest w logu serwera (`request rejected` z przyczyną, np. zły `Host`). Popraw
konfigurację, nie osłabiaj sprawdzeń.

## 6. Aplikacja uwierzytelniająca (TOTP)

Przy `BEDBOOKING_TOTP_REQUIRED=true` każdy dozwolony login potrzebuje klucza w aplikacji uwierzytelniającej. Klucz
jest wyprowadzony z `BEDBOOKING_SERVER_SECRET`, więc nic nie jest przechowywane; pokazuje go polecenie:

```sh
# Docker
docker compose -f deploy/compose.yaml run --rm bedbooking-mcp totp twoj-login@example.com --config-file /run/secrets/bedbooking_env
# systemd
sudo -u bedbooking-mcp -H sh -c 'cd ~/bedbooking-mcp && node dist/cli.js totp twoj-login@example.com'
```

Wpisz klucz w aplikacji albo pokaż adres `otpauth://` jako kod QR (np. `qrencode -t ansiutf8 "<adres>"`) i go
zeskanuj. Kod jest potrzebny przy logowaniu nowego urządzenia, nie przy każdym użyciu. Zmiana
`BEDBOOKING_SERVER_SECRET` zmienia klucze — trzeba je wtedy dodać do aplikacji ponownie.

## 7. Łączenie klientów

Logowanie wygląda tak samo w każdym kliencie: klient otwiera w przeglądarce stronę logowania Twojego serwera.
Strona pokazuje nazwę aplikacji i **adres, do którego wrócisz** (np. `claude.ai`). Wpisujesz *Login BedBooking*,
*Hasło BedBooking*, *Kod z aplikacji uwierzytelniającej* i wybierasz uprawnienia tego urządzenia: *Tylko odczyt*,
*Odczyt i zmiany* albo (jeśli serwer pozwala) *Odczyt, zmiany i usuwanie* — potem *Zaloguj i zezwól*. W logu pojawi
się `signed in`. Urządzenie pozostaje zalogowane najwyżej 30 dni, potem poprosi o ponowne logowanie.

### Claude (claude.ai, Claude Desktop, aplikacje mobilne)

Sprawdzone z Centrum pomocy Claude 2026-12-17. Własne konektory są dostępne we wszystkich planach (Free: jeden
własny konektor).

**Pro, Max (konto osobiste):**

1. W przeglądarce lub Claude Desktop otwórz *Customize → Connectors* (<https://claude.ai/customize/connectors>).
2. Kliknij **+ Add** → **Add custom connector**.
3. Wpisz adres `https://mcp.example.com/mcp` i kliknij **Continue**.
4. Sposób logowania: **OAuth**. Klient OAuth: **Automatic registration (DCR)** (*Register automatically*). Nie
   wybieraj *Claude's OAuth client (CIMD)* ani *Your own OAuth client*: serwer obsługuje tylko automatyczną
   rejestrację.
5. Kliknij **Add**, potem **Connect**. Otworzy się strona logowania Twojego serwera (wyżej).
6. W czacie włącz konektor przyciskiem **+** → **Connectors**.

**Team i Enterprise:** konektor dodają tylko Owners i Primary Owners (w Enterprise także rola z uprawnieniem *Manage
access to Libraries*): *Organization settings → Connectors* (<https://claude.ai/admin-settings/connectors>) →
**Add** → *Custom* → *Web*, z tym samym adresem i automatyczną rejestracją. Członkowie znajdą go w *Customize →
Connectors* i klikają **Connect**. Każda osoba loguje się swoim loginem BedBooking, który musi być
w `BEDBOOKING_ALLOWED_USERS`.

**Aplikacje mobilne (iOS, Android):** dodaj konektor w przeglądarce albo w Claude Desktop — potem jest dostępny
w aplikacji mobilnej (dodawanie konektorów na telefonie jest wciąż w becie).

**Claude Desktop** korzysta z konektorów Twojego konta Claude, więc po krokach wyżej nie wymaga pliku konfiguracji.
(Tryb lokalny z [INSTALL_PL.md](INSTALL_PL.md) to osobna możliwość.)

### Claude Code

```sh
claude mcp add --transport http --scope user bedbooking https://mcp.example.com/mcp
```

Potem w sesji: `/mcp` → `bedbooking` → **Authenticate**. Przeglądarka otworzy stronę logowania; po zalogowaniu wraca
na `http://localhost:…`, na co serwer zawsze pozwala. Stan pokazuje `claude mcp list`.

Claude Code działa też z serwerem w sieci lokalnej lub VPN (łączy się z Twojego komputera), np.
`BEDBOOKING_PUBLIC_URL=http://localhost:8787/mcp` dla serwera na tym samym komputerze.

### ChatGPT

Sprawdzone z Centrum pomocy OpenAI 2026-12-17:

- Własne serwery MCP są dostępne tylko w **ChatGPT Business i Enterprise/Edu** i dodaje się je tylko **w
  przeglądarce** (chatgpt.com), nie w aplikacjach mobilnych. Plany Plus i Pro nie są wymienione.
- W przestrzeni Business pluginy z własnymi serwerami MCP tworzą i publikują tylko administratorzy i właściciele.
  W Enterprise/Edu administrator może nadać wybranym osobom uprawnienie *Create plugins with MCPs*.

Po stronie serwera dopisz `chatgpt.com` do dozwolonych hostów powrotu i uruchom serwer ponownie:

```sh
BEDBOOKING_OAUTH_REDIRECT_HOSTS=claude.ai,claude.com,chatgpt.com
```

ChatGPT wraca na `https://chatgpt.com/connector_platform_oauth_redirect` (serwer ogłasza identyfikację wystawcy
z RFC 9207, więc ChatGPT używa tego stałego adresu). Rejestruje się przez rejestrację dynamiczną (DCR), bo serwer nie
oferuje CIMD.

W ChatGPT:

1. Otwórz **Plugins** (<https://chatgpt.com/plugins>), kliknij **+** → **Add custom MCP server**.
2. Wpisz nazwę (np. *BedBooking*) i opcjonalnie opis.
3. W sekcji **Connection** wpisz `https://mcp.example.com/mcp`.
4. Uwierzytelnianie: **OAuth**.
5. Przeczytaj ostrzeżenie, wybierz **I understand and want to continue**, potem **Create as a plugin**.
6. Zaloguj się na stronie logowania serwera, przejrzyj znalezione narzędzia i zainstaluj plugin.
7. W nowej rozmowie wpisz `@` i wybierz plugin.

Po aktualizacji zmieniającej narzędzia otwórz plugin na stronie Plugins i kliknij **Refresh**.

> Rejestrację z ChatGPT (DCR) sprawdzono lokalnie; pełnego logowania z ChatGPT jeszcze nie testowano. Jeśli się nie
> uda, log serwera pokaże powód (np. `sign-in refused` albo odrzucony adres powrotu) — zgłoś, co widzisz.

### Inni klienci MCP

Powinien działać każdy klient obsługujący Streamable HTTP i autoryzację MCP (OAuth 2.1 z PKCE i dynamiczną
rejestracją klientów). Host, na który klient wraca po logowaniu, dopisz do `BEDBOOKING_OAUTH_REDIRECT_HOSTS`
(klienci na Twoim komputerze, wracający na `localhost`, niczego nie wymagają).

## Codzienna obsługa

| Zadanie | Jak |
| --- | --- |
| Logi | `docker compose -f deploy/compose.yaml logs -f` albo `journalctl -u bedbooking-mcp -f`. Każde wywołanie narzędzia zapisuje linię `audit` (kto, klient, narzędzie, poziom dostępu, wynik); haseł, tokenów, argumentów narzędzi ani danych gości nie logujemy |
| Aktualizacja (Docker) | `git fetch --tags && git checkout v<nowa> && docker compose -f deploy/compose.yaml up -d --build` |
| Aktualizacja (systemd) | `sudo -u bedbooking-mcp -H sh -c 'cd ~/bedbooking-mcp && git fetch --tags && git checkout v<nowa> && npm ci && npm run build' && sudo systemctl restart bedbooking-mcp` |
| Restart | Urządzenia pozostają zalogowane po restarcie z tym samym `BEDBOOKING_SERVER_SECRET` |
| Odebranie dostępu osobie | Usuń login z `BEDBOOKING_ALLOWED_USERS` i zrestartuj — odcina od razu, także z ważnym tokenem |
| Wylogowanie wszystkich urządzeń | Zmień `BEDBOOKING_SERVER_SECRET` (zmienia też klucze aplikacji uwierzytelniającej) |
| Zgubiony telefon | Wyloguj wszystkie urządzenia jak wyżej; pojedynczego urządzenia nie da się jeszcze unieważnić |
| Kopia zapasowa | Tylko plik konfiguracji; innego stanu serwer nie ma |

## Próba bez własnej domeny

Do krótkiego testu wystarczy tymczasowy tunel Cloudflare (bez konta):

```sh
# 1. Uruchom serwer, na razie z BEDBOOKING_PUBLIC_URL=http://localhost:8787/mcp
node dist/cli.js serve --config-file bedbooking.env
# 2. W drugim terminalu (Linux):
docker run --rm --network host cloudflare/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8787
#    Docker Desktop (Windows, macOS):
docker run --rm cloudflare/cloudflared tunnel --no-autoupdate --url http://host.docker.internal:8787
```

Tunel poda adres `https://….trycloudflare.com` — wpisz go z `/mcp` jako `BEDBOOKING_PUBLIC_URL` i zrestartuj serwer.
Nie podmieniaj nagłówka `Host` w tunelu (`--http-host-header`): serwer sprawdza, że zgadza się z publicznym adresem.
Tunel nie ma gwarancji działania — Cloudflare może go zamknąć po kilku godzinach (klient dostaje `503`), a nowy tunel
ma nowy adres, więc konektor trzeba dodać od nowa. Nowy adres bywa przez pierwsze minuty nieznany w DNS. Na czas
testu strona logowania jest dostępna z internetu, więc lista dozwolonych loginów musi być krótka, TOTP włączony, a po
teście tunel i serwer należy zatrzymać.

## Opis ustawień

Wspólne:

| Zmienna | Wymagana | Znaczenie |
| --- | --- | --- |
| `BEDBOOKING_PUBLIC_URL` | tak | Adres endpointu MCP widziany przez klientów, np. `https://mcp.example.com/mcp`. Musi być `https` (wyjątek: `localhost` / `127.0.0.1` do testów). Określa ścieżkę endpointu, oczekiwany `Host` i adres serwera logowania |
| `BEDBOOKING_HTTP_HOST` | nie | Adres nasłuchu; domyślnie `127.0.0.1` (obraz Dockera ustawia w kontenerze `0.0.0.0`) |
| `BEDBOOKING_HTTP_PORT` | nie | Port; domyślnie `8787` |
| `BEDBOOKING_HTTP_ALLOWED_ORIGINS` | nie | Dozwolone nagłówki `Origin` klientów działających w przeglądarce (dokładne wartości) |
| `BEDBOOKING_MODE` | nie | Najwyższy dostęp do wyboru przy logowaniu: `read-only` (domyślnie) lub `read-write` |
| `BEDBOOKING_ALLOW_DESTRUCTIVE` | nie | `true`: do wyboru także usuwanie; wymaga `read-write` |
| `BEDBOOKING_GROUPS`, `BEDBOOKING_DENY_TOOLS` | nie | Zawężenie grup narzędzi lub wyłączenie narzędzi, jak w [INSTALL_PL.md](INSTALL_PL.md#ograniczanie-zakresu) |

Logowanie loginem BedBooking (domyślne):

| Zmienna | Wymagana | Znaczenie |
| --- | --- | --- |
| `BEDBOOKING_SERVER_SECRET` | tak | Co najmniej 32 losowe bajty w base64: `openssl rand -base64 32` |
| `BEDBOOKING_ALLOWED_USERS` | tak | Loginy BedBooking, które mogą się zalogować, rozdzielone przecinkami (bez względu na wielkość liter) |
| `BEDBOOKING_TOTP_REQUIRED` | nie | `true`: przy logowaniu wymagany kod z aplikacji; domyślnie `false`. Przy serwerze z internetu ustaw `true` |
| `BEDBOOKING_OAUTH_REDIRECT_HOSTS` | nie | Hosty, na które może wrócić logowanie; domyślnie `claude.ai,claude.com` (localhost zawsze). ChatGPT: dopisz `chatgpt.com` |

Zamiast logowania loginem BedBooking można użyć zewnętrznego dostawcy tożsamości (WorkOS, Keycloak, Authentik, Auth0,
Entra ID…) z `BEDBOOKING_OAUTH_ISSUER`, `BEDBOOKING_OAUTH_ALLOWED_SUBJECTS` i własnymi poświadczeniami BedBooking
serwera — opis w [REMOTE.md](REMOTE.md#zewnętrzny-dostawca-tożsamości-opcjonalny). Ustawienia obu trybów naraz
zatrzymują start.

## Problemy

| Objaw | Przyczyna i rozwiązanie |
| --- | --- |
| Serwer kończy się przy starcie z kodem 2 | Brakujące lub błędne ustawienie; log podaje które |
| „env file … must belong to the current user” / „can be read by other users” | Docker: `sudo chown 1000:1000` i `chmod 600` na `deploy/bedbooking.env`; systemd: plik musi należeć do `bedbooking-mcp` i mieć `600` |
| Każde żądanie dostaje `403`, w logu `request rejected` z `Host` | Proxy nie zachowuje `Host` (Apache: `ProxyPreserveHost On`, nginx: `proxy_set_header Host $host`) albo `BEDBOOKING_PUBLIC_URL` ma inny host |
| `404` na `/oauth/…` lub `/.well-known/…` | Proxy przekazuje tylko `/mcp`; przekaż cały host |
| Claude w ogóle się nie łączy | Adres ma port inny niż 443, serwer nie jest osiągalny z internetu albo Cloudflare stawia serwerom Anthropic wyzwanie (wyjątek w WAF) |
| Dodanie konektora kończy się błędem z `BEDBOOKING_OAUTH_REDIRECT_HOSTS` albo strona logowania mówi o nieznanej aplikacji | Host powrotu klienta nie jest dozwolony (ChatGPT: dopisz `chatgpt.com`). Po zmianie listy i restarcie usuń konektor i dodaj go ponownie |
| Logowanie odrzucone mimo dobrego hasła | Login spoza `BEDBOOKING_ALLOWED_USERS`, zły kod z aplikacji (sprawdź zegar telefonu) albo login zablokowany na 15 minut po 5 nieudanych próbach. W logu `sign-in refused` z powodem |
| Po zmianie `BEDBOOKING_SERVER_SECRET` nic nie działa | Tak ma być: każde urządzenie musi zalogować się ponownie, a klucze trzeba dodać do aplikacji od nowa |
| `503` przy tymczasowym tunelu | Cloudflare zamknął tunel; uruchom nowy i dodaj konektor ponownie |
