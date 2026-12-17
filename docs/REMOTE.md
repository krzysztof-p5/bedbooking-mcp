# Dostęp zdalny (Streamable HTTP + OAuth 2.1)

Cel: serwer `bedbooking-mcp` na własnym serwerze właściciela obiektu, dostępny po zalogowaniu z każdego klienta MCP
(claude.ai w przeglądarce i aplikacji mobilnej, Claude Desktop, Claude Code, inne agenty), także spoza sieci
lokalnej, bez instalowania czegokolwiek na urządzeniach. Tryb lokalny (stdio) zostaje bez zmian i nadal jest
domyślny.

Każdy właściciel obiektu stawia **własną instancję** dla swojego konta BedBooking. Nie przewidujemy jednej wspólnej
instancji dla wielu obiektów: przez taki serwer przechodziłyby dane gości cudzych obiektów (RODO, umowy
powierzenia).

## Dwa sposoby logowania

| | Logowanie przez BedBooking (domyślne) | Zewnętrzny dostawca tożsamości |
|---|---|---|
| Kiedy | brak `BEDBOOKING_OAUTH_ISSUER` | ustawione `BEDBOOKING_OAUTH_ISSUER` |
| Kto prowadzi logowanie | ten serwer (wbudowany serwer autoryzacji OAuth 2.1) | dostawca: WorkOS, Keycloak, Authentik, Auth0, Entra ID… |
| Czym się logujesz | loginem i hasłem BedBooking, opcjonalnie kodem z aplikacji (TOTP) | kontem u dostawcy (passkey, MFA według dostawcy) |
| Poświadczenia BedBooking | od osoby, która się loguje; w konfiguracji ich nie ma | z konfiguracji serwera (`auth login`, `.env`) |
| Kto ma dostęp | loginy z `BEDBOOKING_ALLOWED_USERS` | `sub` z `BEDBOOKING_OAUTH_ALLOWED_SUBJECTS` |
| Uprawnienia | wybierane przy logowaniu, osobno dla każdego urządzenia | zakresy albo uprawnienia z tokenu dostawcy |
| Dodatkowe konto | żadne | u dostawcy |

W obu trybach uprawnienia są częścią wspólną konfiguracji serwera i tego, co daje token: token nie może dać
więcej, niż pozwala konfiguracja (`--mode`, `--groups`, `--deny-tools`, `--allow-destructive`).

## Standardy

| Element | Standard |
|---|---|
| Transport | MCP **Streamable HTTP** (jeden endpoint, `POST` z JSON-RPC) |
| Autoryzacja | Specyfikacja autoryzacji MCP: **OAuth 2.1** z PKCE (`S256`) |
| Wskazanie serwera autoryzacji | RFC 9728 — Protected Resource Metadata (`/.well-known/oauth-protected-resource…`) i nagłówek `WWW-Authenticate` z `resource_metadata` |
| Metadane serwera autoryzacji | RFC 8414 (`/.well-known/oauth-authorization-server`) |
| Wiązanie tokenu z serwerem | RFC 8707 — Resource Indicators; serwer sprawdza `aud` |
| Rejestracja klientów | Dynamic Client Registration (RFC 7591) — wbudowana albo u dostawcy |
| Wskazanie wystawcy w odpowiedzi | RFC 9207 (`iss` w przekierowaniu) — logowanie wbudowane |
| Klienci natywni | RFC 8252 — przekierowanie na `http://localhost`, dowolny port |
| Kody jednorazowe | RFC 6238 (TOTP: SHA-1, 6 cyfr, 30 s — zgodne z każdą aplikacją uwierzytelniającą) |

## Architektura

Logowanie przez BedBooking:

```
klient MCP ──HTTPS──> reverse proxy (TLS, HSTS) ──HTTP──> bedbooking-mcp serve (127.0.0.1:8787)
                                                            ├─ /oauth/*  logowanie: login + hasło BedBooking (+ TOTP)
                                                            ├─ /mcp      narzędzia w imieniu zalogowanej osoby
                                                            └──HTTPS──> api.bed-booking.com
```

Zewnętrzny dostawca:

```
klient MCP ──HTTPS──> reverse proxy ──HTTP──> bedbooking-mcp serve ── sprawdza JWT (JWKS dostawcy)
    └──logowanie (OAuth 2.1 + PKCE)──> dostawca tożsamości        └──HTTPS──> api.bed-booking.com (poświadczenia serwera)
```

Decyzje:

1. **Domyślnie serwer sam prowadzi logowanie, kontem BedBooking.** Logowanie do BedBooking i tak jest potrzebne,
   a wymóg zewnętrznego dostawcy byłby barierą dla każdego, kto pobierze projekt dla swojego obiektu.
   Wbudowany serwer autoryzacji jest wąski: jeden typ przepływu (kod + PKCE), bez stanu na dysku, z tokenami
   zaszyfrowanymi kluczem serwera. Zewnętrzny dostawca zostaje dla tych, którzy chcą passkey albo już go mają
   (zmiana decyzji z 2026-12-04, dziennik w [ROADMAP.md](ROADMAP.md)).
