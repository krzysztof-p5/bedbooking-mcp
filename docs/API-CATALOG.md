# Katalog operacji API BedBooking

> Plik generowany — nie edytuj recznie. Zrodlo: [api/operation-policy.json](api/operation-policy.json)
> i [api/operations-index.json](api/operations-index.json) (operacje API v2.1.0). Regeneracja: `npm run catalog`.

## Podsumowanie

- Operacje w API: **75**, w zakresie MCP: **59**, wykluczone: **16**
- Postep implementacji: **59 / 59**
- Poziomy dostepu: odczyt 34, zapis 21, destrukcyjne 4

| Grupa | Opis | Odczyt | Zapis | Destrukcyjne | Gotowe |
|---|---|---:|---:|---:|---:|
| `reservations` | Rezerwacje: lista, szczegoly, wycena, PDF, tworzenie, edycja, usuwanie | 4 | 2 | 1 | 7/7 |
| `calendars` | Kalendarze i oznaczone dni | 4 | 2 | 1 | 7/7 |
| `rooms` | Pokoje: lista, szczegoly, wolne terminy, edycja, sortowanie | 3 | 2 | 1 | 6/6 |
| `amenities` | Udogodnienia obiektu i pokoi | 2 | 1 | 0 | 3/3 |
| `objects` | Obiekty noclegowe (profil obiektu) | 2 | 1 | 0 | 3/3 |
| `prices` | Cenniki, restrykcje, podatki, wyzywienie (PricesMulti) | 4 | 6 | 0 | 10/10 |
| `invoices` | Faktury do rezerwacji | 2 | 0 | 0 | 2/2 |
| `notifications` | Powiadomienia (booking.com, iCalendar) | 2 | 2 | 1 | 5/5 |
| `templates` | Szablony e-mail/SMS | 3 | 1 | 0 | 4/4 |
| `dictionaries` | Slowniki: waluty, kraje, typy obiektow/pokoi, uslugi, zrodla rezerwacji, formy platnosci | 7 | 4 | 0 | 11/11 |
| `account` | Dane konta uzytkownika (bez zmiany e-maila i hasla) | 1 | 0 | 0 | 1/1 |

## reservations

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_reservations_get` | odczyt | `GET /api/v2/reservation/index/id_reservation/{id_reservation}` | ✅ gotowe | Get a single reservation |
| `bedbooking_reservations_update` | zapis | `PUT /api/v2/reservation/index/id_reservation/{id_reservation}` | ✅ gotowe | Aktualizacja czesciowa (mniej pol wymaganych niz wariant POST) |
| `bedbooking_reservations_delete` | destrukcyjne | `DELETE /api/v2/reservation/index/id_reservation/{id_reservation}` | ✅ gotowe | Delete a single reservation |
| `bedbooking_reservations_create` | zapis | `POST /api/v2/reservation/index/` | ✅ gotowe | Add a new reservation |
| `bedbooking_reservations_list` | odczyt | `GET /api/v2/reservation/list/id_calendar/{id_calendar}/modify_date/{modify_date}/page_size/{page_size}/page/{page}` | ✅ gotowe | Get a list reservation |
| `bedbooking_reservations_quote_price` | odczyt | `GET /api/v2/reservation/price/id_room/{id_room}/date_from/{date_from}/date_to/{date_to}/persons/{persons}/kids/{kids}/kids_age/{kids_age}/service/{service}/service_persons/{service_persons}/` | ✅ gotowe | Get the price for reservation |
| `bedbooking_reservations_get_pdf` | odczyt | `GET /api/v2/reservation/pdf/id_reservation/{id_reservation}/lang/{lang}` | ✅ gotowe | PDF w base64 wewnatrz JSON - zwracany jako zasob MCP |

## calendars

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_calendars_list` | odczyt | `GET /api/v2/calendar/index` | ✅ gotowe | Get all calendars |
| `bedbooking_calendars_get` | odczyt | `GET /api/v2/calendar/index/id_calendar/{id_calendar}` | ✅ gotowe | Get a single calendar |
| `bedbooking_calendar_days_get` | odczyt | `GET /api/v2/calendar/days/id_calendar/{id_calendar}` | ✅ gotowe | Get marked days for calendar |
| `bedbooking_calendar_days_replace` | destrukcyjne | `POST /api/v2/calendar/days/` | ✅ gotowe | Nadpisuje caly zestaw oznaczonych dni |
| `bedbooking_calendar_days_add` | zapis | `POST /api/v2/calendar/addday/` | ✅ gotowe | Add marked days for calendar |
| `bedbooking_calendar_days_remove` | zapis | `POST /api/v2/calendar/delday/` | ✅ gotowe | Deleted marked days for calendar |
| `bedbooking_calendars_has_changes` | odczyt | `GET /api/v2/misc/changeinfo/last_sync_date/{last_sync_date}/id_calendar/{id_calendar}/` | ✅ gotowe | Get information about changes on server |

