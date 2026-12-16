# Architektura

## Stos technologiczny

| Element | Wybór | Uzasadnienie |
|---|---|---|
| Język | TypeScript, Node.js 22.12+ | Oficjalny SDK MCP, uruchamianie przez `npx` w Claude Desktop i Claude Code bez instalowania środowiska |
| MCP | `@modelcontextprotocol/sdk` | Implementacja referencyjna; transport stdio, zdalnie Streamable HTTP ([REMOTE.md](REMOTE.md)) |
| Walidacja | `zod` | Schematy wejścia narzędzi; SDK generuje z nich JSON Schema |
| HTTP | wbudowany `fetch` | Brak dodatkowej zależności |
| Poświadczenia | `@napi-rs/keyring` | Dostęp do magazynu systemowego |
| Tokeny OAuth (tryb zdalny) | `jose` | Weryfikacja JWT i JWKS, szyfrowane tokeny wbudowanego logowania (JWE) — bez własnej kryptografii |
| Testy | `vitest` | Szybkie, dobre mocki, testy tabelaryczne |

Zależności produkcyjne ograniczamy do tych czterech bibliotek.

## Warstwy

```
klient MCP (Claude)
      │ stdio
┌─────▼──────────────────────────────────────────────┐
│ server        rejestracja narzędzi, obsługa błędów │
│ tools         definicje narzędzi: schemat + opis   │
│ policy        tryb, grupy, decyzja zezwól/odrzuć   │◄── config (env, flagi CLI)
│ catalog       operacje API: metoda, ścieżka,       │◄── docs/api/operation-policy.json
│               kodowanie, grupa, poziom dostępu     │
│ api-client    budowa żądania, strażnik polityki,   │
│               mapowanie błędów                     │
│ auth          TokenManager (pamięć, odświeżanie)   │◄── credentials (magazyn / env / .env)
│ logging       stderr + redakcja sekretów           │
└─────┬──────────────────────────────────────────────┘
      │ HTTPS
https://api.bed-booking.com/api/v2
```

Układ katalogów (pliki oznaczone ✅ istnieją):

```
src/
  cli.ts              ✅ punkt wejścia: serwer stdio, `serve` (HTTP) albo podkomenda `auth`
  server.ts           ✅ serwer MCP, narzędzie bedbooking_server_info
  config.ts           ✅ parsowanie i walidacja konfiguracji
  policy.ts           ✅ algorytm z ACCESS-MODES.md
  operation-policy.ts ✅ wczytanie docs/api/operation-policy.json (bez operacji excluded)
  catalog/            deklaratywne definicje operacji, po pliku na grupę
  tools/              budowanie narzędzi MCP z katalogu
  api/client.ts       ✅ wykonanie operacji, strażnik polityki, mapowanie błędów
  api/encoding.ts     ✅ ścieżki, form-urlencoded
  auth/credentials.ts ✅ magazyn systemowy, zmienne środowiskowe, plik .env
  env-file.ts         ✅ odczyt i walidacja pliku .env (właściciel, chmod 600, dozwolone klucze)
  auth/token-manager.ts ✅ logowanie i odświeżanie tokenu
  auth/cli.ts         ✅ auth login / status / logout
  auth/terminal.ts    ✅ prompt bez echa
  auth/status.ts      ✅ stan uwierzytelnienia dla bedbooking_server_info
  logging.ts          ✅ stderr + redakcja sekretów
  remote/config.ts    ✅ ustawienia `serve` (adres publiczny, wystawca, dozwolone `sub`)
  remote/auth.ts      ✅ weryfikacja tokenów JWT, zakresy, odkrywanie JWKS
  remote/http.ts      ✅ serwer HTTP: metadane zasobu, Host/Origin, uwierzytelnienie, MCP na żądanie
test/
docs/
```

### Jedno źródło prawdy

`docs/api/operation-policy.json` określa grupę, poziom dostępu i nazwę narzędzia każdej operacji. Kod importuje
ten plik bezpośrednio; `catalog/` dokłada do każdej operacji to, czego polityka nie zawiera (schemat parametrów,
kodowanie, opis dla modelu). Test pilnuje, by każda operacja ze statusem `implemented` miała definicję w
`catalog/` i odwrotnie.

### Narzędzia definiowane deklaratywnie