2. **Niezależność od dostawcy** (tryb zewnętrzny). Konfiguracja to adres wystawcy; adres JWKS serwer odczytuje
   z metadanych wystawcy (RFC 8414, potem OIDC Discovery) albo z jawnej opcji.
3. **Bezstanowy transport.** Każde żądanie `POST` obsługuje nowa instancja serwera MCP, zbudowana dla uprawnień
   z tego tokenu. Nie ma sesji (`Mcp-Session-Id`); `GET` (strumień SSE) i `DELETE` dostają `405`.
4. **Brak przekazywania tokenu (token passthrough).** Token klienta MCP nigdy nie trafia do BedBooking. Do
   BedBooking serwer loguje się sam: w trybie wbudowanym poświadczeniami osoby, która się zalogowała (osobny
   `TokenManager` na osobę), w trybie zewnętrznym — poświadczeniami z konfiguracji (jeden na proces).
5. **Uprawnienia = część wspólna konfiguracji i tokenu**, zawężona konfiguracja trafia zarówno do rejestracji
   narzędzi, jak i do strażnika w kliencie HTTP (obrona w głąb jak w [ACCESS-MODES.md](ACCESS-MODES.md)).
   `bedbooking_server_info` pokazuje uprawnienia tego żądania.

## Logowanie przez BedBooking (domyślne)

### Przebieg

1. Klient (np. claude.ai) dostaje `401` z adresem metadanych zasobu, z nich adres serwera autoryzacji — jest nim
   sam serwer: `issuer` = początek `BEDBOOKING_PUBLIC_URL` (np. `https://mcp.example.com`).
2. Klient rejestruje się (`POST /oauth/register`) i otwiera w przeglądarce `GET /oauth/authorize`.
3. Strona logowania pokazuje nazwę aplikacji i **adres, do którego wrócisz** (np. `claude.ai`). Wpisujesz login
   i hasło BedBooking, kod z aplikacji (jeśli włączony) i wybierasz uprawnienia: odczyt, odczyt i zmiany,
   (jeśli serwer pozwala) także usuwanie.
4. Serwer sprawdza kolejno: limit prób, login na liście `BEDBOOKING_ALLOWED_USERS`, kod TOTP — i dopiero wtedy
   loguje się do BedBooking (`sha1(hasła)`, jak `auth login`). Odrzucenie przez BedBooking to błędne hasło.
5. Po sukcesie przekierowanie (`303`) z jednorazowym kodem (60 s), `state` i `iss`. Klient wymienia kod
   (`POST /oauth/token`) z `code_verifier` (PKCE) na token dostępu (1 h) i token odświeżania (do 30 dni od logowania).
6. Wywołania narzędzi idą do BedBooking w imieniu tej osoby; sesja BedBooking z logowania jest używana dalej,
   a po jej wygaśnięciu serwer loguje się ponownie tymi samymi poświadczeniami.

Endpointy: `/.well-known/oauth-authorization-server`, `/oauth/register`, `/oauth/authorize`, `/oauth/token`.

### Tokeny i stan

- Kod, token dostępu i token odświeżania to **zaszyfrowane JWT** (JWE `dir` + `A256GCM`) z loginem, skrótem hasła,
  poziomem dostępu i klientem. Klient nie może ich odczytać ani zmienić; nagłówek `typ` i odbiorca (`aud`) nie
  pozwalają użyć jednego rodzaju zamiast innego.
- Klucze pochodzą z `BEDBOOKING_SERVER_SECRET` (HKDF-SHA256, osobny klucz do tokenów, do rejestracji klientów
  i do TOTP każdego loginu). Na dysku serwer niczego nie zapisuje; po restarcie z tym samym sekretem tokeny
  działają dalej.
- **Rejestracja klienta** nie jest przechowywana: `client_id` zawiera ją podpisaną kluczem serwera (adresy powrotu,
  nazwa, sposób uwierzytelnienia). Klient poufny dostaje `client_secret` wyprowadzony z `client_id`.
- **Jednorazowość:** kod działa raz; token odświeżania jest wymieniany przy każdym użyciu i ponowne użycie starego
  jest odrzucane. Tokeny dostępu i odświeżania z jednego logowania tworzą **rodzinę** (claim `fam`); ponowne
  użycie zużytego tokenu odświeżania unieważnia całą rodzinę, także tokeny potomne wydane wcześniej (serwer nie
  wie, który z dwóch posiadaczy jest prawowity, więc oba muszą zalogować się ponownie). Inne logowania tego samego
  loginu działają dalej. Ostrzeżenie w logu podaje login, którego to dotyczy.
