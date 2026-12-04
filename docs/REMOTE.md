# Dostęp zdalny (Streamable HTTP + OAuth 2.1)

Cel: jeden serwer `bedbooking-mcp` na serwerze właściciela, dostępny po zalogowaniu z każdego klienta MCP
(claude.ai w przeglądarce i aplikacji mobilnej, Claude Desktop, Claude Code, inne agenty) bez instalowania
czegokolwiek na urządzeniach. Tryb lokalny (stdio) zostaje bez zmian i nadal jest domyślny.

## Standardy

| Element | Standard |
|---|---|
| Transport | MCP **Streamable HTTP** (jeden endpoint, `POST` z JSON-RPC) |
| Autoryzacja | Specyfikacja autoryzacji MCP: **OAuth 2.1**, serwer MCP jest *resource serverem* |
| Wskazanie serwera autoryzacji | RFC 9728 — Protected Resource Metadata (`/.well-known/oauth-protected-resource…`) i nagłówek `WWW-Authenticate` z `resource_metadata` |
| Metadane serwera autoryzacji | RFC 8414 / OpenID Connect Discovery |
| Wiązanie tokenu z serwerem | RFC 8707 — Resource Indicators; serwer sprawdza `aud` |
| Rejestracja klientów | Dynamic Client Registration (RFC 7591) albo Client ID Metadata Documents — obsługuje **dostawca tożsamości**, nie ten serwer |
| Format tokenu | JWT podpisany asymetrycznie (RFC 9068), klucze z JWKS dostawcy |

## Architektura

```
klient MCP ──HTTPS──> reverse proxy (TLS, HSTS, limity) ──HTTP──> bedbooking-mcp serve (127.0.0.1:8787)
    │                                                                 │  sprawdza JWT (JWKS dostawcy)
    └──logowanie (OAuth 2.1 + PKCE)──> dostawca tożsamości            │  poświadczenia BedBooking tylko tutaj
                                       (Keycloak, Authentik, Auth0…)  └──HTTPS──> api.bed-booking.com
```

Decyzje:

1. **Serwer nie jest serwerem autoryzacji.** Logowanie, drugi składnik (passkey/TOTP), rejestracja klientów,
   refresh tokeny i ich unieważnianie robi zewnętrzny dostawca tożsamości. Pisanie własnego serwera OAuth to
   duża powierzchnia ataku bez korzyści dla jednego użytkownika. Serwer MCP tylko **weryfikuje** tokeny.
2. **Niezależność od dostawcy.** Konfiguracja to adres wystawcy (`issuer`); adres JWKS serwer odczytuje z metadanych
   wystawcy (RFC 8414, potem OIDC Discovery) albo z jawnej opcji. Działa z każdym dostawcą, który wydaje tokeny
   dostępu w formacie JWT z `aud` ustawionym na adres serwera MCP.
3. **Bezstanowy transport.** Każde żądanie `POST` jest obsługiwane przez nową instancję serwera MCP, zbudowaną
   dla uprawnień z tego tokenu. Nie ma sesji (`Mcp-Session-Id`), więc nie ma czego przejąć ani unieważniać;
   `GET` (strumień SSE) i `DELETE` dostają `405`. Odpowiedzi są zwykłym JSON-em.
4. **Brak przekazywania tokenu (token passthrough).** Token klienta MCP nigdy nie trafia do BedBooking. Serwer
   loguje się do BedBooking własnymi poświadczeniami, tak jak w trybie stdio (jeden `TokenManager` na proces).
5. **Uprawnienia = część wspólna konfiguracji serwera i zakresów tokenu.** Token nie może dać więcej, niż pozwala
   konfiguracja serwera (`--mode`, `--groups`, `--deny-tools`, `--allow-destructive`).

## Uwierzytelnienie i autoryzacja żądania

Kolejność sprawdzeń dla każdego żądania:

| # | Sprawdzenie | Odpowiedź przy błędzie |
|---|---|---|
| 1 | Nagłówek `Host` równy hostowi z `BEDBOOKING_PUBLIC_URL` (ochrona przed DNS rebinding) | `403` |
| 2 | Nagłówek `Origin`, jeśli jest, na liście `BEDBOOKING_HTTP_ALLOWED_ORIGINS` (domyślnie pusta — żądania z przeglądarek są odrzucane) | `403` |
| 3 | Ścieżka: metadane zasobu (`GET`) albo endpoint MCP; inne | `404` |
| 4 | `Authorization: Bearer <JWT>` (token tylko w nagłówku, nigdy w adresie) | `401` + `WWW-Authenticate` |
| 5 | Podpis z JWKS wystawcy, tylko algorytmy asymetryczne; `iss` = wystawca, `aud` zawiera odbiorcę, wymagane `exp` i `sub`, tolerancja zegara 30 s | `401 error="invalid_token"` |
| 6 | `sub` na liście `BEDBOOKING_OAUTH_ALLOWED_SUBJECTS` — sam ważny token z tego samego dostawcy nie wystarcza | `403` |
| 7 | Co najmniej jeden zakres `bedbooking:*` | `403 error="insufficient_scope"` |
| 8 | Tylko `POST`, `Content-Type: application/json`, ciało ≤ 1 MiB, poprawny JSON | `405` / `415` / `413` / `400` |

