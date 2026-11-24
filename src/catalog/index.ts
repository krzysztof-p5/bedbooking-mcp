import { accountTools } from './account.js';
import { amenityTools } from './amenities.js';
import { calendarTools } from './calendars.js';
import { dictionaryTools } from './dictionaries.js';
import { invoiceTools } from './invoices.js';
import { notificationTools } from './notifications.js';
import { objectTools } from './objects.js';
import { priceSettingsTools } from './price-settings.js';
import { priceTools } from './prices.js';
import { reservationTools } from './reservations.js';
import { roomTools } from './rooms.js';
import { templateTools } from './templates.js';
import type { ToolDefinition } from './types.js';

/** Every implemented API tool. Which of them a client sees is decided by the access policy. */
export const toolDefinitions: readonly ToolDefinition[] = [
  ...accountTools,
  ...amenityTools,
  ...calendarTools,
  ...dictionaryTools,
  ...invoiceTools,
  ...notificationTools,
  ...objectTools,
  ...priceTools,
  ...priceSettingsTools,
  ...reservationTools,
  ...roomTools,
  ...templateTools,
];
