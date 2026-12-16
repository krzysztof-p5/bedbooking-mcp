# Bezpieczeństwo i przechowywanie poświadczeń

## Jak uwierzytelnia się API

BedBooking nie ma kluczy API ani OAuth dla aplikacji zewnętrznych — jedyną metodą jest login i hasło konta:

```
POST https://api.bed-booking.com/api/v2/authorize
Authorization: Basic base64(username + ":" + sha1(password))
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials
```

Odpowiedź zawiera `access_token` ważny 3600 s, wysyłany potem jako `Authorization: Bearer <token>`.

Wnioski projektowe:

- Serwer potrzebuje **loginu i `sha1(hasła)`** — samo hasło jawne nie jest potrzebne po zalogowaniu.
- Poświadczenia dają **pełny dostęp do konta** (API nie zna zakresów), więc ograniczanie uprawnień musi
  zapewnić sam serwer MCP — patrz [ACCESS-MODES.md](ACCESS-MODES.md).

## Przechowywanie loginu i hasła

### Podstawowe: systemowy magazyn poświadczeń

| System | Magazyn |
|---|---|
| Windows | Credential Manager (DPAPI, powiązany z kontem użytkownika) |
| macOS | Keychain |
| Linux | Secret Service (GNOME Keyring / KWallet / KeePassXC) — wymagany, bez cichego zapasu |

- Wpis: usługa `bedbooking-mcp`, konto = nazwa profilu (domyślnie `default`),
  wartość = `{"username": "...", "passwordSha1": "..."}`.
- **Zapisujemy `sha1(hasła)`, nie hasło jawne.** Skrót wystarcza do logowania w API, więc nadal jest sekretem
  i nie zastępuje ochrony magazynu — ale wyciek nie ujawnia samego hasła, które użytkownik mógł powtórzyć
  w innych serwisach. (SHA-1 bez soli nie chroni słabego hasła przed złamaniem; to ograniczenie API.)
- Na Linuksie biblioteka bez Secret Service po cichu zapisuje do keyringu jądra (keyutils). Taki wpis znika
  po restarcie i jest powiązany z sesją logowania, więc `auth login` zgłaszałby sukces, a serwer uruchomiony
  przez klienta MCP nie widziałby poświadczeń. Dlatego wymuszamy Secret Service (`{ linux: { store:
  'secret-service' } }`): bez niego `auth login` kończy się błędem **przed** pytaniem o hasło i wskazuje plik
  `.env`.
- Biblioteka: `@napi-rs/keyring` (prekompilowane binaria, bez `node-gyp`); sprawdzona na Windows, na macOS
  i Linuksie jeszcze nie. Ładowana dopiero przy pierwszym użyciu, więc jej brak nie blokuje pracy ze zmiennymi
  środowiskowymi. `keytar` odpada — projekt zarchiwizowany.

### Zapasowe: zmienne środowiskowe i plik `.env`

Dla środowisk bez magazynu (CI, kontener, serwer bez sesji graficznej):

- `BEDBOOKING_USERNAME`
- `BEDBOOKING_PASSWORD_SHA1` (zalecane) albo `BEDBOOKING_PASSWORD`

Te same zmienne (oraz opcje z [ACCESS-MODES.md](ACCESS-MODES.md)) można trzymać w pliku `.env`:
`--config-file <ścieżka>`, a bez tej opcji — poza Windows — `$XDG_CONFIG_HOME/bedbooking-mcp/.env`
(domyślnie `~/.config/bedbooking-mcp/.env`). Plik jest wyjątkiem od zasady „żadnego pliku z hasłem",
więc obowiązują twarde warunki — serwer odmawia startu, gdy któryś nie jest spełniony:

- plik należy do bieżącego użytkownika i nikt inny nie może go czytać ani zapisywać (`chmod 600`, jak klucz ssh);
  na Windows uprawnień nie sprawdzamy, dlatego nie ma tam domyślnej lokalizacji;
- **tylko skrót** `BEDBOOKING_PASSWORD_SHA1` — `BEDBOOKING_PASSWORD` w pliku jest odrzucane, żeby hasło
  jawne nigdy nie leżało na dysku;
- tylko znane klucze `BEDBOOKING_*` — literówka lub obca zmienna (np. `NODE_OPTIONS`) to błąd, nie cichy
  domyślny stan;
- domyślna lokalizacja jest poza repozytorium (nie da się jej przypadkiem zacommitować); `.env*` jest
  i tak w `.gitignore`;
- komunikaty błędów podają ścieżkę i nazwy kluczy, nigdy wartości.

Skrót hasła w pliku chroni gorzej niż magazyn systemowy (każdy proces tego użytkownika i każda kopia zapasowa
katalogu domowego go widzi), ale lepiej niż sekcja `env` w konfiguracji klienta MCP, która bywa
synchronizowana i udostępniana.