- **Okres tolerancji (30 s):** ten sam klient może ponownie przedstawić zużyty token odświeżania przez 30 s od
  pierwszego użycia i dostaje nową parę w tej samej rodzinie, bez unieważniania. Chroni to przed wylogowaniem po
  zgubionej odpowiedzi (ponowienie) albo przy dwóch równoległych odświeżeniach. Cena: złodziej, który użyje
  tokenu w ciągu 30 s od prawowitego klienta (lub odwrotnie), nie zostanie wykryty przy tej wymianie.
- **Ponowne użycie kodu:** kod przedstawiony drugi raz z poprawnym `code_verifier` (PKCE) unieważnia rodzinę
  tokenów wydanych za jego pierwszym użyciem (RFC 6749, 4.1.2). Powtórka bez weryfikatora jest tylko odrzucana —
  ktoś, kto zobaczył sam kod, nie może w ten sposób wylogować prawowitego klienta.
- Te listy są w pamięci. Po restarcie zużyty kod i tak już wygasł, ale **każdy** zużyty token odświeżania z tego
  logowania znów zostanie przyjęty i da nową parę, którą można dalej odświeżać; unieważnienie rodziny też ginie.
  Kto ma kopię starego tokenu, po restarcie może więc korzystać z dostępu równolegle z prawowitym klientem — ale
  najwyżej do końca logowania (niżej).
- **Czas życia logowania (30 dni):** żaden token z rodziny nie żyje dłużej niż 30 dni od logowania, od którego
  pochodzi (claim `sia`), choćby był odświeżany bez przerwy. Potem urządzenie musi zalogować się ponownie (z TOTP,
  jeśli włączony). Tokeny wydane przed wprowadzeniem `sia` liczą ten czas od własnego wystawienia.
- **Tokeny sprzed rodzin:** tokeny wydane przed wprowadzeniem claimu `fam` są każdy osobną rodziną. Unieważnienie
  takiego tokenu odświeżania obejmuje tokeny odnowione z niego, ale nie token dostępu wydany razem z nim — ten
  działa do swojego wygaśnięcia, najwyżej 1 h po wdrożeniu.
- **Wylogowanie wszystkich urządzeń:** zmiana `BEDBOOKING_SERVER_SECRET` (unieważnia też klucze TOTP). Usunięcie
  loginu z `BEDBOOKING_ALLOWED_USERS` odcina go od razu, także z ważnym tokenem. Zmiana hasła w BedBooking
  sprawia, że stare tokeny przestają działać przy następnym logowaniu serwera do BedBooking.

### Kto może się zalogować

- Tylko loginy z `BEDBOOKING_ALLOWED_USERS` (bez względu na wielkość liter). Bez tej listy każdy klient BedBooking
  mógłby używać twojego serwera jako bramy do własnego konta. Obcy login nie trafia do BedBooking w ogóle.
- Kilka osób z jednego konta BedBooking (jeśli BedBooking na to pozwala — pytanie 7 w ROADMAP) — każda swoim
  loginem; dziennik audytu pokazuje, kto co wywołał.

### Ochrona przed zgadywaniem haseł

Każda próba z poprawnym loginem to logowanie do BedBooking, a powtarzane błędy mogłyby zablokować konto. Dlatego:

- 5 nieudanych prób na login → blokada loginu na 15 minut (także dla poprawnego hasła); 30 nieudanych prób łącznie
  na loginach z listy → blokada logowania na 15 minut (zgadywanie po wielu loginach). Loginy spoza listy mają ten sam
  limit 5 prób (odpowiedzi nie zdradzają, który login jest na liście), ale nie liczą się do wspólnego limitu: nie
  trafiają do BedBooking, a inaczej każdy mógłby 30 wymyślonymi loginami zablokować logowanie wszystkim;
- hasła odrzuconego przez BedBooking serwer nie wysyła ponownie (ta sama zasada co w trybie lokalnym);
- przy włączonym TOTP zły kod kończy próbę przed BedBooking — bez kodu hasło w ogóle nie jest sprawdzane;
- komunikat błędu jest ten sam dla złego loginu, hasła i kodu.

Cena tej ochrony: kto zna dozwolony login, może go blokować, powtarzając 5 błędnych prób co 15 minut — nie da się
wtedy połączyć nowego urządzenia (już połączone działają dalej, bo odświeżanie tokenu nie przechodzi przez stronę
logowania). Ograniczenie liczby żądań `POST /oauth/authorize` w Cloudflare lub proxy utrudnia to z jednego adresu.

### Kod z aplikacji (TOTP)

Technicznie opcjonalny, ale **wymagany, gdy serwer jest dostępny z internetu** (BedBooking nie ma drugiego składnika
dla API): `BEDBOOKING_TOTP_REQUIRED=true`. Bez niego każdy, kto zna login, może sprawdzać w BedBooking 5 haseł na
15 minut (do 480 na dobę), a nie wiemy, po ilu nieudanych próbach BedBooking blokuje konto; z TOTP zły kod kończy
próbę przed BedBooking. Bez TOTP po czasie odpowiedzi da się też odróżnić login z listy (sprawdzany w BedBooking) od
obcego. Klucz każdego loginu jest wyprowadzony z `BEDBOOKING_SERVER_SECRET`, więc nie ma
czego przechowywać; pokazuje go polecenie:

```sh
bedbooking-mcp totp <login BedBooking>
# w Dockerze:
docker compose -f deploy/compose.yaml run --rm bedbooking-mcp totp <login> --config-file /run/secrets/bedbooking_env
```

Klucz wpisujesz ręcznie albo skanujesz kod QR z adresu `otpauth://` (np. `qrencode -t ansiutf8 "<adres>"`) w Google
Authenticator, Microsoft Authenticator, Aegis, 1Password, Bitwarden… Kod jest potrzebny przy logowaniu nowego
urządzenia, nie przy każdym użyciu. Ten sam kod działa raz; akceptowany jest kod bieżący i sąsiednie (±30 s).

### Dokąd może wrócić kod

Strona logowania wysyła kod tylko na adres zarejestrowany przez klienta, a rejestracja przyjmuje tylko:

- `https` na hosty z `BEDBOOKING_OAUTH_REDIRECT_HOSTS` (domyślnie `claude.ai`, `claude.com`),
- `http://localhost` / `127.0.0.1` / `[::1]` na dowolnym porcie (Claude Code i inne klienty na tym komputerze).

Bez tej listy ktoś mógłby zarejestrować klienta z własnym adresem powrotu i podesłać ci link do logowania — po
zalogowaniu kod (a z nim dostęp do konta) trafiłby do niego. Innych klientów (np. innego czatu z obsługą MCP)
dodajesz, dopisując ich host. Lista jest sprawdzana także przy każdym użyciu rejestracji, więc usunięcie hosta
unieważnia jego rejestracje.

### Strona logowania

Bez skryptów; wszystkie wartości z żądania są escapowane. Nagłówki: `Content-Security-Policy` (`default-src
'none'`, `form-action` tylko na serwer i adres powrotu, `frame-ancestors 'none'`), `X-Frame-Options: DENY`,
`Cache-Control: no-store`, `Referrer-Policy: same-origin`. Formularz przyjmuje `Origin` równy adresowi serwera;
inne strony nie mogą go wysłać. Przycisk „Odmów” wraca do klienta z `access_denied`.

## Zewnętrzny dostawca tożsamości (opcjonalny)

### Sprawdzenie tokenu

| # | Sprawdzenie | Odpowiedź przy błędzie |
|---|---|---|
| 1 | Podpis z JWKS wystawcy, tylko algorytmy asymetryczne; `iss` = wystawca, `aud` zawiera odbiorcę, wymagane `exp` i `sub`, tolerancja zegara 30 s | `401 error="invalid_token"` |
| 2 | `sub` na liście `BEDBOOKING_OAUTH_ALLOWED_SUBJECTS` — sam ważny token z tego samego dostawcy nie wystarcza | `403` |
| 3 | Co najmniej jeden zakres `bedbooking:*` (albo uprawnienie — niżej) | `403 error="insufficient_scope"` |

Używamy `sub`, a nie adresu e-mail: e-mail w wielu systemach można zmienić, `sub` jest stały.

### Zakresy

| Zakres | Najwyższy dozwolony poziom |
|---|---|
| `bedbooking:read` | odczyt |
| `bedbooking:write` | zapis (obejmuje odczyt) |
| `bedbooking:destructive` | usuwanie (obejmuje zapis i odczyt) |

Zakresy są czytane z `scope` (napis rozdzielony spacjami) lub `scp` (tablica). Metadane zasobu i nagłówek
`WWW-Authenticate` ogłaszają zakresy do poziomu dopuszczonego przez konfigurację serwera; dostawca może wydać mniej.
Te same nazwy wydaje wbudowane logowanie.

### Uprawnienia zamiast zakresów (`BEDBOOKING_OAUTH_ACCESS_CLAIM=permissions`)

Część dostawców nie pozwala definiować własnych zakresów OAuth. WorkOS AuthKit ogłasza tylko `openid profile email
offline_access`, a uprawnienia wydaje w tablicy `permissions` z roli użytkownika (RBAC). Dla takich dostawców:

- poziom dostępu czytany jest **tylko** z `permissions` (te same nazwy); `scope` i `scp` są wtedy pomijane, a w trybie
  domyślnym pomijane jest `permissions` — jedno źródło, bez sumowania;
- serwer **nie ogłasza** zakresów `bedbooking:*`, bo klient poprosiłby o nie dostawcę, a ten mógłby odrzucić
  logowanie (`invalid_scope`);
- token bez uprawnienia dostaje `403 access_denied`, nie `insufficient_scope` — trzeba zmienić rolę u dostawcy.

Uprawnienia należą wtedy do konta, nie do klienta: nie da się dać telefonowi mniej niż komputerowi.

### Przykład: WorkOS AuthKit