## rooms

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_rooms_list` | odczyt | `GET /api/v2/room/index/id_calendar/{id_calendar}/modify_date/{modify_date}/page_size/{page_size}/page/{page}` | ✅ gotowe | Get all undeleted rooms |
| `bedbooking_rooms_get` | odczyt | `GET /api/v2/room/index/id_room/{id_room}/id_calendar/{id_calendar}` | ✅ gotowe | Get a single room |
| `bedbooking_rooms_update` | zapis | `POST /api/v2/room/update/` | ✅ gotowe | Update a room |
| `bedbooking_rooms_create` | zapis | `POST /api/v2/room/index/` | ✅ gotowe | Add a new room |
| `bedbooking_rooms_delete` | destrukcyjne | `DELETE /api/v2/room/index/id_room/{id_room}` | ✅ gotowe | Delete a room |
| `bedbooking_rooms_find_free` | odczyt | `POST /api/v2/room/free` | ✅ gotowe | Odczyt mimo metody POST |

## amenities

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_amenities_get` | odczyt | `GET /api/v2/amentity/index/id_object/{id_object}/id_room/{id_room}` | ✅ gotowe | Get list of amentities for object/room |
| `bedbooking_amenities_set` | zapis | `POST /api/v2/amentity/index` | ✅ gotowe | Zapisuje cala mape udogodnien obiektu i pokoi (JSON, format z panelu) |
| `bedbooking_amenities_list_available` | odczyt | `GET /api/v2/amentity/list/` | ✅ gotowe | Get list of amentities |

## objects

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_objects_list` | odczyt | `GET /api/v2/object/index/` | ✅ gotowe | Get all user objects |
| `bedbooking_objects_update` | zapis | `PUT /api/v2/object/index/` | ✅ gotowe | JSON jak w panelu: id + cala sekcja danych obiektu; konto jako ta_account_number (bez niego API czysci account_number) |
| `bedbooking_objects_get` | odczyt | `GET /api/v2/object/index/id_calendar/{id_calendar}` | ✅ gotowe | Get one object |

## prices

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_prices_list_rooms` | odczyt | `GET /api/v2/pricemulti/rooms/id_calendar/{id_calendar}` | ✅ gotowe | Get rooms with integration settings |
| `bedbooking_prices_get_room` | odczyt | `GET /api/v2/pricemulti/room/id_calendar/{id_calendar}/id_room/{id_room}` | ✅ gotowe | Get room with integration settings |
| `bedbooking_prices_get_matrix` | odczyt | `GET /api/v2/pricemulti/index/id_object/{id_object}/id_calendar/{id_calendar}/start/{start}/end/{end}/id_room/{id_room}/` | ✅ gotowe | Get prices matrix |
| `bedbooking_prices_set` | zapis | `POST /api/v2/pricemulti/index/id_object/{id_object}/id_calendar/{id_calendar}` | ✅ gotowe | POST Prices |
| `bedbooking_prices_set_batch` | zapis | `POST /api/v2/pricemulti/batch/id_object/{id_object}/id_calendar/{id_calendar}` | ✅ gotowe | POST Prices batch |
| `bedbooking_prices_get_settings` | odczyt | `GET /api/v2/pricemulti/settings/id_object/{id_object}/id_calendar/{id_calendar}` | ✅ gotowe | Get prices settings |
| `bedbooking_prices_update_price_settings` | zapis | `POST /api/v2/pricemulti/prices/id_object/{id_object}/id_calendar/{id_calendar}` | ✅ gotowe | POST Prices settings |
| `bedbooking_prices_update_restrictions` | zapis | `POST /api/v2/pricemulti/restrictions/id_object/{id_object}/id_calendar/{id_calendar}` | ✅ gotowe | POST Restrictions settings |
| `bedbooking_prices_update_taxes` | zapis | `POST /api/v2/pricemulti/taxes/id_object/{id_object}/id_calendar/{id_calendar}` | ✅ gotowe | POST Taxes settings |
| `bedbooking_prices_update_food` | zapis | `POST /api/v2/pricemulti/food/id_object/{id_object}/id_calendar/{id_calendar}` | ✅ gotowe | POST Food settings |

