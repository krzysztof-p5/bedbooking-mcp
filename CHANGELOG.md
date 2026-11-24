# Zmiany

Format według [Keep a Changelog](https://keepachangelog.com/pl/1.1.0/), wersje według
[Semantic Versioning](https://semver.org/lang/pl/).

## [Nieopublikowane]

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

### Zmienione

- Opisy `bedbooking_prices_get_matrix` i `bedbooking_prices_get_settings` nie twierdzą już, że ustawienia zawierają
  domyślne restrykcje: to przełączniki typów restrykcji, a dzień bez okresu nie ma restrykcji.
- `bedbooking_reservations_get` oznacza rezerwację usuniętą polem `"deleted": true` (API nadal ją zwraca po usunięciu).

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

[0.1.0]: https://github.com/krzysztof-p5/bedbooking-mcp/releases/tag/v0.1.0