Używamy `sub`, a nie adresu e-mail: e-mail w wielu systemach można zmienić, `sub` jest stały.

### Zakresy

| Zakres | Najwyższy dozwolony poziom |
|---|---|
| `bedbooking:read` | odczyt |
| `bedbooking:write` | zapis (obejmuje odczyt) |
| `bedbooking:destructive` | usuwanie (obejmuje zapis i odczyt) |

Zakresy są czytane z `scope` (napis rozdzielony spacjami) lub `scp` (tablica). Poziom z tokenu zawęża konfigurację:
przy `bedbooking:read` serwer działa dla tego żądania jak w `--mode read-only`, przy `bedbooking:write` — jak bez
`--allow-destructive`. Zawężona konfiguracja trafia zarówno do rejestracji narzędzi, jak i do strażnika w kliencie
HTTP (obrona w głąb jak w [ACCESS-MODES.md](ACCESS-MODES.md)). `bedbooking_server_info` pokazuje uprawnienia tego
żądania.

Metadane zasobu i nagłówek `WWW-Authenticate` ogłaszają zakresy do poziomu dopuszczonego przez konfigurację
serwera (np. dla `--mode read-write` bez `--allow-destructive`: `bedbooking:read bedbooking:write`). Dostawca
tożsamości może wydać mniej — tak ogranicza się np. telefon do odczytu.

## Konfiguracja

Polecenie `bedbooking-mcp serve [opcje trybu]` przyjmuje te same opcje trybu co stdio (`--mode`, `--groups`…).
Ustawienia zdalne pochodzą ze zmiennych środowiskowych albo z pliku `.env` (te same twarde warunki co dziś:
`chmod 600`, właściciel, tylko znane klucze):

| Zmienna | Wymagana | Znaczenie |
|---|---|---|
| `BEDBOOKING_PUBLIC_URL` | tak | Adres endpointu MCP widziany przez klientów, np. `https://mcp.example.com/mcp`. Musi być `https` (wyjątek: `localhost` / `127.0.0.1` do testów). Określa ścieżkę endpointu i oczekiwany `Host` |
| `BEDBOOKING_OAUTH_ISSUER` | tak | Wystawca tokenów (`https`) |
| `BEDBOOKING_OAUTH_ALLOWED_SUBJECTS` | tak | Lista dozwolonych `sub`, rozdzielona przecinkami |
| `BEDBOOKING_OAUTH_AUDIENCE` | nie | Oczekiwany `aud`; domyślnie `BEDBOOKING_PUBLIC_URL` |
| `BEDBOOKING_OAUTH_JWKS_URL` | nie | Adres JWKS (`https`); domyślnie z metadanych wystawcy |
| `BEDBOOKING_HTTP_HOST` | nie | Adres nasłuchu; domyślnie `127.0.0.1`. Inny niż pętla zwrotna (np. `0.0.0.0` w kontenerze) — ostrzeżenie w logu |
| `BEDBOOKING_HTTP_PORT` | nie | Port; domyślnie `8787` |
| `BEDBOOKING_HTTP_ALLOWED_ORIGINS` | nie | Dozwolone nagłówki `Origin` (dokładne wartości, np. `https://inspector.example.com`) |

Brak lub błąd którejkolwiek wymaganej wartości zatrzymuje start (kod 2), tak jak błędna konfiguracja trybu.
Niedostępne metadane wystawcy przy starcie też zatrzymują start; menedżer usług (systemd, Docker) ponowi próbę.

## Ochrona sieci i procesu

- **TLS kończy reverse proxy** (Caddy, nginx); serwer nasłuchuje tylko na `127.0.0.1`. Proxy przekazuje
  oryginalny `Host` (Caddy domyślnie, nginx: `proxy_set_header Host $host`) i ścieżki
  `/.well-known/oauth-protected-resource*` oraz endpoint MCP.
- Limity w serwerze: ciało ≤ 1 MiB, nagłówki 10 s, całe żądanie 120 s (narzędzie może wykonać dwa wywołania API
  po 30 s i zalogowanie).
- Ograniczanie liczby żądań: w proxy. Zgadnięcie podpisanego tokenu jest niewykonalne, więc limit chroni przed
  wyczerpaniem zasobów, nie przed łamaniem haseł — logowanie i jego blokady są po stronie dostawcy tożsamości.
- Proces jako osobny użytkownik bez powłoki albo kontener bez roota z systemem plików tylko do odczytu;
  poświadczenia BedBooking w pliku `.env` (`chmod 600`) lub w mechanizmie sekretów systemd/Dockera.

## Audyt

Każde wywołanie narzędzia przez HTTP zapisuje na stderr linię `audit` z: `sub`, identyfikatorem klienta
(`client_id` lub `azp` z tokenu), nazwą narzędzia, poziomem dostępu i wynikiem (`ok` / `error`). Odrzucone
żądania są logowane z powodem (bez tokenu). Nie logujemy argumentów narzędzi ani treści odpowiedzi — zawierają
dane gości.