## invoices

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_invoices_get` | odczyt | `GET /api/v2/invoice/index/id_reservation/{id_reservation}` | ✅ gotowe | Get a single invoice from reservation |
| `bedbooking_invoices_list_rates` | odczyt | `GET /api/v2/invoice/rates` | ✅ gotowe | Get rates |

## notifications

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_notifications_count` | odczyt | `GET /api/v2/misc/numberofnotifications/` | ✅ gotowe | Get numbers of booking.com and icalendar notifications |
| `bedbooking_notifications_list` | odczyt | `POST /api/v2/notification/index/lang/{lang}/page/{page}/modify_date/{modify_date}` | ✅ gotowe | Odczyt mimo metody POST |
| `bedbooking_notifications_mark_read` | zapis | `POST /api/v2/notification/read/` | ✅ gotowe | Read notifications |
| `bedbooking_notifications_delete` | destrukcyjne | `POST /api/v2/notification/delete/` | ✅ gotowe | Delete notifications |
| `bedbooking_notifications_mark_seen` | zapis | `POST /api/v2/notification/seen/` | ✅ gotowe | Seen notifications |

## templates

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_templates_list` | odczyt | `GET /api/v2/misc/templates/` | ✅ gotowe | Get templates email/sms |
| `bedbooking_templates_get` | odczyt | `GET /api/v2/template/index/id/{id}` | ✅ gotowe | get template |
| `bedbooking_templates_update` | zapis | `POST /api/v2/template/index/` | ✅ gotowe | update template |
| `bedbooking_templates_get_default` | odczyt | `GET /api/v2/template/default/lang/{lang}` | ✅ gotowe | get template |

## dictionaries

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_dict_currencies` | odczyt | `GET /api/v2/misc/currency/` | ✅ gotowe | get currency dictionary |
| `bedbooking_dict_countries` | odczyt | `GET /api/v2/misc/country/lang/{lang}` | ✅ gotowe | get country dictionary |
| `bedbooking_dict_object_types` | odczyt | `GET /api/v2/misc/objecttype/lang/{lang}` | ✅ gotowe | get types of object |
| `bedbooking_dict_room_types` | odczyt | `GET /api/v2/misc/roomtypes/lang/{lang}/` | ✅ gotowe | Get list of room types |
| `bedbooking_provenances_list` | odczyt | `GET /api/v2/provenances/index/modify_date/{modify_date}` | ✅ gotowe | Get the provenances list |
| `bedbooking_provenances_create` | zapis | `POST /api/v2/provenances/index` | ✅ gotowe | Add a new provenances |
| `bedbooking_provenances_update` | zapis | `POST /api/v2/provenances/update/id/{id}` | ✅ gotowe | Update a single provenances |
| `bedbooking_dict_services` | odczyt | `GET /api/v2/service/index/lang/{lang}` | ✅ gotowe | Get user additional services |
| `bedbooking_payment_types_list` | odczyt | `GET /api/v2/typeofpaymentdictionary/index/modify_date/{modify_date}` | ✅ gotowe | Get the list type of payment dictionary |
| `bedbooking_payment_types_create` | zapis | `POST /api/v2/typeofpaymentdictionary/index` | ✅ gotowe | Add a new type of payment dictionary |
| `bedbooking_payment_types_update` | zapis | `POST /api/v2/typeofpaymentdictionary/update/id/{id}` | ✅ gotowe | Update a single type of payment |

