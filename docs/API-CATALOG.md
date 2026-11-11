# Katalog operacji API BedBooking

> Plik generowany — nie edytuj recznie. Zrodlo: [api/operation-policy.json](api/operation-policy.json)
> i [api/swagger.json](api/swagger.json) (API v2.1.0). Regeneracja: `npm run catalog`.

## Podsumowanie

- Operacje w API: **75**, w zakresie MCP: **67**, wykluczone: **8**
- Postep implementacji: **0 / 67**
- Poziomy dostepu: odczyt 34, zapis 28, destrukcyjne 5

| Grupa | Opis | Odczyt | Zapis | Destrukcyjne | Gotowe |
|---|---|---:|---:|---:|---:|
| `reservations` | Rezerwacje: lista, szczegoly, wycena, PDF, tworzenie, edycja, usuwanie | 4 | 2 | 1 | 0/7 |
| `calendars` | Kalendarze i oznaczone dni | 4 | 3 | 1 | 0/8 |
| `rooms` | Pokoje: lista, szczegoly, wolne terminy, edycja, sortowanie | 3 | 3 | 1 | 0/7 |
| `amenities` | Udogodnienia obiektu i pokoi | 2 | 3 | 0 | 0/5 |
| `objects` | Obiekty noclegowe (profil obiektu) | 2 | 2 | 0 | 0/4 |
| `prices` | Cenniki, restrykcje, podatki, wyzywienie (PricesMulti) | 4 | 6 | 0 | 0/10 |
| `invoices` | Faktury do rezerwacji | 2 | 1 | 0 | 0/3 |
| `notifications` | Powiadomienia (booking.com, iCalendar) | 2 | 2 | 1 | 0/5 |
| `templates` | Szablony e-mail/SMS | 3 | 1 | 1 | 0/5 |
| `dictionaries` | Slowniki: waluty, kraje, typy obiektow/pokoi, uslugi, zrodla rezerwacji, formy platnosci | 7 | 4 | 0 | 0/11 |
| `account` | Dane konta uzytkownika (bez zmiany e-maila i hasla) | 1 | 1 | 0 | 0/2 |

## reservations

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_reservations_get` | odczyt | `GET /api/v2/reservation/index/id_reservation/{id_reservation}` | ⬜ planowane | Get a single reservation |
| `bedbooking_reservations_update` | zapis | `PUT /api/v2/reservation/index/id_reservation/{id_reservation}` | ⬜ planowane | Aktualizacja czesciowa (mniej pol wymaganych niz wariant POST) |
| `bedbooking_reservations_delete` | destrukcyjne | `DELETE /api/v2/reservation/index/id_reservation/{id_reservation}` | ⬜ planowane | Delete a single reservation |
| `bedbooking_reservations_create` | zapis | `POST /api/v2/reservation/index/` | ⬜ planowane | Add a new reservation |
| `bedbooking_reservations_list` | odczyt | `GET /api/v2/reservation/list/id_calendar/{id_calendar}/modify_date/{modify_date}/page_size/{page_size}/page/{page}` | ⬜ planowane | Get a list reservation |
| `bedbooking_reservations_quote_price` | odczyt | `GET /api/v2/reservation/price/id_room/{id_room}/date_from/{date_from}/date_to/{date_to}/persons/{persons}/kids/{kids}/kids_age/{kids_age}/service/{service}/service_persons/{service_persons}/` | ⬜ planowane | Get the price for reservation |
| `bedbooking_reservations_get_pdf` | odczyt | `GET /api/v2/reservation/pdf/id_reservation/{id_reservation}/lang/{lang}` | ⬜ planowane | Odpowiedz binarna - zwracana jako zasob MCP |

## calendars

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_calendars_list` | odczyt | `GET /api/v2/calendar/index` | ⬜ planowane | Get all calendars |
| `bedbooking_calendars_get` | odczyt | `GET /api/v2/calendar/index/id_calendar/{id_calendar}` | ⬜ planowane | Get a single calendar |
| `bedbooking_calendars_create` | zapis | `POST /api/v2/calendar/index/` | ⬜ planowane | Add a new calendar |
| `bedbooking_calendar_days_get` | odczyt | `GET /api/v2/calendar/days/id_calendar/{id_calendar}` | ⬜ planowane | Get marked days for calendar |
| `bedbooking_calendar_days_replace` | destrukcyjne | `POST /api/v2/calendar/days/` | ⬜ planowane | Nadpisuje caly zestaw oznaczonych dni |
| `bedbooking_calendar_days_add` | zapis | `POST /api/v2/calendar/addday/` | ⬜ planowane | Add marked days for calendar |
| `bedbooking_calendar_days_remove` | zapis | `POST /api/v2/calendar/delday/` | ⬜ planowane | Deleted marked days for calendar |
| `bedbooking_calendars_has_changes` | odczyt | `GET /api/v2/misc/changeinfo/last_sync_date/{last_sync_date}/id_calendar/{id_calendar}/` | ⬜ planowane | Get information about changes on server |