Wymagania wobec dowolnego dostawcy: tokeny dostępu JWT z `aud` = `BEDBOOKING_PUBLIC_URL` (parametr `resource`
z RFC 8707), rejestracja klientów MCP, zakresy albo uprawnienia `bedbooking:*`, wymuszony drugi składnik.
W panelu WorkOS (rzeczy oznaczone ⚠ wynikają z dokumentacji WorkOS, niesprawdzone):

1. **Connect → Configuration**: włącz *Client ID Metadata Documents* i *Dynamic Client Registration*.
2. **Resource Indicators**: dodaj dokładnie `BEDBOOKING_PUBLIC_URL` i oznacz go jako domyślny.
3. **Roles & Permissions**: uprawnienia `bedbooking:read`, `bedbooking:write` przypisane twojej roli.
   ⚠ Role mogą wymagać członkostwa w organizacji.
4. **Authentication**: wyłącz samodzielną rejestrację, wymuś MFA / passkey.
5. Identyfikator `user_…` do `BEDBOOKING_OAUTH_ALLOWED_SUBJECTS`, domena AuthKit do `BEDBOOKING_OAUTH_ISSUER`,
   `BEDBOOKING_OAUTH_ACCESS_CLAIM=permissions`. ⚠ Przy pierwszym połączeniu sprawdzić `iss` i `permissions`.

## Sprawdzenia każdego żądania

| # | Sprawdzenie | Odpowiedź przy błędzie |
|---|---|---|
| 1 | Nagłówek `Host` równy hostowi z `BEDBOOKING_PUBLIC_URL` (ochrona przed DNS rebinding) | `403` |
| 2 | Nagłówek `Origin`, jeśli jest: adres serwera (formularz logowania) albo `BEDBOOKING_HTTP_ALLOWED_ORIGINS` | `403` |
| 3 | Ścieżka: metadane zasobu, endpoint MCP, endpointy logowania (tryb wbudowany); inne | `404` |
| 4 | Endpoint MCP: `Authorization: Bearer <token>` (token tylko w nagłówku, nigdy w adresie) | `401` + `WWW-Authenticate` |
| 5 | Token według trybu (wyżej); login / `sub` nadal dozwolony | `401` / `403` |
| 6 | Tylko `POST`, `Content-Type: application/json`, ciało ≤ 1 MiB (logowanie: 16 KiB), poprawny JSON | `405` / `415` / `413` / `400` |

## Konfiguracja

Polecenie `bedbooking-mcp serve [opcje trybu]` przyjmuje te same opcje trybu co stdio (`--mode`, `--groups`…).
Ustawienia pochodzą ze zmiennych środowiskowych albo z pliku `.env` (`chmod 600`, właściciel, tylko znane klucze).
Ustawienie z drugiego trybu (np. `BEDBOOKING_SERVER_SECRET` razem z `BEDBOOKING_OAUTH_ISSUER`) zatrzymuje start —
inaczej zostałoby po cichu pominięte.

Wspólne:

| Zmienna | Wymagana | Znaczenie |
|---|---|---|
| `BEDBOOKING_PUBLIC_URL` | tak | Adres endpointu MCP widziany przez klientów, np. `https://mcp.example.com/mcp`. Musi być `https` (wyjątek: `localhost` / `127.0.0.1` do testów). Określa ścieżkę endpointu, oczekiwany `Host` i (tryb wbudowany) adres serwera autoryzacji |
| `BEDBOOKING_HTTP_HOST` | nie | Adres nasłuchu; domyślnie `127.0.0.1`. Inny niż pętla zwrotna (np. `0.0.0.0` w kontenerze) — ostrzeżenie w logu |
| `BEDBOOKING_HTTP_PORT` | nie | Port; domyślnie `8787` |
| `BEDBOOKING_HTTP_ALLOWED_ORIGINS` | nie | Dozwolone nagłówki `Origin` klientów w przeglądarce (dokładne wartości, np. `https://inspector.example.com`) |

Logowanie przez BedBooking:

| Zmienna | Wymagana | Znaczenie |
|---|---|---|
| `BEDBOOKING_SERVER_SECRET` | tak | Co najmniej 32 losowe bajty w base64: `openssl rand -base64 32`. Sekret jak hasło; jego zmiana wylogowuje wszystkie urządzenia i zmienia klucze TOTP |
| `BEDBOOKING_ALLOWED_USERS` | tak | Loginy BedBooking, które mogą się zalogować, rozdzielone przecinkami |
| `BEDBOOKING_TOTP_REQUIRED` | nie | `true` — przy logowaniu wymagany kod z aplikacji; domyślnie `false`. Przy serwerze dostępnym z internetu ustaw `true` |
| `BEDBOOKING_OAUTH_REDIRECT_HOSTS` | nie | Hosty, na które może wrócić kod; domyślnie `claude.ai,claude.com` (localhost zawsze) |

Poświadczeń BedBooking (`BEDBOOKING_USERNAME`, `auth login`) ten tryb nie używa.

Zewnętrzny dostawca:

