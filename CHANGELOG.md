# Zmiany

Format według [Keep a Changelog](https://keepachangelog.com/pl/1.1.0/), wersje według
[Semantic Versioning](https://semver.org/lang/pl/).

## [Nieopublikowane]

## [1.0.0] — 2026-12-29

Pierwsze wydanie w npm z publikacją przez GitHub Actions. Funkcje bez zmian względem 0.3.0.

### Zmienione

- Instalacja lokalna przez `npx -y bedbooking-mcp@<wersja>` zamiast klonowania i budowania repozytorium
  ([docs/INSTALL_PL.md](docs/INSTALL_PL.md)); aktualizacja to zmiana wersji w konfiguracji klienta. Uruchamianie
  z kodu źródłowego opisane osobno.
- Wydania publikuje workflow `release.yml` — w npm z atestacją pochodzenia (provenance), bez tokenów.
- Sprawdzenie wydania zatrzymuje publikację, gdy instrukcje dla użytkownika instalują inną wersję niż tag.
- `npm pack` i `npm publish` same budują `dist/`, więc pakiet nie może wyjść bez CLI.

## [0.3.0] — 2026-12-17

Dostęp zdalny: jeden własny serwer dla claude.ai (także na telefonie), Claude Desktop, Claude Code i ChatGPT,
z logowaniem kontem BedBooking. Wdrożenie: [docs/DEPLOY_PL.md](docs/DEPLOY_PL.md).

### Dodane

- Dostęp zdalny: `bedbooking-mcp serve` uruchamia serwer MCP przez Streamable HTTP z autoryzacją OAuth 2.1 według
  specyfikacji MCP — jeden serwer dla claude.ai (także w aplikacji mobilnej), Claude Desktop i Claude Code bez
  instalowania na urządzeniach. Serwer weryfikuje tokeny JWT zewnętrznego dostawcy tożsamości (wystawca, `aud`,
  podpis), przyjmuje tylko konta z listy `BEDBOOKING_OAUTH_ALLOWED_SUBJECTS`, a zakresy `bedbooking:read` /
  `bedbooking:write` / `bedbooking:destructive` zawężają tryb dla każdego żądania. Konfiguracja, model zagrożeń
  i przykład wdrożenia: [docs/REMOTE.md](docs/REMOTE.md).
- Logowanie przez BedBooking — domyślny tryb `serve`: serwer sam prowadzi logowanie OAuth 2.1, a loguje się
  loginem i hasłem BedBooking (sprawdzanym w BedBooking), opcjonalnie z kodem z aplikacji uwierzytelniającej
  (`BEDBOOKING_TOTP_REQUIRED`, klucz z `bedbooking-mcp totp <login>`). Narzędzia działają w imieniu zalogowanej
  osoby, więc serwer nie potrzebuje własnych poświadczeń BedBooking ani konta u zewnętrznego dostawcy tożsamości.
  Wymagane: `BEDBOOKING_SERVER_SECRET` i lista loginów `BEDBOOKING_ALLOWED_USERS`. Uprawnienia (odczyt / zmiany)
  wybiera się przy logowaniu każdego urządzenia; limity prób chronią konto BedBooking przed blokadą. Zewnętrzny
  dostawca działa jak dotąd po ustawieniu `BEDBOOKING_OAUTH_ISSUER`.
- `BEDBOOKING_OAUTH_ACCESS_CLAIM=permissions`: poziom dostępu z claimu `permissions` (RBAC) zamiast zakresów, dla
  dostawców bez własnych zakresów OAuth, takich jak WorkOS AuthKit. Serwer nie ogłasza wtedy zakresów
  `bedbooking:*`, a token bez uprawnienia dostaje `403 access_denied`.
- Wdrożenie: `Dockerfile` (obraz z zależnościami produkcyjnymi, użytkownik bez roota) i katalog `deploy/` —
  `compose.yaml` (system plików tylko do odczytu, konfiguracja jako sekret), konfiguracja Apache (mod_proxy) za
  Cloudflare, jednostka systemd, wzór pliku konfiguracji.
- Przygotowanie do publikacji w npm i w oficjalnym rejestrze MCP: `server.json`, pole `mcpName` i słowa kluczowe
  w `package.json`, workflow `release.yml` publikujący wypchnięty tag wersji. Procedura:
  [docs/RELEASE.md](docs/RELEASE.md).
- Zasady zgłaszania podatności: [SECURITY.md](SECURITY.md).

### Zmienione

- Dokumentacja dla użytkownika po angielsku: [README.md](README.md), [docs/INSTALL.md](docs/INSTALL.md) i nowa
  instrukcja serwera zdalnego [docs/DEPLOY.md](docs/DEPLOY.md) (Docker lub systemd, reverse proxy, Cloudflare,
  TOTP, łączenie claude.ai, Claude Code i ChatGPT). Polskie wersje: `README_PL.md`, `docs/INSTALL_PL.md`,
  `docs/DEPLOY_PL.md`. Część wdrożeniowa [docs/REMOTE.md](docs/REMOTE.md) przeniesiona do DEPLOY.
- `serve` bez `BEDBOOKING_OAUTH_ISSUER` uruchamia logowanie przez BedBooking zamiast kończyć się błędem
  konfiguracji. Ustawienia jednego trybu podane razem z drugim zatrzymują start.
- Logi redagują także wartości kluczy z `secret` w nazwie (`client_secret`, `BEDBOOKING_SERVER_SECRET`).
- Przykładowa konfiguracja Apache nie wymaga modułu `headers`: nagłówek HSTS jest zakomentowany, a DEPLOY opisuje,
  jak go włączyć.

### Poprawione

- Logowanie przez BedBooking: jedno logowanie trwa najwyżej 30 dni, także przy ciągłym odświeżaniu tokenów —
  wcześniej każde odświeżenie wydłużało je o kolejne 30 dni. Zużyte tokeny odświeżania serwer pamięta tylko do
  restartu, więc skopiowany stary token dawał po restarcie dostęp bez końca; teraz najwyżej do końca logowania.
- Uszkodzony nagłówek `Authorization: Basic` w `POST /oauth/token` (np. `%` bez dwóch cyfr) daje
  `401 invalid_client` zamiast `500`.
- Logger nie przeszukuje już każdej linii pod kątem wszystkich tokenów BedBooking od startu procesu: zapamiętuje
  dwa ostatnie, a starsze (wygasłe) zapomina, więc długo działający `serve` nie zwalnia z czasem.
- Logowanie przez BedBooking: loginy spoza `BEDBOOKING_ALLOWED_USERS` nie liczą się już do wspólnego limitu 30 prób,
  więc nikt nie zablokuje logowania wszystkim, wysyłając formularz z wymyślonymi loginami. Nadal mają własny limit
  5 prób, a ich licznik jest prowadzony osobno od loginów z listy (przegląd bezpieczeństwa przed wdrożeniem).
- `.gitignore` pomija pliki `*.env`, w tym `deploy/bedbooking.env` z `BEDBOOKING_SERVER_SECRET`, który instrukcja
  wdrożenia każe utworzyć w kopii repozytorium.
- `bedbooking_notifications_list` zwracało pustą listę: API numeruje strony powiadomień od 0, a narzędzie wysyłało
  numer strony bez przesunięcia (sprawdzone na żywo 2026-12-04). Wynik podaje teraz liczbę nieprzeczytanych
  i nieobejrzanych powiadomień oraz jawne `read` / `seen` przy każdym powiadomieniu; zniknęło zawsze fałszywe
  `has_next` (odpowiedź API nie ma liczby stron).
- `bedbooking_notifications_mark_seen`, `_mark_read` i `_delete` sprawdzone na żywym API (za zgodą właściciela):
  opisy nie mają już uwagi o braku weryfikacji.

## [0.2.0] — 2026-12-03

Narzędzia zapisu i usuwania (tryb `read-write`, usuwanie dodatkowo `--allow-destructive`) oraz tryb „na sucho".

### Dodane

- Tryb „na sucho" (`--dry-run`, `BEDBOOKING_DRY_RUN`): narzędzia zapisu i usuwania zwracają opis żądania
  (metoda, URL, ciało) zamiast je wysyłać; odczyty działają normalnie. Opis w
  [docs/ACCESS-MODES.md](docs/ACCESS-MODES.md#tryb-na-sucho).
- Narzędzia zapisu rezerwacji (tryb `read-write`): `bedbooking_reservations_create`, `bedbooking_reservations_update`
  (zmienia tylko podane pola) i `bedbooking_reservations_delete` (wymaga `--allow-destructive`; sukces dopiero gdy
  BedBooking oznaczy rekord jako usunięty).
- Narzędzia dni oznaczonych w kalendarzu (tryb `read-write`): `bedbooking_calendar_days_add`,
  `bedbooking_calendar_days_remove` i `bedbooking_calendar_days_replace` (zastępuje cały zestaw; wymaga
  `--allow-destructive`).
- `bedbooking_prices_set` (tryb `read-write`): ustawia restrykcje okresu (minimalny pobyt, minimalne wyprzedzenie
  rezerwacji w dniach; opcjonalnie tylko w wybrane dni tygodnia) i/lub ceny za noc według liczby gości we własnym cenniku BedBooking
  dla jednego okresu i wybranych pokoi; zmienia tylko podane noce i liczby gości, `null` usuwa cenę (np. żeby wyłączyć pokój ze sprzedaży), 0 jest odrzucane.
  Zapis samych cen nie zmienia restrykcji, a zapis samych restrykcji nie zmienia cen.
- `bedbooking_prices_set_batch` (tryb `read-write`): ceny za noc (i opcjonalnie restrykcje) dla wielu okresów i pokoi
  w jednym żądaniu, z wynikiem „zmienione / bez zmian” dla każdej pozycji. Restrykcje trzeba podać we wszystkich pozycjach
  albo w żadnej, a ta sama noc pokoju nie może się powtórzyć w dwóch pozycjach.
- Restrykcja „minimalny pobyt przez” (`min_stay_through`) w `bedbooking_prices_set` i `bedbooking_prices_set_batch` —
  to ją Booking.com dostaje jako minimalną długość pobytu; `min_stay` (w dniu przyjazdu) nie jest tam przekazywany.
  Pole jest wymagane w restrykcjach, bo zapis zastępuje cały ich zestaw.
- `booking_rate_plan_id` w obu narzędziach zapisu cen: ceny i restrykcje niezależnego planu cenowego Booking.com.
- Formularze ustawień cen obiektu (tryb `read-write`) — zmieniają tylko podane pola, resztę odczytują tuż przed
  zapisem i odsyłają bez zmian (waluty nie zmieniają nigdy):
  - `bedbooking_prices_update_food`: wyżywienie — czy dostępne, ceny śniadania, półpensji i pełnego wyżywienia oraz
    czy są wliczone w cenę pokoju;
  - `bedbooking_prices_update_restrictions`: które typy restrykcji obiekt stosuje (przełączniki); wyłączenie typu
    kasuje ustawione wartości tego typu na stałe — opis narzędzia ostrzega;
  - `bedbooking_prices_update_price_settings`: cena za osobę lub za pokój, ceny weekendowe i dziecięce, przedziały
    wieku dzieci;
  - `bedbooking_prices_update_taxes`: opłata miejscowa dla dorosłych i dzieci.

  Przedziały wieku i opłaty dziecięcej: lista musi zawierać wszystkie obecne przedziały z ich `id` (API zachowuje
  pominięty przedział); przedział do usunięcia podaje się z `remove: true`.
- Narzędzia pokoi (tryb `read-write`): `bedbooking_rooms_update` (nazwa, opis, liczba osób, rodzaj, łóżka,
  powierzchnia, wyposażenie dodatkowe, widoczność w wyszukiwarce, stan sprzątania i miejsce w kolejności pokoi —
  `position`; pozostałe pola odsyła bez zmian), `bedbooking_rooms_create` i `bedbooking_rooms_delete` (wymaga
  `--allow-destructive`; odmawia, gdy pokój ma rezerwację od dziś na 3 lata naprzód).
- `bedbooking_amenities_set` (tryb `read-write`): udogodnienie na cały obiekt albo na wybrane pokoje oraz usuwanie
  udogodnień; zapisuje całą mapę tak jak panel BedBooking, pozostałe wpisy bez zmian.
- `bedbooking_objects_update` (tryb `read-write`): nazwa, adres, kraj, telefon, e-mail, strona i Facebook obiektu;
  dane firmy i numer konta są odsyłane bez zmian i nie da się ich zmienić.
- Słowniki (tryb `read-write`): `bedbooking_provenances_create` / `_update` (źródła rezerwacji) i
  `bedbooking_payment_types_create` / `_update` (typy płatności) — dodanie, zmiana nazwy, ukrycie (API nie ma
  usuwania); widoczna nazwa nie może się powtórzyć.
- Powiadomienia: `bedbooking_notifications_mark_read`, `bedbooking_notifications_mark_seen` (tryb `read-write`) i
  `bedbooking_notifications_delete` (jedno powiadomienie; wymaga `--allow-destructive`).
- `bedbooking_templates_update` (tryb `read-write`): tytuł i treść szablonu wiadomości do gości; szablon domyślny
  zapisuje się jako własna kopia.
- Narzędzia zapisu, których nie sprawdzono na żywym API (usuwanie i zastępowanie dni oznaczonych, powiadomienia,
  szablony), mówią o tym w opisie; pełny stan w [docs/TESTING.md](docs/TESTING.md#praca-na-koncie-produkcyjnym).

### Zmienione

- Opisy `bedbooking_prices_get_matrix` i `bedbooking_prices_get_settings` nie twierdzą już, że ustawienia zawierają
  domyślne restrykcje: to przełączniki typów restrykcji, a dzień bez okresu nie ma restrykcji.
- `bedbooking_reservations_get` oznacza rezerwację usuniętą polem `"deleted": true` (API nadal ją zwraca po usunięciu).
- `bedbooking_provenances_list` i `bedbooking_payment_types_list` pytają API o wszystkie pozycje (`modify_date/-1`):
  źródło rezerwacji zmienione przez API ma wyzerowaną datę zmiany i zapytanie z 0 by je pominęło.

### Poza zakresem

Decyzjami właściciela: tworzenie kalendarza i obiektu, wystawianie faktur, zapis ustawień konta, reset wszystkich
szablonów, `room/sort` (API odpowiada 401; kolejność zmienia `position` w `bedbooking_rooms_update`) oraz
`amentity/room` i `amentity/batch` (panel ich nie używa). Pełna lista w [docs/API-CATALOG.md](docs/API-CATALOG.md).

## [0.1.0] — 2026-11-15

Pierwsze wydanie: serwer tylko do odczytu, nadający się do codziennego użytku. Instalacja: [docs/INSTALL.md](docs/INSTALL.md).

### Dodane

- Serwer MCP na stdio z narzędziem `bedbooking_server_info` (wersja, tryb, grupy, stan logowania).
- Logowanie: `auth login` / `status` / `logout`; login i skrót hasła w systemowym magazynie poświadczeń,
  token odświeżany automatycznie, odrzucone poświadczenia nie są wysyłane ponownie.
- Kontrola dostępu: tryb `read-only` (domyślny), ograniczanie do grup (`--groups`) i wyłączanie narzędzi
  (`--deny-tools`); polityka sprawdzana przy rejestracji narzędzi i przed każdym żądaniem.
- 34 narzędzia odczytu:
  - rezerwacje (4): lista z filtrami, szczegóły, wycena pobytu, potwierdzenie PDF;
  - pokoje (3): lista, szczegóły, wyszukiwanie wolnych pokoi;
  - kalendarze (4): lista, szczegóły, dni oznaczone, sprawdzenie zmian;
  - cenniki (4): pokoje z ustawieniami cen, macierz cen (okresy per pokój i kanał, także dla wybranych pokoi),
    ustawienia cennika;
  - obiekty (2), konto (1), słowniki (7: waluty, kraje, typy obiektów i pokoi, usługi dodatkowe, źródła
    rezerwacji, typy płatności);
  - faktury (2), powiadomienia (2), szablony wiadomości (3), udogodnienia (2).
- Plik `.env` z poświadczeniami i opcjami dla systemów bez magazynu poświadczeń (Linux bez pulpitu, kontener):
  `--config-file <ścieżka>`, domyślnie poza Windows `~/.config/bedbooking-mcp/.env`.
- Testy na żywym API tylko do odczytu (`npm run test:live`) z blokadą wszystkich żądań innych niż odczyt.

### Licencja

- Projekt udostępniony na licencji MIT (`LICENSE`).
- Specyfikacja API dostawcy nie jest rozpowszechniana z projektem (`npm run spec:fetch` pobiera ją lokalnie).

### Bezpieczeństwo

- Z wyników usuwane są poświadczenia zawarte w danych API: `ical_token` pokoju, klucze PayU obiektu,
  link faktury (loguje do systemu fakturowego bez hasła) oraz pola wyglądające na sekrety w ustawieniach integracji.
- Narzędzia zwracające tekst wpisany przez gości lub właściciela ostrzegają model, by traktował go jako dane.
- Na Linuksie wymagany Secret Service: bez niego `auth login` zgłasza błąd przed pytaniem o hasło, zamiast
  po cichu zapisać poświadczenia w nietrwałym keyringu jądra.
- Plik `.env` musi należeć do użytkownika i mieć uprawnienia `600`; hasło jawne i nieznane klucze są odrzucane.
- Logi na stderr z redakcją sekretów; treści żądań i odpowiedzi nie są logowane.

[Nieopublikowane]: https://github.com/krzysztof-p5/bedbooking-mcp/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/krzysztof-p5/bedbooking-mcp/releases/tag/v0.3.0
[0.2.0]: https://github.com/krzysztof-p5/bedbooking-mcp/releases/tag/v0.2.0
[0.1.0]: https://github.com/krzysztof-p5/bedbooking-mcp/releases/tag/v0.1.0