## rooms

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_rooms_list` | odczyt | `GET /api/v2/room/index/id_calendar/{id_calendar}/modify_date/{modify_date}/page_size/{page_size}/page/{page}` | ⬜ planowane | Get all undeleted rooms |
| `bedbooking_rooms_get` | odczyt | `GET /api/v2/room/index/id_room/{id_room}/id_calendar/{id_calendar}` | ⬜ planowane | Get a single room |
| `bedbooking_rooms_update` | zapis | `POST /api/v2/room/update/` | ⬜ planowane | Update a room |
| `bedbooking_rooms_create` | zapis | `POST /api/v2/room/index/` | ⬜ planowane | Add a new room |
| `bedbooking_rooms_delete` | destrukcyjne | `DELETE /api/v2/room/index/id_room/{id_room}` | ⬜ planowane | Delete a room |
| `bedbooking_rooms_find_free` | odczyt | `POST /api/v2/room/free` | ⬜ planowane | Odczyt mimo metody POST |
| `bedbooking_rooms_sort` | zapis | `POST /api/v2/room/sort` | ⬜ planowane | Sort rooms |

## amenities

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_amenities_get` | odczyt | `GET /api/v2/amentity/index/id_object/{id_object}/id_room/{id_room}` | ⬜ planowane | Get list of amentities for object/room |
| `bedbooking_amenities_set_for_object` | zapis | `POST /api/v2/amentity/index` | ⬜ planowane | Post list of amentities for object/room |
| `bedbooking_amenities_set_for_room` | zapis | `POST /api/v2/amentity/room` | ⬜ planowane | Post list of amentities for object/room |
| `bedbooking_amenities_set_batch` | zapis | `POST /api/v2/amentity/batch` | ⬜ planowane | Post list of amentities for object/room |
| `bedbooking_amenities_list_available` | odczyt | `GET /api/v2/amentity/list/` | ⬜ planowane | Get list of amentities |

## objects

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_objects_list` | odczyt | `GET /api/v2/object/index/` | ⬜ planowane | Get all user objects |
| `bedbooking_objects_update` | zapis | `PUT /api/v2/object/index/` | ⬜ planowane | Update user object |
| `bedbooking_objects_create` | zapis | `POST /api/v2/object/index/` | ⬜ planowane | Add a new user object |
| `bedbooking_objects_get` | odczyt | `GET /api/v2/object/index/id_calendar/{id_calendar}` | ⬜ planowane | Get one object |

## prices

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_prices_list_rooms` | odczyt | `GET /api/v2/pricemulti/rooms/id_calendar/{id_calendar}` | ⬜ planowane | Get rooms with integration settings |
| `bedbooking_prices_get_room` | odczyt | `GET /api/v2/pricemulti/room/id_calendar/{id_calendar}/id_room/{id_room}` | ⬜ planowane | Get room with integration settings |
| `bedbooking_prices_get_matrix` | odczyt | `GET /api/v2/pricemulti/index/id_object/{id_object}/id_calendar/{id_calendar}/start/{start}/end/{end}/id_room/{id_room}/` | ⬜ planowane | Get prices matrix |
| `bedbooking_prices_set` | zapis | `POST /api/v2/pricemulti/index/id_object/{id_object}/id_calendar/{id_calendar}` | ⬜ planowane | POST Prices |
| `bedbooking_prices_set_batch` | zapis | `POST /api/v2/pricemulti/batch/id_object/{id_object}/id_calendar/{id_calendar}` | ⬜ planowane | POST Prices batch |
| `bedbooking_prices_get_settings` | odczyt | `GET /api/v2/pricemulti/settings/id_object/{id_object}/id_calendar/{id_calendar}` | ⬜ planowane | Get prices settings |
| `bedbooking_prices_update_price_settings` | zapis | `POST /api/v2/pricemulti/prices/id_object/{id_object}/id_calendar/{id_calendar}` | ⬜ planowane | POST Prices settings |
| `bedbooking_prices_update_restrictions` | zapis | `POST /api/v2/pricemulti/restrictions/id_object/{id_object}/id_calendar/{id_calendar}` | ⬜ planowane | POST Restrictions settings |
| `bedbooking_prices_update_taxes` | zapis | `POST /api/v2/pricemulti/taxes/id_object/{id_object}/id_calendar/{id_calendar}` | ⬜ planowane | POST Taxes settings |
| `bedbooking_prices_update_food` | zapis | `POST /api/v2/pricemulti/food/id_object/{id_object}/id_calendar/{id_calendar}` | ⬜ planowane | POST Food settings |