| Zmienna | Wymagana | Znaczenie |
|---|---|---|
| `BEDBOOKING_OAUTH_ISSUER` | tak | Wystawca tokenów (`https`); jego obecność wybiera ten tryb |
| `BEDBOOKING_OAUTH_ALLOWED_SUBJECTS` | tak | Lista dozwolonych `sub`, rozdzielona przecinkami |
| `BEDBOOKING_OAUTH_AUDIENCE` | nie | Oczekiwany `aud`; domyślnie `BEDBOOKING_PUBLIC_URL` |
| `BEDBOOKING_OAUTH_JWKS_URL` | nie | Adres JWKS (`https`); domyślnie z metadanych wystawcy |
| `BEDBOOKING_OAUTH_ACCESS_CLAIM` | nie | `scope` (domyślnie; `scope` / `scp`) albo `permissions` (claim RBAC, np. WorkOS AuthKit) |

Brak lub błąd którejkolwiek wymaganej wartości zatrzymuje start (kod 2). W trybie zewnętrznym niedostępne metadane
wystawcy przy starcie też zatrzymują start; menedżer usług (systemd, Docker) ponowi próbę.

## Ochrona sieci i procesu

- **TLS kończy reverse proxy** (Apache, Caddy, nginx); serwer nasłuchuje tylko na `127.0.0.1`. Proxy przekazuje
  oryginalny `Host` (Apache: `ProxyPreserveHost On`, Caddy domyślnie, nginx: `proxy_set_header Host $host`). Host
  serwera powinien być przeznaczony tylko dla niego (np. `mcp.example.com`): serwer odpowiada na ścieżkach
  w korzeniu (`/oauth/*`, `/.well-known/*`).
- Limity w serwerze: ciało ≤ 1 MiB, nagłówki 10 s, całe żądanie 120 s; limity prób logowania (wyżej).
- Ograniczanie liczby żądań: dodatkowo w proxy / Cloudflare.
- Proces jako osobny użytkownik bez powłoki albo kontener bez roota z systemem plików tylko do odczytu; konfiguracja
  w pliku `.env` (`chmod 600`) lub w mechanizmie sekretów systemd/Dockera.

## Audyt

Każde wywołanie narzędzia przez HTTP zapisuje na stderr linię `audit` z: kim jest użytkownik (login BedBooking
albo `sub`), nazwą klienta, nazwą narzędzia, poziomem dostępu i wynikiem (`ok` / `error`). Logowanie zapisuje
`signed in` / `sign-in refused` z powodem, rejestracja klienta — `client registered` z nazwą i hostem powrotu.
Nie logujemy haseł, kodów, tokenów, argumentów narzędzi ani treści odpowiedzi (dane gości).

## Model zagrożeń (uzupełnienie [SECURITY.md](SECURITY.md))

| Zagrożenie | Ograniczenie |
|---|---|
| Serwer dostępny z internetu: skanowanie, nieuwierzytelnione żądania | Bez tokenu dostępne są tylko metadane i strona logowania; endpoint MCP odpowiada `401` przed odczytaniem ciała |
| Zgadywanie hasła na stronie logowania, blokada konta BedBooking | Lista dozwolonych loginów przed BedBooking, limity prób, odrzucone hasło nie jest wysyłane ponownie, TOTP przed BedBooking (wymagany przy serwerze z internetu) |
| Blokowanie logowania przez obcych (odmowa usługi) | Loginy spoza listy nie liczą się do wspólnego limitu; dozwolony login można blokować najwyżej na 15 minut naraz, połączone urządzenia działają dalej; limit żądań w Cloudflare / proxy |
| Wyciek hasła BedBooking (np. to samo hasło gdzie indziej) | Opcjonalny TOTP; bez niego zdalny dostęp jest tak bezpieczny jak hasło — jak panel BedBooking |
| Podsunięty link logowania z obcym adresem powrotu | Adresy powrotu tylko na `BEDBOOKING_OAUTH_REDIRECT_HOSTS` i localhost; strona pokazuje, dokąd wrócisz |
| Przechwycony kod autoryzacji | PKCE `S256` wymagane, kod jednorazowy, 60 s, związany z klientem i adresem powrotu |
| Podrobiony lub zmieniony token / `client_id` | Tokeny szyfrowane i uwierzytelniane (A256GCM), `client_id` podpisany (HMAC); klucze z sekretu serwera |
| Kradzież tokenu (np. zgubiony telefon) | Token dostępu 1 h; odświeżanie z rotacją; wylogowanie przez zmianę sekretu albo usunięcie loginu z listy; uprawnienia wybrane dla tego urządzenia ograniczają szkody |
| Wyciek `BEDBOOKING_SERVER_SECRET` razem z tokenem | Daje skrót hasła BedBooking — sekret chroniony jak hasło (plik `chmod 600`, sekret Dockera) |
| Clickjacking, CSRF logowania, XSS | `frame-ancestors 'none'`, sprawdzanie `Origin`, escapowanie, brak skryptów, CSP |
| Token innej aplikacji lub innego użytkownika (tryb zewnętrzny) | Sprawdzenie `aud` (RFC 8707) i lista dozwolonych `sub` |
| Podrobiony JWT, `alg: none`, pomylenie kluczy HMAC/RSA (tryb zewnętrzny) | Tylko algorytmy asymetryczne, klucze wyłącznie z JWKS wystawcy pobieranego przez HTTPS |
| DNS rebinding / żądania z przeglądarki | Sprawdzanie `Host` i `Origin`, nasłuch na pętli zwrotnej |
| Prompt injection przez dane gości przy zdalnym agencie | Jak w trybie lokalnym, a dodatkowo uprawnienia per urządzenie; zalecane: zdalnie `read-write` bez `--allow-destructive`, telefon tylko z odczytem |
| Wyczerpanie zasobów | Limity rozmiaru i czasu, ograniczona liczba sesji BedBooking w pamięci, limit żądań w proxy |

