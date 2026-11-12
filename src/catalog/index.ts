import { calendarTools } from './calendars.js';
import { reservationTools } from './reservations.js';
import { roomTools } from './rooms.js';
import type { ToolDefinition } from './types.js';

/** Every implemented API tool. Which of them a client sees is decided by the access policy. */
export const toolDefinitions: readonly ToolDefinition[] = [
  ...calendarTools,
  ...reservationTools,
  ...roomTools,
];