## invoices

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_invoices_get` | odczyt | `GET /api/v2/invoice/index/id_reservation/{id_reservation}` | ⬜ planowane | Get a single invoice from reservation |
| `bedbooking_invoices_create` | zapis | `POST /api/v2/invoice/index/id_reservation/{id_reservation}` | ⬜ planowane | Add a single invoice to reservation |
| `bedbooking_invoices_list_rates` | odczyt | `GET /api/v2/invoice/rates` | ⬜ planowane | Get rates |

## notifications

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_notifications_count` | odczyt | `GET /api/v2/misc/numberofnotifications/` | ⬜ planowane | Get numbers of booking.com and icalendar notifications |
| `bedbooking_notifications_list` | odczyt | `POST /api/v2/notification/index/lang/{lang}/page/{page}/modify_date/{modify_date}` | ⬜ planowane | Odczyt mimo metody POST |
| `bedbooking_notifications_mark_read` | zapis | `POST /api/v2/notification/read/` | ⬜ planowane | Read notifications |
| `bedbooking_notifications_delete` | destrukcyjne | `POST /api/v2/notification/delete/` | ⬜ planowane | Delete notifications |
| `bedbooking_notifications_mark_seen` | zapis | `POST /api/v2/notification/seen/` | ⬜ planowane | Seen notifications |

## templates

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_templates_list` | odczyt | `GET /api/v2/misc/templates/` | ⬜ planowane | Get templates email/sms |
| `bedbooking_templates_get` | odczyt | `GET /api/v2/template/index/id/{id}` | ⬜ planowane | get template |
| `bedbooking_templates_update` | zapis | `POST /api/v2/template/index/` | ⬜ planowane | update template |
| `bedbooking_templates_get_default` | odczyt | `GET /api/v2/template/default/lang/{lang}` | ⬜ planowane | get template |
| `bedbooking_templates_reset` | destrukcyjne | `POST /api/v2/template/reset` | ⬜ planowane | Przywraca wszystkie szablony do domyslnych |

## dictionaries

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_dict_currencies` | odczyt | `GET /api/v2/misc/currency/` | ⬜ planowane | get currency dictionary |
| `bedbooking_dict_countries` | odczyt | `GET /api/v2/misc/country/lang/{lang}` | ⬜ planowane | get country dictionary |
| `bedbooking_dict_object_types` | odczyt | `GET /api/v2/misc/objecttype/lang/{lang}` | ⬜ planowane | get types of object |
| `bedbooking_dict_room_types` | odczyt | `GET /api/v2/misc/roomtypes/lang/{lang}/` | ⬜ planowane | Get list of room types |
| `bedbooking_provenances_list` | odczyt | `GET /api/v2/provenances/index/modify_date/{modify_date}` | ⬜ planowane | Get the provenances list |
| `bedbooking_provenances_create` | zapis | `POST /api/v2/provenances/index` | ⬜ planowane | Add a new provenances |
| `bedbooking_provenances_update` | zapis | `POST /api/v2/provenances/update/id/{id}` | ⬜ planowane | Update a single provenances |
| `bedbooking_dict_services` | odczyt | `GET /api/v2/service/index/lang/{lang}` | ⬜ planowane | Get user additional services |
| `bedbooking_payment_types_list` | odczyt | `GET /api/v2/typeofpaymentdictionary/index/modify_date/{modify_date}` | ⬜ planowane | Get the list type of payment dictionary |
| `bedbooking_payment_types_create` | zapis | `POST /api/v2/typeofpaymentdictionary/index` | ⬜ planowane | Add a new type of payment dictionary |
| `bedbooking_payment_types_update` | zapis | `POST /api/v2/typeofpaymentdictionary/update/id/{id}` | ⬜ planowane | Update a single type of payment |

## account

| Narzedzie MCP | Dostep | Endpoint | Status | Uwagi |
|---|---|---|---|---|
| `bedbooking_account_update_preferences` | zapis | `PUT /api/v2/user/update` | ⬜ planowane | Update user data |
| `bedbooking_account_get` | odczyt | `GET /api/v2/user/index` | ⬜ planowane | Get user data |

## Wykluczone

| Endpoint | Powod |
|---|---|
| `GET /api/v2/misc/info/icalendar_notification_status/{icalendar_notification_status}/booking_notification_status/{booking_notification_status}/icalendar_notification_id_row/{icalendar_notification_id_row}/booking_notification_id_row/{booking_notification_id_row}/` | Endpoint techniczny aplikacji Android, bez wartosci dla asystenta |
| `POST /api/v2/object/logo/id_calendar/{id_calendar}` | Upload pliku (multipart) - poza zakresem v1 |
| `DELETE /api/v2/object/logo/id_calendar/{id_calendar}` | Bez uploadu logo usuwanie nie ma sensu - poza zakresem v1 |
| `POST /api/v2/reservation/update/id_reservation/{id_reservation}` | Duplikat PUT /reservation/index - do weryfikacji na zywym API, ktory wariant zostaje |
| `PUT /api/v2/user/index/` | Zmiana e-maila/hasla konta - nigdy przez MCP |
| `POST /api/v2/user/register/` | Rejestracja nowego konta - nigdy przez MCP |
| `POST /api/v2/user/reset/` | Reset hasla - nigdy przez MCP |
| `POST /api/v2/user/password/` | Zmiana hasla - nigdy przez MCP |