## Czego (jeszcze) nie ma

- Client ID Metadata Documents we wbudowanym logowaniu — tylko rejestracja dynamiczna (RFC 7591).
- Unieważnienia pojedynczego urządzenia bez zmiany sekretu (wymagałoby zapisu stanu).
- Tokenów nieprzezroczystych (introspekcja RFC 7662) w trybie zewnętrznym — dostawca musi wydawać JWT.
- Statycznych tokenów dla skryptów bez przeglądarki.
- Strumienia SSE i powiadomień serwera — serwer ich nie używa.

## Wdrożenie

Gotowe pliki są w katalogu [`deploy/`](../deploy/). Opis dla serwera z Linuksem, Apache (mod_proxy) za Cloudflare
i Dockerem; Caddy i nginx działają tak samo (proxy na `127.0.0.1:8787` z zachowanym `Host`).

### Konfiguracja serwera

Wzór: [`deploy/bedbooking.env.example`](../deploy/bedbooking.env.example). Minimum dla logowania przez BedBooking:

```sh
BEDBOOKING_MODE=read-write
BEDBOOKING_PUBLIC_URL=https://mcp.example.com/mcp
BEDBOOKING_SERVER_SECRET=...          # openssl rand -base64 32
BEDBOOKING_ALLOWED_USERS=twoj-login@example.com
BEDBOOKING_TOTP_REQUIRED=true         # wymagane przy serwerze z internetu
```

### Docker

[`Dockerfile`](../Dockerfile) buduje obraz z samymi zależnościami produkcyjnymi, uruchamiany jako `node`
(uid 1000), domyślnie `serve`. [`deploy/compose.yaml`](../deploy/compose.yaml): system plików tylko do odczytu,
bez uprawnień (`cap_drop: ALL`, `no-new-privileges`), limity pamięci i procesów, port opublikowany tylko na
`127.0.0.1:8787` hosta. Plik konfiguracji trafia do kontenera jako sekret (`--config-file
/run/secrets/bedbooking_env`), nie jako zmienne środowiskowe widoczne w `docker inspect`; musi należeć do uid 1000
i mieć `chmod 600` (serwer sprawdza to przy starcie).

```sh
git clone https://github.com/krzysztof-p5/bedbooking-mcp.git && cd bedbooking-mcp
cp deploy/bedbooking.env.example deploy/bedbooking.env     # uzupełnij; git i Docker go pomijają (*.env)
sudo chown 1000:1000 deploy/bedbooking.env && chmod 600 deploy/bedbooking.env
docker compose -f deploy/compose.yaml up -d --build
docker compose -f deploy/compose.yaml logs -f
# klucz do aplikacji uwierzytelniającej (TOTP):
docker compose -f deploy/compose.yaml run --rm bedbooking-mcp totp <login> --config-file /run/secrets/bedbooking_env
```

Do lokalnych prób (np. Claude Code na tym samym komputerze) wystarczy `BEDBOOKING_PUBLIC_URL=http://localhost:8787/mcp`;
claude.ai wymaga adresu osiągalnego z internetu.

### systemd (bez Dockera)

Jako osobny użytkownik `bedbooking` bez powłoki: `npm ci && npm run build`, konfiguracja w
`~/.config/bedbooking-mcp/.env` (`chmod 600`), jednostka [`deploy/systemd/bedbooking-mcp.service`](../deploy/systemd/bedbooking-mcp.service)
z utwardzeniem (`ProtectSystem=strict`, `NoNewPrivileges`, filtr wywołań systemowych).

### Apache i Cloudflare

[`deploy/apache/bedbooking-mcp.conf`](../deploy/apache/bedbooking-mcp.conf) (`a2enmod ssl proxy proxy_http headers`):

- `ProxyPreserveHost On` — serwer porównuje `Host` z `BEDBOOKING_PUBLIC_URL`; bez tego każde żądanie dostanie `403`;
- cały host trafia do serwera (endpoint MCP, metadane, `/oauth/*`); nieznane ścieżki serwer kończy `404`;
- `ProxyTimeout 130` (dłużej niż limit żądania w serwerze); nagłówek `Authorization` mod_proxy przekazuje bez zmian.

