# Roadmapa i postęp prac

Aktualizowane razem z kodem. Postęp na poziomie pojedynczych operacji API: [API-CATALOG.md](API-CATALOG.md).
Zadania do wykonania mają odpowiedniki w zgłoszeniach GitHuba, pogrupowanych w kamienie milowe M1–M5
(M6 — dostęp zdalny — dodany 2026-12-04, jeszcze bez zgłoszeń).

**Stan na 2026-12-17:** M0–M4 ukończone, **wydano 0.3.0** (dostęp zdalny). W 0.2.0: 59 narzędzi (34 odczytu, 21 zapisu, 4 destrukcyjne)
w trybach `read-only` / `read-write` / `--allow-destructive`, z trybem „na sucho". Zapisy sprawdzone na prawdziwym
koncie za zgodą właściciela, poza 3 narzędziami oznaczonymi `NOT_VERIFIED_LIVE` (stan w
[TESTING.md](TESTING.md#praca-na-koncie-produkcyjnym)). Odłożone: ceny Airbnb, propagacja zmian pokoju do kanałów,
pytanie 11. Dalej: M5 — przegląd bezpieczeństwa, dystrybucja, wydanie 1.0.0. Równolegle M6 — dostęp zdalny
(`serve`, OAuth 2.1): logowanie kontem BedBooking (z opcjonalnym TOTP) i pliki wdrożenia (Docker, Apache za
Cloudflare) gotowe i sprawdzone z claude.ai przez tymczasowy tunel; czeka na wdrożenie u właściciela.

## M0 — Planowanie

- [x] Analiza API (75 operacji, schemat autoryzacji); specyfikacja tylko lokalnie (`npm run spec:fetch`),
      w repozytorium indeks operacji `docs/api/operations-index.json`
- [x] Klasyfikacja wszystkich operacji: grupa, poziom dostępu, nazwa narzędzia (`docs/api/operation-policy.json`)
- [x] Generator i walidator katalogu z testami (`scripts/api-catalog.mjs`, `test/api-catalog.test.mjs`)
- [x] Dokumentacja: zakres, architektura, bezpieczeństwo, tryby dostępu, strategia testów
- [x] Lokalne repozytorium git
- [x] Prywatne repozytorium na GitHubie (<https://github.com/krzysztof-p5/bedbooking-mcp>), kamienie milowe M1–M5 i zgłoszenia #1–#25

## M1 — Fundament

- [x] Szkielet TypeScript: `tsconfig`, lint, formatowanie, `vitest`; przeniesienie testów z `node:test` (#1)
- [x] CI w GitHub Actions (Windows + Linux, Node 22, 24 i 26), `catalog:check`, `npm audit`, Dependabot (#2)
- [x] `config`: parsowanie zmiennych i flag, błędy konfiguracji zatrzymują start (#3)
- [x] `policy`: algorytm z ACCESS-MODES.md + testy macierzowe (#4)
- [x] `logging`: stderr, redakcja sekretów + testy wycieku (#5)
- [x] Pusty serwer MCP na stdio z narzędziem `bedbooking_server_info`; test integracyjny przez `InMemoryTransport` (#6)

## M2 — Poświadczenia i klient API

- [x] Wybór biblioteki magazynu poświadczeń: `@napi-rs/keyring` — zapis, odczyt i usunięcie sprawdzone na Windows;
      macOS i Linux niezweryfikowane (#7)
- [x] `credentials`: magazyn systemowy + zmienne środowiskowe, kolejność źródeł (#7)
- [x] Linux: wymagany Secret Service; zapasowy plik `.env` (`--config-file`) dla systemów bez magazynu
- [x] CLI `auth login` / `status` / `logout` (#8)
- [x] `TokenManager`: logowanie, odświeżanie, single-flight, powtórka po 401 (#9)
- [x] `api-client`: builder ścieżek, kodowanie form/JSON, koperta odpowiedzi, mapowanie błędów, strażnik polityki (#10)
- [x] Weryfikacja logowania na prawdziwym koncie (2026-11-12, `auth login` wykonane przez właściciela)

## M3 — Narzędzia odczytu (34)

Kolejność według wartości dla użytkownika:

- [x] `reservations` (4): lista, szczegóły, wycena, PDF (#12)
- [x] `rooms` (3): lista, szczegóły, wolne pokoje (#12)
- [x] `calendars` (4)
- [x] `prices` (4) — razem z `objects`, bo wszystkie wymagają `id_object`
- [x] `objects` (2) — poświadczenia PayU usuwane z wyników
- [x] `account` (1) — tylko pola identyfikujące konto
- [x] `dictionaries` (7) — usunięte pozycje domyślnie ukryte
- [x] `invoices` (2), `notifications` (2), `templates` (3), `amenities` (2) — link faktury ukryty do weryfikacji
- [x] Testy live (tylko odczyt): `npm run test:live` — 28 testów obejmujących wszystkie 34 narzędzia, przechodzą
      na koncie właściciela (2026-11-13)
- [x] Rozstrzygnięcie pytań oznaczonych ⚠ w ARCHITECTURE.md (2026-11-15): link faktury to poświadczenie (ukryty na stałe),
      udogodnienia czytane poprawnie (błąd: `items` jako obiekt), kilka pokoi w macierzy cen przez `?id_room[]=`
- [x] **Wydanie 0.1.0 — serwer read-only nadający się do codziennego użytku** (2026-11-15, tag `v0.1.0`, [CHANGELOG](../CHANGELOG.md))

## M4 — Narzędzia zapisu (21) i destrukcyjne (4)

- [x] `reservations`: utworzenie, edycja (`PUT`, częściowa), usunięcie — sprawdzone na żywym koncie na rezerwacji
      testowej za zgodą właściciela (2026-11-16)
- [x] `calendars`: dni oznaczone — dodanie, usunięcie, zastąpienie całego zestawu (destrukcyjne) (2026-11-17);
      dodanie sprawdzone na żywym koncie za zgodą właściciela (2026-11-19), usunięcie i zastąpienie — tylko testy
      kontraktowe. Przeznaczenie funkcji do wyjaśnienia (pytanie 11)
- [x] `calendars`: nowy kalendarz — **pominięty** decyzją właściciela (2026-11-19), operacja `excluded`
- [x] `prices`: ceny, restrykcje, podatki, wyżywienie (2026-11-24; ceny Airbnb odłożone)
  - [x] `bedbooking_prices_set`: ceny za noc we własnym cenniku BedBooking, jeden okres, wybrane pokoje; restrykcje
        bez zmian (`ignore_restrictions`) (2026-11-19); testy kontraktowe
  - [x] Weryfikacja `bedbooking_prices_set` na żywo (2026-11-20, za zgodą właściciela, pokój techniczny bez cennika):
        ostatnia noc włącznie, zapis per noc; cenę usuwa `null` (0 i pusty napis zapisują „0.00”, które panel oznacza jako błąd)
  - [x] Restrykcje w okresie w `bedbooking_prices_set`: minimalny pobyt i minimalne wyprzedzenie rezerwacji (cennik
        zachowuje tylko typy włączone w ustawieniach obiektu); opcjonalnie tylko wybrane dni tygodnia (`weekdays`); sprawdzone na żywo
        2026-11-20 (pokój techniczny), układ dni tygodnia potwierdzony w panelu
  - [x] `bedbooking_prices_set_batch`: wiele okresów i pokoi w jednym żądaniu; restrykcje we wszystkich pozycjach albo
        w żadnej (`ignore_restrictions` dotyczy całej paczki), noce pokoju nie mogą się nakładać między pozycjami
        (2026-11-20); sprawdzone na żywo 2026-11-23 za zgodą właściciela (pokój w sprzedaży, termin zablokowany,
        wysokie ceny testowe, stan przywrócony) — także przeniesienie cen i restrykcji do Booking.com
  - [x] Restrykcja „minimalny pobyt przez” (`min_stay_through`) — jedyna minimalna długość pobytu, którą BedBooking
        przekazuje do Booking.com; `min_stay` (w dniu przyjazdu) zostaje z ostrzeżeniem (2026-11-23, sprawdzone na żywo)
  - [x] Niezależne plany cenowe Booking.com (`booking_rate_plan_id`) w obu narzędziach; plan zależny wylicza
        BedBooking i nie zapisujemy go bezpośrednio (2026-11-23, sprawdzone na żywo w BedBooking)
  - [ ] Ceny Airbnb — **odłożone** decyzją właściciela (2026-11-25); zakładamy to samo zachowanie co plany
        Booking.com, do zrobienia, gdy będzie potrzebne (nie blokuje wydania 0.2.0)
  - [x] Formularze ustawień (ceny, restrykcje, podatki, wyżywienie) (2026-11-24): API zapisuje formularz w całości,
        więc narzędzia najpierw czytają `pricemulti/settings` i odsyłają bieżące wartości z podmienionymi tylko
        podanymi polami; waluta i pola o nieznanym znaczeniu (`short_stay_price`, `long_stay_price`, `localtax_days`)
        zawsze bez zmian. Format JSON jak w panelu (żądania podejrzane przez właściciela w narzędziach przeglądarki);
        tryb „na sucho” na żywym koncie dał treść identyczną z panelem
    - [x] `bedbooking_prices_update_food`: wyżywienie (włączone, ceny BB/HB/FB, „wliczone w cenę”); format JSON
          wywnioskowany z pozostałych formularzy, potwierdzony zapisem na żywo
    - [x] `bedbooking_prices_update_restrictions`: przełączniki typów restrykcji (potwierdzone przez właściciela)
    - [x] `bedbooking_prices_update_price_settings`: cena za osobę/pokój, ceny weekendowe i dziecięce, przedziały
          wieku dzieci (wszystkie obecne z `id`, nowe bez `id`)
    - [x] `bedbooking_prices_update_taxes`: opłata miejscowa — włączona, kwota za dorosłego, „wliczona”, przedziały
          dziecięce (wszystkie obecne z `id`, nowe bez `id`)
  - [x] Weryfikacja formularzy ustawień na żywo (2026-11-24, za zgodą właściciela): każdy formularz — jedna zmiana
        i powrót, sprawdzone odczytem `pricemulti/settings`. Wyszło, że przedział bez `id` API **dopisuje** (zapis
        podatków dodał duplikat przedziału dziecięcego), a przedziału pominiętego **nie usuwa** — narzędzia wysyłają
        `id` i odrzucają listę bez któregoś z obecnych przedziałów. `localtax_kids` przetrwał zapis podatków
  - [x] Usuwanie przedziałów (`remove: true`): przedział wysyłany z `id` i `"deleted": 1`, jak w panelu (żądanie
        podejrzane przez właściciela); dla opłaty dziecięcej sprawdzone na żywo 2026-11-24 (dodanie i usunięcie
        przedziału testowego, stan przywrócony); dla przedziałów wieku dzieci — ten sam format, niesprawdzone na żywo
  - [x] Wyłączenie typu restrykcji (2026-11-24, na żywo za zgodą właściciela, pokój w sprzedaży, termin testowy):
        **kasuje** zapisane wartości tego typu (macierz pokazuje 0 w cenniku i w planie zależnym), a ponowne włączenie
        ich nie przywraca; opis narzędzia ostrzega i każe najpierw sprawdzić macierz. Stan przywrócony
- [x] `rooms`, `amenities`, `objects` (zamknięte 2026-12-03; propagacja do kanałów odłożona — niżej)
  - [x] `bedbooking_rooms_update` (2026-11-25): nazwa, opis, pojemność, rodzaj, łóżka, powierzchnia, wyposażenie
        dodatkowe, widoczność w wyszukiwarce widżetu, status sprzątania. Narzędzie czyta pokój i odsyła wszystkie pola
        formularza (pozycję, znaczniki czasu sprzątania, kolor i `fixed_price` zawsze bez zmian)
  - [x] Weryfikacja `bedbooking_rooms_update` na żywo (2026-11-25, za zgodą właściciela, pokój techniczny bez
        kanałów): adres, tytuł i reszta pól przetrwały zmianę nazwy, ale **`size` i `additional_equipment`, których
        nie ma w specyfikacji formularza, zapis bez nich czyści**; API je przyjmuje, więc narzędzie zawsze je odsyła
        (sprawdzone: przetrwały zmianę nazwy). Stan przywrócony
  - [ ] Czy zmiana pokoju dociera do Booking.com / Airbnb — **odłożone do sprawdzenia później** (decyzja
        właściciela 2026-12-03): pokój techniczny nie ma kanałów, a test wymaga zmiany pokoju w sprzedaży
  - [x] `bedbooking_rooms_create`, `bedbooking_rooms_delete` (2026-11-25) — **sprawdzone na żywo 2026-12-03** za
        zgodą właściciela na pokoju testowym: nowy pokój trafia na koniec listy (`position` 10), z podaną liczbą
        osób, rodzajem i `show_in_search` 0; usunięcie jest miękkie — pokój znika z listy, a odczyt pojedynczy
        zwraca go z `deleted` 1; odpowiedź potwierdza `id_room`. Czy pokój zmienia abonament — nie sprawdzaliśmy
        (istniał kilka sekund). Usuwanie odmawia, gdy pokój ma rezerwację od dziś na 3 lata naprzód
  - [x] Kolejność pokoi (2026-12-03): `room/sort` — **wykluczone**, bo zgodnie ze specyfikacją (`rooms[]`) zawsze
        odpowiada `401 Unauthorized`, także ze świeżym tokenem. Panel zmienia kolejność przez `position` w
        `room/update` (żądanie podejrzane przez właściciela); `bedbooking_rooms_update` przyjmuje więc `position`.
        **Sprawdzone na żywo** za zgodą właściciela: numer się zapisuje, inne pola pokoju bez zmian, stan
        przywrócony — ale API nie przenumerowuje pozostałych pokoi (dwa pokoje miały 9), więc zmiana kolejności
        to zapis każdego pokoju, którego numer się zmienia (panel po zmianie odświeżył wszystkie pokoje)
  - [x] `bedbooking_amenities_set` (2026-12-03), tylko testy kontraktowe: ustawia udogodnienie na cały obiekt
        albo na wybrane pokoje i usuwa udogodnienia. Format wzięty z żądań panelu podejrzanych przez właściciela:
        `POST amentity/index` jako JSON z całą mapą obiektu i pokoi (`{"1":{"0":0},"14":{"0":"920072",…}}`),
        a nie lista ID w formularzu ze specyfikacji. Czyta bieżącą mapę, zmienia podane wpisy, resztę odsyła bez
        zmian; nie usuwa wszystkich naraz
  - [x] `amentity/room` i `amentity/batch` — **wykluczone** (2026-12-03): panel ich nie używa, pokoje obsługuje
        `bedbooking_amenities_set`, a formatu tych endpointów specyfikacja nie opisuje
  - [x] `bedbooking_objects_update` (2026-12-03), tylko testy kontraktowe — **druga wersja, według żądania panelu**.
        Pierwsza (według specyfikacji, commit `bbce605`) w teście na żywo wymagała nieopisanego `id_object`, nie
        zapisała `phone2` i wyczyściła numer konta (właściciel przywrócił go w panelu). Panel wysyła JSON z `id` i całą
        sekcją danych obiektu, a konto jako `ta_account_number` — API ustawia z niego `account_number`. Narzędzie
        wysyła tę sekcję w całości, z danymi firmy i kontem z odczytu; zmienia tylko nazwę, adres, kraj, telefon,
        e-mail, stronę i Facebooka. Opisy, godziny, `phone2` i przełączniki powiadomień — poza zakresem, dopóki
        nie zobaczymy żądań panelu z tych ekranów
  - [x] `bedbooking_objects_create` — **wykluczone** decyzją właściciela (2026-12-03): drugi obiekt niepotrzebny,
        API nie ma operacji usunięcia obiektu
  - [x] Weryfikacja na żywo (2026-12-03, za zgodą właściciela na konkretny plan, stan zapisany przed testem):
        `objects_update` w formacie panelu — zmiana adresu Facebooka zapisana, pozostałe pola (w tym numer konta)
        bez zmian, przywrócenie bez różnic, metoda `PUT` potwierdzona; `amenities_set` — udogodnienie przypisane
        do pokoju technicznego zapisane, reszta mapy (42 wpisy, w tym ograniczone do pokoi) bez zmian, odczyt
        pokoju je pokazuje, usunięcie przywraca mapę identyczną; `rooms_create` / `rooms_delete` — jak wyżej;
        `rooms_sort` — 401, wycofane (kolejność zmienia `position` w `rooms_update`)
- [x] `invoices`, `notifications`, `templates`, `dictionaries`, `account` (2026-12-03), tylko testy kontraktowe
  - [x] Wykluczone decyzją właściciela: wystawienie faktury (nieodwracalny dokument księgowy, numeracja, KSeF; API
        nie ma usunięcia ani korekty), zapis ustawień konta (`user/update` — mała wartość, zmienia też
        `agreement` i `user_group`), reset szablonów (kasuje wszystkie własne szablony naraz)
  - [x] Słowniki — `provenances_create` / `_update`, `payment_types_create` / `_update`: czytają listę przed
        zapisem, odmawiają dodania lub nazwania pozycji tak jak widoczna inna (bez względu na wielkość liter),
        edycja wysyła całą pozycję (nazwa + `deleted`); usuwania nie ma, pozycję się ukrywa (`hidden`)
  - [x] Powiadomienia — `mark_read`, `mark_seen` (zapis) i `delete` (destrukcyjne, jedno powiadomienie;
        `delete_all` nigdy nie jest wysyłane)
  - [x] `templates_update`: czyta listę szablonów; szablon domyślny (`id_user` puste) zapisuje jako nowy własny
        (bez `id`, z `id_type`, `id_status`, `lang` = `language` z odczytu), własny — po `id`. Niesprawdzone:
        format `lang` (odczyt daje `pl_PL`), czy zapis zastępuje domyślny na liście — przed testem na żywo warto
        podejrzeć żądanie panelu przy zapisie szablonu
  - [x] Weryfikacja na żywo (2026-12-03, za zgodą właściciela): słowniki — utworzenie, zmiana nazwy i ukrycie
        „Test MCP” w obu (zostały 2 ukryte pozycje „Test MCP 2”), duplikat nazwy odrzucony, inne pozycje bez zmian.
        **Wyszło, że zapis źródła rezerwacji zeruje jego `create_date` i `modify_date`** (typy płatności daty
        zachowują), a lista z `modify_date/0` pomija takie pozycje — listy słowników i odczyt przed zapisem używają
        `-1`. Powiadomienia i szablony — tylko testy kontraktowe, oznaczone w opisach (`NOT_VERIFIED_LIVE`)
- [x] Tryb „na sucho" (`--dry-run`) — **przed** pierwszym narzędziem zapisu (2026-11-16): blokada w kliencie
      API, opis żądania (metoda, URL, ciało) zamiast wysłania, adnotacja w opisie narzędzi zapisu
- [x] Weryfikacja zapisów na koncie produkcyjnym według protokołu z TESTING.md (ręcznie, za zgodą właściciela) —
      stan i wnioski w TESTING.md (2026-12-03)
- [x] Oznaczenie w dokumentacji narzędzi, których nie dało się bezpiecznie zweryfikować na żywo (2026-12-03): tabela
      w TESTING.md i uwaga `NOT_VERIFIED_LIVE` w opisach 6 narzędzi (dni oznaczone: usunięcie i zastąpienie,
      powiadomienia, szablony); odłożone: ceny Airbnb, propagacja zmian pokoju do kanałów
- [x] **Wydanie 0.2.0 — narzędzia zapisu** (2026-12-03, tag `v0.2.0`, [CHANGELOG](../CHANGELOG.md))

## M5 — Utwardzenie i dystrybucja

- [x] Instrukcje instalacji: Claude Desktop, Claude Code — [INSTALL_PL.md](INSTALL_PL.md) / [INSTALL.md](INSTALL.md); od 1.0.0 przez `npx` z przypiętą wersją
- [x] Przegląd bezpieczeństwa całości (`/security-review`, 2026-12-16 – 2026-12-17); kolejny przegląd w GitHubie
      po upublicznieniu repozytorium (wcześniej niedostępny)
  - [x] Przegląd kodu przed wdrożeniem zdalnym (2026-12-16): logowanie wbudowane, HTTP, tokeny, plik `.env`,
        pliki wdrożenia, zgodność SECURITY.md z kodem. Poprawione: blokada logowania wszystkim wymyślonymi loginami,
        `deploy/bedbooking.env` nieignorowany przez git; TOTP wymagany przy serwerze z internetu; SECURITY.md
        zaktualizowany (bez rzekomego skanu sekretów w CI, dane osobowe w dzienniku audytu)
  - [x] Rodziny tokenów odświeżania (2026-12-16): ponowne użycie zużytego tokenu odświeżania unieważnia
        wszystkie tokeny potomne (także tokeny dostępu), a nie tylko sam zużyty token
  - [x] Uzupełnienia po przeglądzie rodzin tokenów (2026-12-17): 30 s tolerancji na ponowienie odświeżenia,
        unieważnianie rodziny przy powtórce kodu autoryzacyjnego z weryfikatorem PKCE, login w ostrzeżeniu,
        opis luki dla tokenów sprzed wdrożenia
  - [x] Przegląd jakości i bezpieczeństwa całości (2026-12-17): logowanie trwa najwyżej 30 dni mimo odświeżania
        (zużyte tokeny odświeżania są pamiętane tylko do restartu), `401` zamiast `500` przy uszkodzonym nagłówku
        Basic, logger zapomina wygasłe tokeny BedBooking
- [ ] Pytanie 11: przeznaczenie dni oznaczonych (support BedBooking) — przeniesione z 0.2.0 decyzją właściciela;
      **odłożone** decyzją właściciela (2026-12-28), nie blokuje 1.0.0
- [ ] Weryfikacja na żywo zapisów oznaczonych `NOT_VERIFIED_LIVE`, gdy będzie okazja — **odłożone** decyzją
      właściciela (2026-12-28), nie blokuje 1.0.0
  - [x] Powiadomienia: `mark_seen`, `mark_read`, `delete` (2026-12-04); przy okazji poprawiona numeracja stron
        listy powiadomień (API liczy od 0)
  - [ ] Szablony (najpierw żądanie panelu przy zapisie szablonu), `calendar_days_remove` / `_replace`
- [x] Licencja: MIT (`LICENSE`, pole `license` w `package.json`, sekcja w README)
- [x] Dokumentacja dla publicznego repozytorium (2026-12-17): README, INSTALL i DEPLOY po angielsku z wersjami
      `_PL.md` i odnośnikami między językami; dokumenty projektowe zostają po polsku
- [x] Decyzja: publikacja w npm, bez paczki `.mcpb` (2026-12-04) — pierwsze wydanie w npm razem z upublicznieniem
      repozytorium po zakończeniu prac
- [ ] Publikacja w npm: upublicznienie repozytorium, pola `files` / `bin` / `repository` w `package.json`,
      `npm publish --provenance` z CI, konto npm z 2FA; INSTALL i ACCESS-MODES na `npx bedbooking-mcp@<wersja>`
  - [x] Przygotowanie w repozytorium (2026-12-17): `package.json` bez `private`, z `mcpName` i słowami kluczowymi;
        `server.json` dla oficjalnego rejestru MCP (`io.github.krzysztof-p5/bedbooking-mcp`); workflow `release.yml`
        (tag → npm z provenance przez OIDC → rejestr MCP przez `login github-oidc`); testy spójności manifestu
        i zgodności tagu z wersją; procedura w [RELEASE.md](RELEASE.md)
  - [x] Sprawdzenie historii i porządki przed upublicznieniem (2026-12-28): adres e-mail autora w commitach scalających
    zastąpiony adresem noreply (przepisanie `main` i tagu `v0.3.0`), scalone gałęzie usunięte, ukończone zgłoszenia i
    kamienie milowe M1–M4 zamknięte, tematy repozytorium dodane
  - [x] `SECURITY.md` w katalogu głównym (2026-12-28): zgłaszanie podatności przez GitHub security advisories, zakres
  - [x] Upublicznienie repozytorium (2026-12-28); włączone *Private vulnerability reporting*, secret scanning
        z push protection, reguły dla `main` (bez usuwania i force-push; wymagane CI, z obejściem dla właściciela)
  - [x] Przegląd bezpieczeństwa w GitHubie: CodeQL w trybie domyślnym (2026-12-28); 4 ostrzeżenia zamknięte jako
        fałszywe — `sha1(hasła)` wymagany przez API BedBooking (SECURITY.md), filtry adresów w testach
  - [x] Pierwsza publikacja ręcznie (2026-12-29): 0.3.0 w npm i w rejestrze MCP; zaufany wydawca w npm, środowisko
        `release` w GitHubie ograniczone do tagów `v*`
  - [ ] Zgłoszenie w katalogach społecznościowych (awesome-mcp-servers, Smithery, Glama)
- [ ] **Wydanie 1.0.0** — pierwsze publikowane przez workflow; instrukcje instalacji przez `npx`, `prepack`

## M6 — Dostęp zdalny

Projekt: [REMOTE.md](REMOTE.md). Własny serwer każdego właściciela obiektu, dostępny po zalogowaniu (OAuth 2.1)
z każdego klienta MCP, także z telefonu spoza sieci lokalnej.

- [x] Dokument projektowy: standardy (Streamable HTTP, OAuth 2.1, RFC 9728/8707/8414), model zagrożeń, konfiguracja,
      przykład wdrożenia (2026-12-04)
- [x] `bedbooking-mcp serve`: bezstanowy transport Streamable HTTP, metadane zasobu (RFC 9728), sprawdzanie `Host`
      i `Origin`, limity rozmiaru i czasu
- [x] Weryfikacja tokenów JWT (`jose`): wystawca, `aud`, `exp`, tylko algorytmy asymetryczne, JWKS z metadanych
      wystawcy; lista dozwolonych `sub`
- [x] Zakresy `bedbooking:read` / `write` / `destructive` zawężające konfigurację serwera dla każdego żądania
- [x] Dziennik audytu wywołań narzędzi (kto, klient, narzędzie, wynik)
- [x] Zewnętrzny dostawca bez własnych zakresów (WorkOS AuthKit, 2026-12-09): poziom dostępu z claimu `permissions`
      (`BEDBOOKING_OAUTH_ACCESS_CLAIM=permissions`), bez ogłaszania zakresów `bedbooking:*`. Zostaje jako opcja;
      domyślne jest logowanie przez BedBooking (niżej)
- [x] Pliki wdrożenia (2026-12-09): `Dockerfile` i `deploy/compose.yaml` (sprawdzone lokalnie: start, metadane,
      `401`, `403` dla obcego `Host`), Apache (mod_proxy) za Cloudflare, jednostka systemd, wzór konfiguracji;
      lista kontrolna w REMOTE.md
- [x] **Logowanie przez BedBooking** — domyślny tryb `serve` (2026-12-15): wbudowany serwer autoryzacji OAuth 2.1
      (rejestracja dynamiczna, kod + PKCE `S256`, rotacja tokenów odświeżania, RFC 9207), logowanie loginem
      i hasłem BedBooking sprawdzanym w BedBooking, narzędzia w imieniu zalogowanej osoby. Bez stanu na dysku:
      tokeny szyfrowane (JWE A256GCM) kluczem z `BEDBOOKING_SERVER_SECRET`, rejestracja podpisana w `client_id`.
      Lista dozwolonych loginów, limity prób (5 na login, 30 łącznie na loginach z listy / 15 min), opcjonalny TOTP (`bedbooking-mcp
      totp <login>`), adresy powrotu tylko na `claude.ai` / `claude.com` / localhost, uprawnienia wybierane na
      każdym urządzeniu. 20 zabezpieczeń sprawdzonych mutacjami. Obraz Dockera sprawdzony lokalnie
- [x] Pierwsze połączenie z claude.ai (2026-12-16), przez tymczasowy tunel Cloudflare do serwera na komputerze
      właściciela: rejestracja przez DCR (opcja „Automatic registration (DCR)”), logowanie kontem BedBooking
      z „Tylko odczyt”, narzędzia odczytu działają, w dzienniku audytu login i klient. ChatGPT: własne serwery MCP
      tylko w planach Business/Enterprise i bez aplikacji mobilnej — opisane w DEPLOY.md, nie sprawdzane do końca
- [x] Instrukcja wdrożenia i łączenia klientów (2026-12-17): [DEPLOY.md](DEPLOY.md) / [DEPLOY_PL.md](DEPLOY_PL.md) —
      Docker i systemd krok po kroku, Apache / Caddy / nginx, Cloudflare, TOTP, claude.ai (także Team/Enterprise
      i telefon), Claude Code, ChatGPT; ścieżki w aplikacjach sprawdzone z centrami pomocy Claude i OpenAI 2026-12-17
- [x] **Wydanie 0.3.0 — dostęp zdalny** (2026-12-17, tag `v0.3.0`, [CHANGELOG](../CHANGELOG.md)); instrukcje
      instalują z tagu wydania
- [ ] Wdrożenie na serwerze właściciela (Debian, Apache, Cloudflare) z logowaniem przez BedBooking i TOTP
  - [ ] Sprawdzić na serwerze: konfiguracja Apache / Cloudflare (Full strict, origin niedostępny z pominięciem
        Cloudflare, limit żądań dla `POST /oauth/authorize`); od ilu nieudanych logowań BedBooking blokuje konto
        (przeniesione z przeglądu bezpieczeństwa w M5)
- [ ] Połączenie z aplikacji mobilnej Claude i z Claude Code po wdrożeniu (stały adres)

## Po 1.0.0

Pomysły bez terminu; wracamy do nich, gdy ktoś zgłosi potrzebę.

- [ ] Ograniczenie do wybranych kalendarzy / obiektów (`BEDBOOKING_CALENDARS`) dla kont z wieloma obiektami —
      przeniesione z M5 decyzją właściciela (2026-12-28): konto właściciela ma jeden kalendarz
      ([ACCESS-MODES.md](ACCESS-MODES.md), „Rozszerzenia po v1")

## Otwarte pytania

| # | Pytanie | Kiedy rozstrzygnąć |
|---|---|---|
| 1 | ~~Czy dostępne jest konto testowe?~~ **Rozstrzygnięte 2026-11-11: nie.** API działa tylko dla kont premium; jedyne dostępne konto to produkcyjne konto właściciela z rzeczywistymi danymi. Skutki: TESTING.md, sekcja „Praca na koncie produkcyjnym". | — |
| 2 | ~~Jak API traktuje pominięte opcjonalne segmenty ścieżki?~~ **Rozstrzygnięte 2026-11-12:** pominięty segment usuwamy razem z kluczem; filtry działają (ARCHITECTURE.md). | — |
| 3 | ~~W jakiej strefie czasowej są znaczniki `start_time` / `end_time` / `modify_date`?~~ **Rozstrzygnięte 2026-11-12:** daty rezerwacji to północ UTC (ARCHITECTURE.md). | — |
| 4 | ~~Który wariant edycji rezerwacji zostaje: `PUT reservation/index` czy `POST reservation/update`?~~ **Rozstrzygnięte 2026-11-16: `PUT`.** Sprawdzone na rezerwacji testowej za zgodą właściciela: `PUT` zmienia tylko przesłane pola, `POST update` zastępuje całą rezerwację — czyści pominięte pola opcjonalne, a bez `start_time` odpowiada 409 (ARCHITECTURE.md). | — |
| 5 | Czy API ma limity żądań? Specyfikacja ich nie opisuje. | odłożone (2026-12-28) |
| 6 | Które funkcje zależą od planu abonamentowego (odpowiedzi 403 w `pricemulti`)? Wiadomo, że całe API wymaga konta premium. Na planie właściciela odczyty `pricemulti` działają (2026-11-12). | M3 |
| 8 | Które zapisy wywołują skutki poza kontem: e-mail/SMS do gościa, synchronizację z booking.com i iCalendar? Od tego zależy, które narzędzia wolno weryfikować na żywo. **Częściowo rozstrzygnięte 2026-11-16:** utworzenie, edycja (`PUT` i `POST update`) i usunięcie rezerwacji wstępnej (`stage` 2) przez API nie wysłały gościowi e-maila ani SMS-a. Otwarte: inne statusy (np. potwierdzona), synchronizacja z kanałami, pozostałe grupy zapisów. | odłożone (2026-12-28) |
| 7 | Czy konto BedBooking pozwala utworzyć osobnego użytkownika o ograniczonych prawach dla integracji? | odłożone (2026-12-28) |
| 10 | ~~Co robi `POST calendar/index/` (nowy kalendarz)?~~ **Rozstrzygnięte 2026-11-19: pomijamy.** Właściciel ma jeden kalendarz i nie widzi potrzeby tworzenia drugiego; operacja `excluded`. Pierwotne pytanie: Pola `security_code` i `identifier` są w specyfikacji opisane jako „???”, API nie ma operacji usunięcia kalendarza (pomyłki nie da się cofnąć), a dodatkowy kalendarz może mieć skutki abonamentowe. Do ustalenia z dokumentacją dostawcy lub właścicielem, zanim powstanie narzędzie. | — |
| 11 | Do czego służą dni oznaczone w kalendarzu i co się zmienia w zaznaczone dni (ceny, dostępność, kanały sprzedaży, widok gościa)? API i specyfikacja tego nie opisują; 2026-11-19 dodanie 3 dni przez API dało tylko zaznaczenie widoczne w panelu, właściciel nie zauważył innych skutków. **Do wyjaśnienia z supportem BedBooking**; od odpowiedzi zależą opisy narzędzi `bedbooking_calendar_days_*` (albo ich wycofanie, jeśli funkcja okaże się bezużyteczna). 2026-12-03: decyzją właściciela nie blokuje 0.2.0 — narzędzia mówią, że przeznaczenie jest nieznane. | odłożone (2026-12-28) |
| 9 | ~~Czy `docs/api/swagger.json` (migawka specyfikacji dostawcy) można rozpowszechniać w publicznym repozytorium?~~ **Rozstrzygnięte 2026-11-15: nie.** Plik usunięty z repozytorium i z historii gałęzi i tagów (stara historia zostaje w referencjach zamkniętych PR-ów — dziennik decyzji, 2026-12-28); zastępuje go `npm run spec:fetch` i indeks operacji. | — |

## Dziennik decyzji

| Data | Decyzja |
|---|---|
| 2026-11-11 | TypeScript + oficjalny SDK MCP, transport stdio |
| 2026-11-11 | Domyślny tryb read-only; operacje destrukcyjne za osobną flagą |
| 2026-11-11 | W magazynie systemowym zapisujemy login i `sha1(hasła)`, nie hasło jawne |
| 2026-11-11 | Poziom dostępu przypisywany ręcznie każdej operacji, nie z metody HTTP |
| 2026-11-11 | Endpointy rejestracji, resetu i zmiany hasła/e-maila trwale wykluczone |
| 2026-11-11 | Minimalna wersja Node.js to 22.12 (wymóg vitest 5; Node 20 nie jest już wspierany) |
| 2026-11-11 | CI blokuje tylko podatności zależności produkcyjnych (`npm audit --omit=dev`); narzędzia deweloperskie aktualizuje Dependabot |
| 2026-11-11 | Adres API jest stałą w kodzie; nie ma opcji jego nadpisania (testy wstrzykują `fetch`) |
| 2026-11-11 | Odrzucone poświadczenia nie są wysyłane ponownie, dopóki się nie zmienią — ochrona przed blokadą konta |
| 2026-11-11 | Brak konta testowego: żadnych automatycznych zapisów na żywym API; tryb „na sucho" wchodzi do v1; zapisy weryfikowane ręcznie, pojedynczo, za zgodą właściciela |
| 2026-11-15 | Wydanie 0.1.0 instalowane z lokalnej kopii repozytorium (`node dist/cli.js`); publikacja npm / `.mcpb` pozostaje decyzją M5 |
| 2026-11-15 | Link faktury z API traktujemy jako poświadczenie (logowanie do systemu fakturowego bez hasła) i nigdy go nie zwracamy |
| 2026-11-15 | Na Linuksie wymagamy Secret Service — bez cichego zapasu do keyringu jądra (znika po restarcie, niewidoczny dla klienta MCP z innej sesji) |
| 2026-11-15 | Licencja MIT; właściciel praw: Krzysztof Marciniak. Projekt opisany jako nieoficjalny, specyfikacja dostawcy wyłączona z licencji |
| 2026-11-15 | Specyfikacji dostawcy nie rozpowszechniamy: w repozytorium tylko indeks operacji (metoda, ścieżka, krótki opis), pełna specyfikacja pobierana lokalnie; usunięta także z historii gita |
| 2026-11-15 | Zapasowy plik `.env` (`--config-file`, domyślnie `~/.config/bedbooking-mcp/.env`): tylko skrót hasła, `chmod 600`, tylko znane klucze |
| 2026-11-16 | Edycja rezerwacji przez `PUT reservation/index` (aktualizacja częściowa); `POST reservation/update` pozostaje wykluczone — zastępuje cały rekord i po cichu czyści pominięte pola |
| 2026-11-19 | Tworzenie kalendarza (`POST calendar/index/`) poza zakresem: brak potrzeby, nieopisane pola, kalendarza nie da się usunąć przez API |
| 2026-12-03 | Wydanie 0.2.0 bez odpowiedzi na pytanie 11 (dni oznaczone): narzędzia mówią, że przeznaczenie jest nieznane; pytanie przechodzi do M5 |
| 2026-12-04 | Dystrybucja przez npm, bez paczki `.mcpb`: działa w każdym kliencie MCP, binaria `@napi-rs/keyring` dobiera npm (bez obowiązku dołączania ich licencji). Pierwsze wydanie w npm razem z upublicznieniem repozytorium po zakończeniu prac |
| 2026-12-03 | Poza zakresem: wystawianie faktur, zapis ustawień konta i reset szablonów (decyzje właściciela). Słowniki bez usuwania — pozycje się ukrywa |
| 2026-12-03 | Kolejność pokoi zmieniamy jak panel — `position` w `room/update` (API nie przenumerowuje pozostałych pokoi); `room/sort` poza zakresem, bo odpowiada 401 |
| 2026-12-03 | Edycja obiektu wycofana: test na żywo pokazał, że `PUT object/index/` według specyfikacji czyści numer konta i pomija `phone2`. Zapisy o formacie wziętym tylko ze specyfikacji testujemy na żywo przed oddaniem; dla pól wrażliwych (konto, płatności) najpierw podglądamy żądanie panelu |
| 2026-12-03 | Udogodnienia zapisujemy tak jak panel: jedną mapą obiektu i pokoi przez `amentity/index` (JSON). `amentity/room` i `amentity/batch` poza zakresem — panel ich nie używa, a ich format jest nieopisany |
| 2026-12-03 | Tworzenie obiektu (`POST object/index/`) poza zakresem: konto ma jeden obiekt, drugi jest niepotrzebny, a API nie ma operacji usunięcia obiektu. Edycja obiektu nie zmienia numeru konta ani kluczy PayU |
| 2026-12-04 | Dostęp zdalny przez Streamable HTTP + OAuth 2.1 (`serve`); serwer tylko weryfikuje tokeny JWT zewnętrznego dostawcy tożsamości, nie jest serwerem autoryzacji. Bezstanowo, jedna instancja serwera MCP na żądanie, uprawnienia = konfiguracja ∩ zakresy tokenu; lista dozwolonych `sub` wymagana; token klienta nigdy nie trafia do BedBooking |
| 2026-12-15 | **Zmiana decyzji z 2026-12-04:** domyślnie serwer sam prowadzi logowanie (wbudowany serwer autoryzacji OAuth 2.1) loginem i hasłem BedBooking, z opcjonalnym TOTP. Powód: każdy właściciel obiektu, który pobierze projekt, i tak ma konto BedBooking, a wymóg zewnętrznego dostawcy byłby barierą. Narzędzia działają poświadczeniami zalogowanej osoby, więc konfiguracja serwera nie zawiera poświadczeń BedBooking. Każdy obiekt stawia własną instancję — bez wspólnej instancji dla wielu obiektów (dane gości cudzych obiektów, RODO). Zewnętrzny dostawca zostaje jako opcja |
| 2026-12-09 | Dostawca tożsamości: WorkOS AuthKit (usługa w chmurze, wspiera MCP: CIMD/DCR, Resource Indicators). Poziom dostępu z claimu `permissions` (RBAC), bo AuthKit nie ma własnych zakresów — uprawnienia są per konto, nie per klient. Wdrożenie: Docker za Apache (mod_proxy) i Cloudflare (TLS Full strict) |
| 2026-12-16 | Przegląd bezpieczeństwa przed wdrożeniem: TOTP obowiązkowy przy serwerze dostępnym z internetu (w kodzie nadal opcja, bo lokalne próby go nie potrzebują); loginy spoza listy nie liczą się do wspólnego limitu prób; blokowanie znanego loginu (5 prób / 15 min) przyjęte jako cena ochrony konta BedBooking |
| 2026-12-04 | Nowa zależność produkcyjna `jose` (weryfikacja JWT i JWKS) — kryptografii tokenów nie piszemy sami; była już w drzewie zależności przez SDK MCP |
| 2026-12-17 | Dokumentacja dla użytkownika (README, INSTALL, DEPLOY) po angielsku, z polskimi odpowiednikami `_PL.md` utrzymywanymi razem; dokumenty projektowe (REMOTE, SECURITY, ACCESS-MODES, ROADMAP…) i CHANGELOG po polsku. Powód: publiczne repozytorium |
| 2026-12-28 | Repozytorium upubliczniamy bez usuwania starej historii z referencji zamkniętych PR-ów (`refs/pull/*` #26–#46 — usunąć je może tylko support GitHuba, a formularz nie ma takiej opcji). Tam zostają: migawka specyfikacji dostawcy (PR #26, #27) i prywatne adresy e-mail autora. Decyzja właściciela: ryzyko niewielkie, nie uzasadnia zakładania repozytorium od nowa i utraty historii PR-ów |
| 2026-12-28 | Otwarte pytania 5, 7, 8 i 11 oraz weryfikacja na żywo zapisów `NOT_VERIFIED_LIVE` odłożone bez terminu; nie blokują 1.0.0. Zgłoszenia #11 i #18 zamknięte |
| 2026-12-28 | Ograniczenie do wybranych kalendarzy (`BEDBOOKING_CALENDARS`) przeniesione za 1.0.0, zgodnie z ACCESS-MODES.md; 1.0.0 to publikacja bez nowych funkcji. Zgłoszenie #25 zamknięte |
| 2026-12-28 | Tag `v0.3.0` przesunięty na `main` z przygotowaniem publikacji (npm, rejestr MCP, SECURITY.md) — bez zmian funkcjonalnych; ze starego tagu instalował tylko właściciel, testowo. Dzięki temu 0.3.0 jest pierwszą wersją do ręcznej publikacji w npm |
| 2026-12-29 | Instrukcje instalują przypiętą wersję (`npx -y bedbooking-mcp@<wersja>`), nie najnowszą: klient uruchamia dokładnie wybraną wersję, a przejęcie konta npm nie trafia automatycznie do użytkowników. Zgodność wersji w instrukcjach z tagiem sprawdza `check-release.mjs` |