Kolejność: magazyn systemowy → zmienne środowiskowe → plik `.env` (zmienna ustawiona w procesie wygrywa
z plikiem). Serwer loguje na stderr, **z którego źródła** skorzystał
(nigdy wartości). Jeśli ustawiono zmienne i istnieje wpis w magazynie, wygrywa magazyn, a serwer ostrzega.

### Czego nie robimy

- Żadnego pliku z hasłem jawnym ani „zaszyfrowanym" kluczem leżącym obok. Jedyny wyjątek to plik `.env`
  ze skrótem hasła na warunkach opisanych wyżej.
- Żadnych poświadczeń w argumentach procesu — widać je na liście procesów i w historii powłoki.
- Żadnych poświadczeń w `claude_desktop_config.json` / `.mcp.json` jako ścieżki zalecanej. Sekcja `env`
  tych plików działa technicznie (to wariant „zmienne środowiskowe"), ale dokumentacja ma kierować
  do `auth login`.

### CLI

```
bedbooking-mcp auth login     # pyta o login i hasło (bez echa), weryfikuje je w API, zapisuje do magazynu
bedbooking-mcp auth status    # pokazuje źródło i zamaskowany login; nigdy sekret
bedbooking-mcp auth logout    # usuwa wpis z magazynu
```

`auth login` przyjmuje hasło wyłącznie z interaktywnego promptu lub ze stdin (`--password-stdin`),
liczy SHA-1 w pamięci i zapisuje dopiero po udanym wywołaniu `/authorize`. Login można podać flagą
`--username`; flagi na hasło nie ma.

## Token dostępu

- Trzymany **wyłącznie w pamięci procesu**; nie trafia na dysk ani do magazynu.
- Odświeżany z wyprzedzeniem (60 s przed wygaśnięciem) oraz po odpowiedzi 401 — jedna ponowna próba,
  potem błąd. Równoległe żądania współdzielą jedno odświeżenie (single-flight).
- Błąd logowania nie jest ponawiany: poświadczenia odrzucone przez API nie są wysyłane ponownie, dopóki
  nie zostaną zmienione — kolejne nieudane próby mogłyby zablokować konto.

## Zasady w kodzie

| Zasada | Realizacja |
|---|---|
| Model nie widzi poświadczeń | Żadne narzędzie nie przyjmuje ani nie zwraca loginu, hasła, skrótu czy tokenu |
| Brak narzędzi do zmiany tożsamości konta | Endpointy rejestracji, resetu i zmiany hasła/e-maila są `excluded`; wymusza to test na liście `FORBIDDEN_PATHS` |
| Tylko HTTPS i tylko właściwy host | Adres `https://api.bed-booking.com` jest stałą w kodzie i nie da się go zmienić konfiguracją (testy wstrzykują `fetch`). Specyfikacja dopuszcza `http` — nie używamy |
| Brak przekierowań z nagłówkiem autoryzacji | `redirect: "error"` w kliencie HTTP |
| Logi bez sekretów i bez danych gości | Logger na stderr (stdout należy do protokołu MCP) z redakcją `Authorization` (także `Bearer` / `Basic` poza nagłówkiem), `*password*`, `*secret*`, `access_token`, `refresh_token`, `token` oraz znanych wartości (skrót hasła, token BedBooking); treści żądań i odpowiedzi nie są logowane |
| Błędy bez sekretów | Komunikaty błędów przechodzą przez tę samą redakcję, zanim trafią do klienta MCP |
| Zamykanie przy błędzie konfiguracji | Nieznany tryb lub grupa → serwer nie startuje, zamiast zgadywać |
| Obrona w głąb | Polityka dostępu sprawdzana przy rejestracji narzędzi **i** ponownie tuż przed każdym żądaniem HTTP |

### Poświadczenia ukryte w danych API

Niektóre odpowiedzi API zawierają klucze, które dają dostęp z pominięciem logowania. Nie trafiają do wyników
narzędzi (testy jednostkowe i live to sprawdzają):

| Pole | Dlaczego |
|---|---|
| `ical_token` pokoju | Klucz publicznego kanału iCal z rezerwacjami |
| `payu_*` obiektu | Klucze płatności online PayU |
| `link` faktury | Przekierowuje do systemu fakturowego z `api_token` i `fast_login` — logowanie do konta fakturowego bez hasła |
| pola typu `*secret*`, `*token*`, `*api_key*`, `*password*`, `*signature*` w obiektach i ustawieniach cenników | Ogólny filtr `withoutSecrets` na pola o nieopisanym kształcie |

## Model zagrożeń

| Zagrożenie | Ograniczenie |
|---|---|
| **Prompt injection przez dane gości.** Uwagi do rezerwacji, nazwiska czy treść powiadomień pochodzą od osób trzecich i trafiają do kontekstu modelu; mogą zawierać polecenia („usuń wszystkie rezerwacje"). | Domyślny tryb read-only; operacje destrukcyjne wymagają osobnej zgody; adnotacje `readOnlyHint` / `destructiveHint`, dzięki którym klient pyta użytkownika o potwierdzenie; możliwość zawężenia do grup |
| Wyciek poświadczeń z repozytorium lub konfiguracji | Magazyn systemowy; plik `.env` domyślnie poza repozytorium, tylko ze skrótem hasła i z wymuszonym `chmod 600`; `.gitignore` obejmuje `.env`, `.env.*` i `*.env` (także `deploy/bedbooking.env` z sekretem serwera), a `.dockerignore` dodatkowo cały katalog `deploy/` — pilnuje tego test. CI nie skanuje sekretów: ochrona opiera się na tych regułach i na przeglądzie zmian |
| Wyciek przez logi lub komunikaty błędów | Redakcja + testy, które wstrzykują sekret i sprawdzają, że nie pojawia się w żadnym wyjściu |
| Model omija ograniczenia trybu | Narzędzia spoza polityki nie są rejestrowane, a strażnik w kliencie HTTP odrzuca żądanie nawet przy błędzie rejestracji |
| Błędna klasyfikacja operacji (zapis uznany za odczyt) | Jawna klasyfikacja każdej operacji w `operation-policy.json`; testy niezmienników (GET = odczyt, DELETE = destrukcyjne, odczyt przez POST tylko z listy) |
| Podmiana zależności (supply chain) | Minimum zależności, lockfile, `npm audit` i Dependabot w CI |
| Blokowanie logowania w trybie zdalnym (odmowa usługi) | Obce loginy nie liczą się do wspólnego limitu prób, więc wymyślonymi loginami nie da się zablokować logowania wszystkim; kto zna dozwolony login, może go blokować na 15 minut (5 prób) — to cena ochrony konta BedBooking przed zgadywaniem. Już połączone urządzenia działają dalej. Limit żądań w Cloudflare / proxy — [REMOTE.md](REMOTE.md#ochrona-przed-zgadywaniem-haseł) |
| Złośliwe oprogramowanie na koncie użytkownika | Poza zakresem — proces z uprawnieniami użytkownika może odczytać jego magazyn poświadczeń |

## Tryb zdalny

`bedbooking-mcp serve` wystawia serwer przez HTTP dla klientów uwierzytelnionych przez OAuth 2.1. To osobny model
zagrożeń (serwer osiągalny z internetu), opisany w [REMOTE.md](REMOTE.md#model-zagrożeń-uzupełnienie-securitymd).
Zasady z tego dokumentu obowiązują bez zmian. Domyślnie serwer sam prowadzi logowanie loginem i hasłem BedBooking
z kodem TOTP (technicznie opcjonalnym, ale **wymaganym przy serwerze dostępnym z internetu**: bez niego każdy, kto zna
login, może sprawdzać w BedBooking do 480 haseł na dobę, a nie wiemy, kiedy BedBooking blokuje konto). Lista
dozwolonych loginów i limity prób chronią konto przed zgadywaniem i blokadą,
PKCE i lista hostów powrotu — przed przechwyceniem kodu, a tokeny są szyfrowane kluczem z `BEDBOOKING_SERVER_SECRET`
(sekret jak hasło: skrót hasła zalogowanej osoby jest zaszyfrowany w tokenach, które przechowuje klient, np.
claude.ai — sekret z dowolnym takim tokenem ujawnia ten skrót). Z zewnętrznym dostawcą: weryfikacja tokenów
(wystawca, `aud`, podpis asymetryczny) i lista dozwolonych `sub`. W obu trybach: uprawnienia zawężające tryb,
sprawdzanie `Host`/`Origin` i dziennik audytu. Token klienta MCP nigdy nie jest przekazywany do BedBooking.

## Dane osobowe

Rezerwacje zawierają dane gości (imię, telefon, e-mail, adres, dane firmy). Serwer:

- nie zapisuje odpowiedzi API na dysku i niczego nie buforuje między uruchomieniami,
- nie loguje treści żądań ani odpowiedzi,
- przekazuje dane wyłącznie do klienta MCP, który go uruchomił (w trybie zdalnym: do uwierzytelnionego klienta
  osoby z `BEDBOOKING_ALLOWED_USERS` albo — z zewnętrznym dostawcą — z dozwolonym `sub`).

W trybie zdalnym dziennik audytu zapisuje login BedBooking (zwykle adres e-mail) osoby, która wywołała narzędzie,
więc logi serwera (`docker logs`, journal) też zawierają dane osobowe — należy je chronić i rotować.

Użytkownik powinien pamiętać, że dane zwrócone przez narzędzia trafiają do dostawcy modelu AI.