Jedna definicja operacji = metoda, szablon ścieżki, schemat `zod` parametrów, sposób kodowania. Z niej powstaje
narzędzie MCP, walidacja wejścia i żądanie HTTP. Dzięki temu 66 narzędzi nie oznacza 66 ręcznie pisanych
handlerów, a testy budowy żądań można prowadzić tabelarycznie.

## Specyfika API, którą trzeba obsłużyć

Ustalone na podstawie specyfikacji i odczytów z żywego API (2026-11-12, tylko struktura odpowiedzi, bez zapisywania
danych). Pozycje oznaczone ⚠ nadal wymagają potwierdzenia.

| Cecha | Konsekwencja |
|---|---|
| Parametry w ścieżce w stylu `/klucz/wartość/` | Własny builder ścieżek z kodowaniem wartości; walidacja typów zapobiega wstrzyknięciu segmentów (`/`, `..`) |
| Opcjonalne segmenty ścieżki (np. `date_from`, `stage` w liście rezerwacji; `id_room` w cenniku) | Builder usuwa pominięty segment razem z kluczem, a filtry spoza szablonu dopisuje jako `/klucz/wartość`. Potwierdzone: filtry `date_from`+`date_to`, `id_room`, `stage` działają; samo `date_from` bez `date_to` jest po cichu ignorowane, dlatego narzędzie wymaga obu |
| Wszystkie wartości w odpowiedziach to napisy (`"id": "12"`, `"capacity": "4"`) | Narzędzia przyjmują liczby, a w wynikach zostawiają napisy z API |
| Obiekty mają dziesiątki pustych pól | Wyniki są kompaktowane (bez `null`, `""`, pustych tablic) — mniej tokenów dla modelu |
| Pokój zawiera `ical_token` — klucz do publicznego kanału iCal | Usuwany z każdego wyniku: to poświadczenie, nie dane pokoju |
| Obiekt zawiera poświadczenia PayU (`payu_posid`, `payu_posauth`, `payu_clientid`, `payu_secret`, `payu_signature`) | Usuwane z każdego wyniku. Dodatkowo `withoutSecrets` usuwa na każdej głębokości pola o nazwach typu `*secret*`, `*token*`, `*api_key*`, `*password*`, `*signature*` z wyników obiektów i ustawień integracji cenników |
| Macierz cen (`pricemulti/index`) to nie ceny dzienne, tylko okresy | Potwierdzone na żywym API: per pokój i kanał (`bedbooking`, `booking`, `airbnb`) lista okresów `price_day_from`–`price_day_to` z `standard` = cena za noc według liczby osób. Obok cen każdy pokój ma `restrictions`: per kanał okresy `restriction_day_from`–`restriction_day_to` z `restriction_min_stay` i pozostałymi limitami (0 = brak); `pricemulti/settings` nie ma wartości domyślnych, tylko przełączniki typów restrykcji (potwierdzone przez właściciela 2026-11-24) (wcześniejsza notatka „restrykcji tu nie ma” była błędna — sprawdzone 2026-11-20). Wynik opakowany w `{ rooms }`; okres zapytania do 366 dni |
| Ustawienia cennika i ustawienia pokoju przychodzą jako tablica jednoelementowa | Rozpakowywane do obiektu. Flagi to napisy `"1"`/`"0"` |
| `id_room` w macierzy cen: w ścieżce API bierze tylko jeden pokój — przy `1,2`, `1;2`, `1|2` po cichu pierwszy, przy `[1,2]` zwraca 401. Kilka pokoi działa jako powtórzony parametr zapytania `?id_room[]=1&id_room[]=2` (sprawdzone 2026-11-15) | Narzędzie przyjmuje `id_rooms`: jeden pokój idzie w ścieżce, kilka — w zapytaniu |
| Cenniki działają na planie właściciela (bez 403); w obiekcie z żywego API nie ma pól `payu_*` | Filtr PayU zostaje — inne konta mogą mieć skonfigurowane płatności online |
| Ciało `application/x-www-form-urlencoded` z tablicami (`days[]`, `rooms[]`, `kidsAge[]`) | Enkoder powtarzający klucz z `[]` |
| `pricemulti/index` i `pricemulti/batch` przyjmują JSON | Kodowanie wybierane per operacja |
| Odpowiedzi w kopercie `{ "messages": [...], "items": [...] }` | Jednolite rozpakowanie; `messages` przekazywane modelowi |
| Kody błędów 401, 403, 412 | 401 → odświeżenie tokenu i jedna powtórka; 403 → brak uprawnień lub funkcji w planie; 412 → błąd walidacji po stronie API |
| Format błędów (sprawdzone na żywym API, bez konta) | Zły token: 401 i `{"messages":["Unauthorized"],"items":[],"error":"Unauthorized"}`. Złe dane logowania: 400 i `{"error":"invalid_client","error_description":"..."}` |
| Daty jako znacznik czasu (`start_time`, `modify_date`) lub `YYYY-MM-DD` — zależnie od endpointu | Narzędzia przyjmują daty ISO i konwertują. Potwierdzone: `start_time`/`end_time` to północ UTC; wyniki dostają `start_date`/`end_date` w `YYYY-MM-DD` |
| Paginacja w ścieżce (`page_size` maks. 5000, `page`) | Domyślnie 50 rezerwacji / 100 pokoi na stronę. Koperta listy ma `next_page`, `max_page`, `count`; narzędzia zwracają je jako `pagination`. API ignoruje `page_size` poniżej 10 |
| PDF rezerwacji | Wbrew specyfikacji to JSON z polem `pdf` w base64 (nie odpowiedź binarna). Zwracany jako zasób MCP (`resource` z `mimeType: application/pdf`) |
| Wycena i wolne pokoje bez zdefiniowanego cennika | Wycena: 404 „Price not found for requested params”; wolne pokoje: pusta lista. Opisane w narzędziach, żeby model nie wnioskował „brak wolnych miejsc” |
| Słowniki przyjmują `lang` jako `pl`, `en`, `pt_BR` (potwierdzone; `pl` i `pl_PL` dają ten sam wynik). Specyfikacja błędnie podaje `integer` dla typów pokoi | Wspólne pole `lang` z walidacją `^[a-z]{2}(_[A-Z]{2})?$`, domyślnie `pl` |
| Źródła rezerwacji, typy płatności i usługi dodatkowe mają flagę `deleted`; usunięte pozycje API zwraca nadal (na koncie właściciela 8 z 18 źródeł) | Domyślnie ukrywane, `include_deleted: true` je pokazuje |
| Rekord użytkownika zawiera dane marketingowe (`utm_*`, `initial_referrer`), zgody cookies i flagi interfejsu | `bedbooking_account_get` zwraca tylko pola identyfikujące konto; czasy jako ISO UTC |
| Koperta bywa `{"messages":[""]}` — pusty komunikat | Klient odrzuca puste komunikaty, żeby nie opakowywały wyniku |
| Lista szablonów (`misc/templates`) zwraca szablony domyślne, dopóki właściciel ich nie zmieni; ich ID daje 404 w `template/index/id` | Opisane w obu narzędziach; lista zawiera pełną treść. Lista przyjmuje `lang` w zapytaniu (`?lang=`) — klient obsługuje parametry zapytania |
| `items` bywa pojedynczym obiektem zamiast listy (faktura, udogodnienia) | Narzędzia czytają oba kształty |
| Faktura ma pole `link`: adres w `api.bed-booking.com` z podpisem w parametrach, który bez logowania przekierowuje do systemu fakturowego z `api_token` i `fast_login` — otwiera konto fakturowe właściciela (sprawdzone 2026-11-15) | To poświadczenie, nie odnośnik do PDF: `link` jest zawsze usuwany z wyniku (SECURITY.md) |
| Udogodnienia: słownik (`amentity/list`) pogrupowany według kategorii; przypisania (`amentity/index`) to mapa „ID udogodnienia → wartości”, gdzie `"0"` = cały obiekt, a inne wartości to ID pokoi, do których udogodnienie jest ograniczone. Konto bez udogodnień dostaje `[]` | Słownik spłaszczany do listy z kategorią; przypisania jako `{ id_amenity, whole_object, rooms }` |
| Powiadomienia (`POST notification/index/...`) to odczyt; elementy mają zagnieżdżone `data` z tytułem, komunikatem i czasem jako znacznik Unix | Zwracane z paginacją, bez przekształceń |
| Edycja rezerwacji ma dwa warianty. `PUT reservation/index/id_reservation/{id}` zmienia tylko przesłane pola (wystarczą `id_calendar`, `id_room` i zmieniane pola). `POST reservation/update/...` zastępuje cały rekord: pominięte pola opcjonalne (telefon, opis, liczba osób) zostają wyczyszczone, a bez `start_time` odpowiada 409 „Period is not free” (sprawdzone 2026-11-16 na rezerwacji testowej) | Narzędzie edycji używa `PUT`; wariant `POST` pozostaje `excluded`. Obie edycje odpowiadają kopertą z komunikatem `updated record` i zaktualizowaną rezerwacją w `items` (tablica); utworzenie — komunikatem `OK` |
| Edycja pokoju (`POST room/update/`): specyfikacja wymaga tylko `id_room` i `id_calendar` i wymienia 16 pól formularza (bez adresu, tytułu i powiązań z kanałami). Sprawdzone 2026-11-25 za zgodą właściciela na pokoju technicznym: adres, tytuł i pozostałe pola spoza formularza przetrwały zapis, ale **`size` i `additional_equipment` (spoza specyfikacji formularza) zapis bez nich ustawia na `null`**; wysłane — API je zapisuje (`12` wraca jako `"12.00"`). Odpowiedź: `Room was updated` i pokój w `items`. Odczyt: wszystkie wartości to napisy; `room_service_cleaning`/`_bedding`/`_towels` to znaczniki czasu, `room_service_cleaning_stage` to status sprzątania (0 czeka, 1 w toku, 2 posprzątany). Wpływu na kanały nie sprawdzaliśmy | `bedbooking_rooms_update` czyta pokój i odsyła wszystkie pola formularza oraz `size` i `additional_equipment`, z podmienionymi tylko podanymi; pozycję, znaczniki czasu, kolor i `fixed_price` (znaczenie nieznane) zawsze bez zmian; pole, którego pokój nie ma, jest pomijane zamiast wysłane puste. Odmawia zapisu pokoju usuniętego lub innego niż żądany |
| Utworzenie, sortowanie i usunięcie pokoju (`POST room/index/`, `POST room/sort`, `DELETE room/index/id_room/{id}`): według specyfikacji utworzenie wymaga `name`, `capacity` i `type`; sortowanie przyjmuje tylko `rooms[]` (bez kalendarza) i nie mówi, co z pokojami pominiętymi; usunięcie odpowiada `items: [{ id_room }]`. Lista rezerwacji pomija rezerwacje usunięte, a filtr `id_room` z `date_from`+`date_to` działa (patrz wyżej). Na żywo niesprawdzone; możliwy wpływ nowego pokoju na abonament **Na żywo 2026-12-03** (pokój testowy, za zgodą właściciela): utworzony pokój dostaje `position` na końcu listy; usunięcie jest miękkie (`deleted` 1 w odczycie pojedynczym, brak na liście); `room/sort` zawsze odpowiada `401 Unauthorized` (także ze świeżym tokenem) i nie zmienia kolejności. Panel zmienia kolejność przez `position` w `room/update` (żądanie podejrzane przez właściciela): po zmianie w panelu poprzedni pokój z pozycji 8 miał 9, a wszystkie pokoje nowy `modify_date` — ale zapis `position` przez `room/update` z naszego serwera (na żywo, za zgodą właściciela) zmienia tylko ten pokój: dwa pokoje miały wtedy 9. Przenumerowanie pozostałych robi więc panel, osobnymi zapisami | `rooms_create` wysyła tylko podane pola (powierzchnię i wyposażenie ustawia potem `rooms_update`); `rooms_sort` czyta listę pokoi (do 500) i odrzuca listę niepełną, z obcym pokojem lub z powtórzeniem; `rooms_delete` czyta rezerwacje pokoju od dziś (UTC) na 3 lata i odmawia, gdy jakaś jest (także policzona poza pierwszą stroną), a usunięcie uznaje tylko po zwrocie `id_room` tego pokoju; `room/sort` wykluczone, kolejność zmienia `bedbooking_rooms_update` przez `position` |
| Zapis udogodnień (`POST amentity/index`): specyfikacja podaje `id_object` i `amentities` jako tablicę ID w formularzu, ale panel (żądania podejrzane przez właściciela 2026-12-03) wysyła JSON z całą mapą: `{"id_object":…, "amentities":{"1":{"0":0}, "81":{"0":"920071","1":"976499"}}}` — wartości jako obiekt kluczowany pozycją, cały obiekt jako liczba `0`, pokoje jako napisy z ID. Udogodnienie dotyczy albo całego obiektu, albo listy pokoi (zmiana na pokoje zastępuje `0`). Udogodnienia pokoi panel zapisuje tym samym żądaniem; `amentity/room` i `amentity/batch` są nieużywane i wykluczone. Odczyt zwraca tę samą mapę z tablicami napisów. Na żywo 2026-12-03 (za zgodą właściciela): przypisanie nieużywanego udogodnienia do pokoju technicznego zapisane w tym formacie, reszta mapy bez zmian, odczyt pokoju je pokazuje; usunięcie przywraca mapę identyczną | `bedbooking_amenities_set` czyta bieżącą mapę, w `set` ustawia udogodnienie na cały obiekt albo na podane pokoje (zastępując poprzednie przypisanie), w `remove` je usuwa, resztę odsyła bez zmian w formacie panelu; odmawia, gdy usuwane nie jest ustawione, gdy nic się nie zmienia, gdy mapa miałaby być pusta albo ma nieoczekiwany kształt. Wynik: wszystkie udogodnienia oraz „przed" i „po" dla zmienionych |
| Edycja obiektu (`PUT object/index/`): w specyfikacji ok. 100 pól, wymagane `name`, `post_code`, `city`, `street`, `email`, `phone`, `account_number`, `daynightFrom`/`daynightTo`, `id_currency`; `id_object` nie jest wymieniony. **Sprawdzone na żywo 2026-12-03 za zgodą właściciela — specyfikacja jest błędna:** bez `id_object` API odpowiada 412 (`id_object - Field required`); z `id_object`, polami wymaganymi w postaci z odczytu i `phone2` zapis przeszedł, ale `phone2` się nie zapisał, a `account_number` został **wyczyszczony** (pozostałe pola bez zmian). Numer konta właściciel przywrócił w panelu. Żądanie panelu (podejrzane przez właściciela): JSON z `id`, `id_currency`, `name`, `country`, `street`, `post_code`, `city`, `type`, `phone`, `email`, `www`, `facebook`, `company_*` (nazwa, kraj, ulica, kod, miasto, NIP), `ta_account_number`, `swift` — liczby jako liczby. Bez `account_number`: API ustawia go z `ta_account_number` (po zapisie z panelu oba są równe), co tłumaczy wyczyszczenie konta. Na żywo 2026-12-03 (za zgodą właściciela): `PUT` w tym formacie zapisał zmianę adresu Facebooka, wszystkie pozostałe pola (w tym oba numery konta) bez zmian, przywrócenie bez różnic | `bedbooking_objects_update` wysyła tę sekcję w całości jak panel: dane firmy, `ta_account_number` i `swift` z odczytu (zmienić się ich nie da), zmienia nazwę, adres, kraj, telefon, e-mail, stronę i Facebooka; odmawia, gdy odczyt nie ma `id`, konta lub innego pola wymaganego, gdy liczba ma zły format i gdy nic się nie zmienia |
| Słowniki, powiadomienia i szablony (zapisy): według specyfikacji słowniki (`provenances`, `typeofpaymentdictionary`) przyjmują `name` i `deleted` (0/1), bez operacji usunięcia; powiadomienia — `id` (usunięcie także `delete_all`); szablon — `id` (tylko własny), `id_type`, `id_status`, `lang`, `title`, `content`. Odczyt (2026-12-03): szablony konta są domyślne (`id_user` puste, `language` `pl_PL`), słowniki mają pozycje ukryte (`deleted` 1) i duplikat nazwy wśród widocznych. Na żywo 2026-12-03 (słowniki, za zgodą właściciela): utworzenie zwraca nową pozycję z datami; edycja odpowiada „updated record”; **edycja źródła rezerwacji zeruje `create_date` i `modify_date`** (typ płatności je zachowuje), a lista z `modify_date/0` pomija pozycje z datą 0 — `-1` zwraca wszystkie. Powiadomień i szablonów na żywo nie sprawdzaliśmy | Słowniki: listy i odczyt przed zapisem z `modify_date/-1`, odmowa duplikatu widocznej nazwy, edycja zawsze z całą pozycją, ukrywanie zamiast usuwania. Powiadomienia: jedno ID, `delete_all` nigdy. `bedbooking_templates_update`: szablon domyślny zapisuje jako nowy własny (bez `id`), własny po `id`; `lang` z pola `language` odczytu |
| `DELETE reservation/index/id_reservation/{id}` to usunięcie miękkie: odpowiedź 200 z komunikatem `updated record` i rekordem w `items`; potem `GET` po ID nadal zwraca rezerwację z `deleted: "1"`, a lista rezerwacji jej nie pokazuje (sprawdzone 2026-11-16 na rezerwacji testowej) | Narzędzie usuwania potwierdza usunięcie na podstawie `deleted`; `bedbooking_reservations_get` powinno wyraźnie oznaczać rekord usunięty, żeby model nie traktował go jak aktywnej rezerwacji |
| Liczba gości w rezerwacji: `persons` to dorośli, `kids` to liczba dzieci, a `kids_age` to napis z listą JSON (`"[5,8]"`, przy braku dzieci `"[]"` lub pusty) — sprawdzone odczytem i zapisem 2026-11-16. `price` nie jest liczona przy zapisie (bez podania zapisuje się 0) i nie zmienia się przy zmianie dat | Narzędzia przyjmują `adults` i `children_ages` i same wyliczają `persons`, `kids` i `kids_age`; opisy narzędzi mówią, że cenę trzeba podać (np. z wyceny) |
| Dni oznaczone należą do całego kalendarza — żądania nie mają pola pokoju. Zapis (`calendar/addday`, `delday`, `days`) przyjmuje `days[]`; specyfikacja nie podaje formatu daty, a `addday` z datami `YYYY-MM-DD` działa (odpowiedź `added`, sprawdzone 2026-11-19 za zgodą właściciela). Dni dodane przez API są widoczne w panelu jako zaznaczone, a odznaczone ręcznie w panelu znikają z odczytu API. ⚠ Nie wiadomo, do czego dni oznaczone służą i czy coś zmieniają (właściciel nie zauważył skutków) — pytanie 11 w ROADMAP. `delday` i `days` niesprawdzone na żywo | Narzędzia wysyłają daty `YYYY-MM-DD`, bez powtórzeń i posortowane; `replace` wymaga niepustej listy (czyszczenie wszystkich dni tylko przez `remove`) |
| Zapis cen (`pricemulti/index`, JSON): `periods` z `start`/`end` jako `Y-m-d`, `prices.standard` = cena za noc według liczby osób, `ignore_restrictions: 1` zostawia restrykcje (według specyfikacji). Sprawdzone 2026-11-20 za zgodą właściciela na pokoju bez cennika i bez udostępnienia: `end` to ostatnia noc w cenie (włącznie); ceny są przechowywane per noc — pominięte liczby osób zostają bez zmian, a okres nakryty częściowo dzieli się na części; cena `0` i pusty napis zapisują się jako `0.00`, a panel podświetla takie dni na czerwono jako błąd; cenę usuwa dopiero `null` — znika `standard`, w macierzy zostaje okres bez cen, wycena odpowiada 404 „Price not found”, a panel pokazuje dni jak przed nadaniem ceny (potwierdzone przez właściciela). Usunięcie cen to sposób na wyłączenie pokoju ze sprzedaży. Odpowiedź: `Prices saved` albo `Prices already set`. ⚠ Nieznane: czy zmiana przelicza ceny Booking.com wyliczane z własnych (pokój testowy nie był powiązany z kanałem) | `bedbooking_prices_set`: tylko cennik `bedbooking`, jeden okres, kwoty jako napisy z dwoma miejscami po przecinku; `null` usuwa cenę, `0` jest odrzucane z podpowiedzią; usunięte ceny widoczne w wyniku jako `null`; `changed: false` przy `Prices already set` |
| Restrykcje w zapisie cen (`pricemulti/index` z `ignore_restrictions: 0`), sprawdzone 2026-11-20 za zgodą właściciela na pokoju technicznym: cennik `bedbooking` zachowuje tylko typy restrykcji **włączone w ustawieniach obiektu** (`pricemulti/settings`, flagi `restriction_* = "1"`); pozostałe API przyjmuje (`Prices saved`) i po cichu pomija. 20.11 włączone były tylko `restriction_min_stay` i `restriction_min_before_arrival`; 2026-11-23, po włączeniu przez właściciela „minimalnej długości pobytu przez”, API zachowało też `restriction_min_stay_thru`. Zapis zastępuje cały zestaw restrykcji okresu: pole pominięte zostaje wyzerowane; wszystkie zera usuwają okres restrykcji z odczytu. Zapis samych restrykcji (bez klucza `prices`) zostawia ceny bez zmian. Tablice `*_days`: indeks 0 nieużywany, potem poniedziałek–niedziela — `[false, false × 5, true, true]` na tygodniu 1–7.12.2026 dało restrykcję tylko na sobotę i niedzielę (odczyt API i panel, potwierdzone przez właściciela). Zapis z wybranymi dniami czyści restrykcje pozostałych dni okresu (ustawienie samego poniedziałku usunęło wcześniejszą restrykcję weekendu). `restriction_min_before_arrival` jest w godzinach, a panel pokazuje pełne dni: zapisane 24 panel pokazał jako 1 dzień przed przyjazdem (potwierdzone przez właściciela). | `bedbooking_prices_set` przyjmuje `restrictions: { min_stay, min_stay_through, min_days_before_arrival }` — dni przeliczane na godziny (× 24) — wszystkie pola wymagane (0 = brak), inne odrzucane; opcjonalne `weekdays` (`mon`…`sun`, domyślnie wszystkie) — opis ostrzega, że pozostałe dni okresu tracą restrykcje; bez `restrictions` wysyła `ignore_restrictions: 1` |
| Zapis cen hurtem (`pricemulti/batch`, JSON): `items` z `rooms`, `periods` i `prices` jak w `pricemulti/index`; według specyfikacji `prices` są wymagane w każdej pozycji, `ignore_restrictions` dotyczy całej paczki, a pozycje z tymi samymi pokojami API grupuje w jedną aktualizację. Sprawdzone 2026-11-23 za zgodą właściciela na pokoju w sprzedaży (w terminie zablokowanym, z wysokimi cenami testowymi): odpowiedź `items` z `index` i `status` (`saved` / `already_set`); komunikaty `Prices saved`, `Prices already set` albo oba `Prices saved` + `Some prices were already set` przy częściowej zmianie; pominięte liczby gości zostają bez zmian; paczka z `ignore_restrictions: 1` nie zmienia restrykcji (także ustawionych ręcznie w panelu); zmiana samych restrykcji przy niezmienionych cenach daje `saved`; okresy podzielone przez zapis łączą się z powrotem, gdy ceny znów są równe. Nie sprawdzaliśmy nakładających się nocy ani pozycji bez restrykcji przy `ignore_restrictions: 0` — narzędzie ich nie wysyła | `bedbooking_prices_set_batch`: do 50 pozycji, każda z cenami; restrykcje we wszystkich pozycjach albo w żadnej (inaczej błąd — pozycja bez nich mogłaby je stracić); nakładające się noce tego samego pokoju w dwóch pozycjach odrzucane; wynik per pozycja z `changed` dopasowanym po `index`, bez `changed`, gdy API go nie poda |
| Ceny i restrykcje a Booking.com (2026-11-23, za zgodą właściciela; Extranet sprawdzał właściciel): pokój powiązany z Booking.com ma w `pricemulti/room` listę planów (`integrations.booking`: `booking_id_pricing`, `active`, `percent`). Plan z `active: "1"` jest zależny — BedBooking wylicza jego ceny z własnego cennika z narzutem `percent`, zaokrąglając **w górę** do pełnej kwoty, i kopiuje do niego restrykcje; widać to od razu w macierzy (kanał `booking`) i w Extranecie. Do Booking.com dociera `restriction_min_stay_thru` (Extranet pokazuje go jako minimalną długość pobytu) i `restriction_min_before_arrival`; **`restriction_min_stay` (pobyt minimalny w dniu przyjazdu) nie dociera** — tak samo przy zapisie z panelu. Plan niezależny (`active: "0"`) zapisuje się przez `pricelist: "booking"` + `external_pricing_id`: ceny i restrykcje trafiają tylko do niego, inne plany i cennik własny bez zmian; `null` usuwa ceny (zostaje okres bez cen). Ceny planów niezależnych żyją w BedBooking tylko wtedy, gdy ktoś je tam zapisał. Wycena (`reservation/price`) liczy cenę także dla pobytu krótszego niż minimalny — restrykcji nie sprawdza | Oba narzędzia zapisu cen mają opcjonalne `booking_rate_plan_id` (plan niezależny); opis zabrania zapisu planu zależnego. Opisy restrykcji mówią, że minimalną długość pobytu w Booking.com ustawia `min_stay_through`, a `min_stay` nie jest tam przekazywany. Airbnb: zakładamy to samo zachowanie (`pricelist: "airbnb"`), niezweryfikowane i nieobsługiwane |
| Formularze ustawień (`pricemulti/food`, `restrictions`, `prices`, `taxes`): specyfikacja opisuje `formData` z wszystkimi polami wymaganymi i nieopisanymi tablicami `kids`/`taxes`. Panel BedBooking wysyła do tych samych adresów JSON (podejrzane przez właściciela 2026-11-24): przełączniki jako `true`/`false`, kwoty jako napisy `"2.50"`, listy jako obiekty z kluczami `"0"`, `"1"`…; przedział wieku dzieci ma `ageFrom`/`ageTo`/`foodDiscount` i `age_from`/`age_to` oraz `id` istniejącego przedziału; przedział opłaty dziecięcej ma `price` i `taxes` (ta sama kwota), a `id` tylko istniejący (podejrzany przedział był nowy). Formularz zastępuje całość — pominięte pole przepada. Sprawdzone na żywo 2026-11-24 za zgodą właściciela (każdy formularz: zmiana i powrót, w tym `food` w formacie JSON wywnioskowanym z pozostałych): przedział **bez `id` API dopisuje**, nawet obok identycznego (zapis podatków dodał duplikat), przedział z `id` zmienia, a **pominiętego nie usuwa**; usuwa przedział wysłany z `id` i `"deleted": 1` (tak robi panel — podejrzane przez właściciela; dla opłaty dziecięcej sprawdzone na żywo, dla przedziałów wieku nie). `localtax_kids` przetrwał zapis podatków. Wyłączenie typu restrykcji (`restriction_* = false`) **kasuje** wartości tego typu we wszystkich okresach (cennik i kopia w planie zależnym Booking.com pokazują 0, okres zostaje pusty), a ponowne włączenie ich nie przywraca (sprawdzone na żywo 2026-11-24). Pusty okres znika dopiero po zapisie zer na niezerowej wartości — zapis zer na zerach daje `Prices already set` i okres zostaje | Narzędzia czytają najpierw `pricemulti/settings` (mechanizm `current` w definicji narzędzia: zawsze operacja odczytu, a gdy odczyt jest niedostępny, narzędzia nie ma na liście) i odsyłają cały formularz z podmienionymi tylko podanymi polami. Waluta, `short_stay_price`, `long_stay_price` i `localtax_days` zawsze bez zmian. Brak odczytu albo brak potrzebnego pola = nic nie wysłane. W trybie „na sucho” odczyt idzie, zapis nie. Przedziały wysyłane z `id`; lista bez któregoś z obecnych przedziałów jest odrzucana; przedział z `remove: true` idzie z `"deleted": 1`, a nie liczy się przy sprawdzaniu nakładania wieku |
| Formularze po kilkadziesiąt pól (rezerwacja 50, obiekt 94) | Schemat z polami wymaganymi + opcjonalnymi; opisy pól ze specyfikacji |
| Powtórzone `operationId` w specyfikacji | Operacje identyfikujemy kluczem `METODA ścieżka` |

## Obsługa błędów

- Błąd API → wynik narzędzia z `isError: true`, kodem HTTP i komunikatami z koperty; bez nagłówków żądania.
- Błąd polityki (strażnik) → jednoznaczny komunikat „operacja niedostępna w bieżącym trybie".
- Brak poświadczeń → komunikat kierujący do `bedbooking-mcp auth login`; serwer mimo to startuje, aby klient
  mógł pokazać przyczynę przez `bedbooking_server_info`.
- Limit czasu żądania i brak automatycznych powtórek dla zapisów (ryzyko zdublowania rezerwacji).

## Dystrybucja

v1: uruchamianie z repozytorium (`npx` ze ścieżki lokalnej lub z prywatnego repo GitHub). Publikacja w npm
i paczka `.mcpb` dla Claude Desktop — do decyzji w M5.