## Model zagrożeń (uzupełnienie [SECURITY.md](SECURITY.md))

| Zagrożenie | Ograniczenie |
|---|---|
| Serwer dostępny z internetu: skanowanie, nieuwierzytelnione żądania | Bez ważnego tokenu dostępne są tylko publiczne metadane zasobu; endpoint MCP odpowiada `401` przed odczytaniem ciała |
| Token wydany temu samemu dostawcy dla innej aplikacji lub innego użytkownika | Sprawdzenie `aud` (RFC 8707) i lista dozwolonych `sub` |
| Podrobiony token, `alg: none`, pomylenie kluczy HMAC/RSA | Tylko algorytmy asymetryczne, klucze wyłącznie z JWKS wystawcy pobieranego przez HTTPS |
| Kradzież tokenu (np. zgubiony telefon) | Krótki czas życia tokenów i unieważnienie klienta/sesji u dostawcy; zakres tokenu ogranicza szkody |
| DNS rebinding / żądania z przeglądarki | Sprawdzanie `Host` i `Origin`, nasłuch na pętli zwrotnej |
| Prompt injection przez dane gości przy zdalnym agencie | Jak w trybie lokalnym, a dodatkowo zakresy per klient; zalecane: zdalnie `read-write` bez `--allow-destructive`, telefon tylko z `bedbooking:read` |
| Wyciek poświadczeń BedBooking | Nie opuszczają serwera; brak przekazywania tokenu; redakcja logów obejmuje nagłówki `Authorization` |
| Wyczerpanie zasobów | Limity rozmiaru i czasu w serwerze, limit żądań w proxy |

## Czego (jeszcze) nie ma

- Tokenów nieprzezroczystych (introspekcja RFC 7662) — dostawca musi wydawać JWT.
- Statycznych tokenów dla skryptów bez przeglądarki. Claude Code obsługuje OAuth; gdyby były potrzebne, to osobna
  decyzja z wąskim zakresem i datą ważności.
- Strumienia SSE i powiadomień serwera — serwer ich nie używa.

## Wdrożenie (przykład)

### Dostawca tożsamości

Wymagania wobec dostawcy:

- wydaje tokeny dostępu JWT z `aud` = `BEDBOOKING_PUBLIC_URL` (parametr `resource` z RFC 8707 albo stała
  „audience" API skonfigurowana u dostawcy),
- obsługuje rejestrację klientów MCP (Dynamic Client Registration lub Client ID Metadata Documents) albo
  pozwala ręcznie dodać klienta z identyfikatorem wpisywanym w kliencie MCP,
- ma zakresy `bedbooking:read`, `bedbooking:write` (i ewentualnie `bedbooking:destructive`),
- wymusza drugi składnik przy logowaniu właściciela.

`sub` właściciela odczytasz z dowolnego wydanego tokenu (np. w panelu dostawcy) i wpiszesz do
`BEDBOOKING_OAUTH_ALLOWED_SUBJECTS`.

### Serwer

```sh
# jako osobny użytkownik, np. bedbooking
git clone https://github.com/krzysztof-p5/bedbooking-mcp.git && cd bedbooking-mcp
npm ci && npm run build
install -m 600 /dev/null ~/.config/bedbooking-mcp/.env
```

`~/.config/bedbooking-mcp/.env`:

```sh
BEDBOOKING_USERNAME=...
BEDBOOKING_PASSWORD_SHA1=...
BEDBOOKING_MODE=read-write
BEDBOOKING_PUBLIC_URL=https://mcp.example.com/mcp
BEDBOOKING_OAUTH_ISSUER=https://auth.example.com/realms/bedbooking
BEDBOOKING_OAUTH_ALLOWED_SUBJECTS=...
```

Jednostka systemd (`/etc/systemd/system/bedbooking-mcp.service`):

```ini
[Service]
User=bedbooking
WorkingDirectory=/home/bedbooking/bedbooking-mcp
ExecStart=/usr/bin/node dist/cli.js serve
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=true
PrivateDevices=true
RestrictAddressFamilies=AF_INET AF_INET6
SystemCallFilter=@system-service
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
```

Caddy (`Caddyfile`) — certyfikat TLS i HSTS:

```
mcp.example.com {
	header Strict-Transport-Security "max-age=31536000"
	@mcp path /mcp /.well-known/oauth-protected-resource /.well-known/oauth-protected-resource/*
	handle @mcp {
		reverse_proxy 127.0.0.1:8787
	}
	handle {
		respond 404
	}
}
```

### Klienci

- **claude.ai** (także aplikacja mobilna i Desktop): *Settings → Connectors → Add custom connector*, adres
  `https://mcp.example.com/mcp`; logowanie u dostawcy tożsamości.
- **Claude Code:** `claude mcp add --transport http bedbooking https://mcp.example.com/mcp`, potem `/mcp` →
  uwierzytelnienie.

Konektory claude.ai łączą się z serwerem z infrastruktury Anthropic, więc serwer musi być osiągalny z internetu —
VPN lub Tailscale wystarczy tylko klientom uruchamianym na własnych urządzeniach.