Cloudflare:

- rekord DNS `mcp` **proxied**, SSL/TLS w trybie **Full (strict)** z certyfikatem *Origin CA* na Apache;
  opcjonalnie *Authenticated Origin Pulls* (zakomentowane linie w konfiguracji) albo zapora wpuszczająca na 443
  tylko adresy Cloudflare — inaczej da się obejść Cloudflare, łącząc się wprost z IP serwera;
- **wyjątek w WAF dla tego hosta** od *Bot Fight Mode*, blokowania botów AI i wyzwań (challenge) dla `/mcp`,
  `/oauth/token`, `/oauth/register` i `/.well-known/*`: łączą się z nimi serwery Anthropic i programy, które nie
  przejdą wyzwania JavaScript. Strona logowania (`/oauth/authorize`) otwiera się w twojej przeglądarce;
- ograniczenie liczby żądań (*Rate limiting rules*), np. dla `/oauth/authorize` metodą `POST`;
- Cloudflare przerywa odpowiedź po 100 s, czyli przed limitem serwera (120 s) — przy narzędziach to wystarczy.

### Klienci

- **claude.ai** (także aplikacja mobilna i Desktop): *Settings → Connectors → Add custom connector*, adres
  `https://mcp.example.com/mcp`; otworzy się strona logowania serwera.
  Przy wyborze klienta OAuth: **„Automatic registration (DCR)”** — serwer nie obsługuje CIMD ani klientów
  zakładanych ręcznie. Sprawdzone 2026-12-16 (rejestracja, logowanie, narzędzia odczytu).
- **Claude Code:** `claude mcp add --transport http bedbooking https://mcp.example.com/mcp`, potem `/mcp` →
  uwierzytelnienie.
- **ChatGPT** (stan dokumentacji OpenAI z 2026-12-16): własne serwery MCP tylko w planach Business i
  Enterprise/Edu i tylko w przeglądarce — **nie w aplikacji mobilnej**. Dodanie: `https://chatgpt.com/plugins` →
  *+ → Add custom MCP server*, uwierzytelnianie OAuth. Wymaga dopisania `chatgpt.com` do
  `BEDBOOKING_OAUTH_REDIRECT_HOSTS` (adres powrotu `https://chatgpt.com/connector_platform_oauth_redirect`).
  Rejestracja przez DCR sprawdzona lokalnie; pełnego logowania z ChatGPT nie sprawdzano.

Konektory claude.ai i ChatGPT łączą się z serwerem z chmury dostawcy, a nie z telefonu, więc serwer musi być
osiągalny z internetu przez `https` — adres z sieci lokalnej nie wystarczy. VPN lub Tailscale wystarczy tylko
klientom uruchamianym na własnych urządzeniach.

### Test bez własnej domeny

Do krótkiej próby wystarczy tymczasowy tunel Cloudflare (bez konta i instalacji):

```sh
bedbooking-mcp serve --config-file bedbooking.env     # BEDBOOKING_HTTP_PORT=8787
docker run --rm cloudflare/cloudflared tunnel --no-autoupdate --url http://host.docker.internal:8787
```

Tunel poda adres `https://….trycloudflare.com` — wpisz go z `/mcp` jako `BEDBOOKING_PUBLIC_URL` i zrestartuj
serwer. Nie podmieniaj nagłówka `Host` w tunelu (`--http-host-header`): serwer sprawdza, że zgadza się z
publicznym adresem. Tunel nie ma gwarancji działania — Cloudflare może go zamknąć po kilku godzinach (klient
dostaje `503`), a nowy tunel ma nowy adres, więc konektor trzeba dodać od nowa. Nowy adres bywa przez pierwsze
minuty nieznany w DNS. Na czas testu strona logowania jest dostępna z internetu, więc lista dozwolonych loginów
musi być krótka, a po teście tunel i serwer należy zatrzymać.

### Lista kontrolna pierwszego połączenia

1. `curl https://mcp.example.com/.well-known/oauth-protected-resource/mcp` — JSON z `resource` i
   `authorization_servers: ["https://mcp.example.com"]` (przez Cloudflare, nie wprost na IP).
2. `curl https://mcp.example.com/.well-known/oauth-authorization-server` — metadane z `/oauth/…`.
3. `curl -i -X POST https://mcp.example.com/mcp` — `401` z `WWW-Authenticate: Bearer resource_metadata=…`.
4. Claude Code → `/mcp` → strona logowania → login BedBooking (+ kod) → „Tylko odczyt”; w logu `signed in`, potem
   `audit` z twoim loginem po wywołaniu narzędzia.
5. Jeśli coś nie działa: powód w logu (`request rejected`, `sign-in refused`, `Host`) — poprawić konfigurację,
   nie osłabiać sprawdzeń.
6. claude.ai w przeglądarce, potem w aplikacji mobilnej.