## account

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_account_get` | odczyt | `GET /api/v2/user/index` | ✅ gotowe | Get user data |

## Wykluczone

| Endpoint | Powod |
|---|---|
| `POST /api/v2/amentity/room` | Decyzja (2026-12-03): panel zapisuje udogodnienia pokoi przez amentity/index (cala mapa, obsluguje bedbooking_amenities_set); format tego endpointu nieopisany, a jedyne konto jest produkcyjne |
| `POST /api/v2/amentity/batch` | Decyzja (2026-12-03): panel go nie uzywa; amentity/index zapisuje wszystkie pokoje naraz, a format pola rooms jest nieopisany |
| `POST /api/v2/calendar/index/` | Decyzja wlasciciela (2026-11-19): brak potrzeby drugiego kalendarza; pola security_code i identifier nieopisane, a kalendarza nie da sie usunac przez API |
| `POST /api/v2/invoice/index/id_reservation/{id_reservation}` | Decyzja wlasciciela (2026-12-03): faktura to nieodwracalny dokument ksiegowy (numeracja, KSeF), API nie ma usuniecia ani korekty; faktury wystawiane w panelu |
| `GET /api/v2/misc/info/icalendar_notification_status/{icalendar_notification_status}/booking_notification_status/{booking_notification_status}/icalendar_notification_id_row/{icalendar_notification_id_row}/booking_notification_id_row/{booking_notification_id_row}/` | Endpoint techniczny aplikacji Android, bez wartosci dla asystenta |
| `POST /api/v2/object/index/` | Decyzja wlasciciela (2026-12-03): drugi obiekt obok jedynego wlasciciela nie jest potrzebny, a API nie ma operacji usuniecia obiektu |
| `POST /api/v2/object/logo/id_calendar/{id_calendar}` | Upload pliku (multipart) - poza zakresem v1 |
| `DELETE /api/v2/object/logo/id_calendar/{id_calendar}` | Bez uploadu logo usuwanie nie ma sensu - poza zakresem v1 |
| `POST /api/v2/reservation/update/id_reservation/{id_reservation}` | Duplikat PUT /reservation/index, ale zastepuje caly rekord: pominiete pola opcjonalne sa czyszczone (sprawdzone 2026-11-16). Edycja tylko przez PUT |
| `POST /api/v2/room/sort` | Decyzja (2026-12-03): API odpowiada 401 Unauthorized takze ze swiezym tokenem; panel zmienia kolejnosc przez position w room/update (bedbooking_rooms_update) |
| `POST /api/v2/template/reset` | Decyzja wlasciciela (2026-12-03): jednym wywolaniem kasuje wszystkie wlasne szablony wiadomosci do gosci |
| `PUT /api/v2/user/index/` | Zmiana e-maila/hasla konta - nigdy przez MCP |
| `PUT /api/v2/user/update` | Decyzja wlasciciela (2026-12-03): jezyk i formaty panelu maja mala wartosc dla asystenta, a zapis zmienia tez agreement i user_group |
| `POST /api/v2/user/register/` | Rejestracja nowego konta - nigdy przez MCP |
| `POST /api/v2/user/reset/` | Reset hasla - nigdy przez MCP |
| `POST /api/v2/user/password/` | Zmiana hasla - nigdy przez MCP |
