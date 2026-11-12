import { asArray, asRecord, compact, defineTool } from './types.js';

/**
 * Fields of the user record that describe the account. The API also returns
 * marketing attribution (utm_*, referrer), cookie consent and UI flags; those
 * say nothing useful to the model and are left out.
 */
const ACCOUNT_FIELDS = [
  'id',
  'email',
  'active',
  'level',
  'id_owner',
  'user_group',
  'user_price_group',
  'saved_lang',
  'date_format',
  'time_format',
  'calendar_mode',
] as const;

const timestampToDateTime = (value: unknown): string | undefined => {
  const seconds = Number(value);
  if (value === null || value === '' || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  return new Date(seconds * 1000).toISOString();
};

export function presentAccount(raw: unknown): unknown {
  const user = asRecord(raw);
  const account: Record<string, unknown> = {};
  for (const field of ACCOUNT_FIELDS) account[field] = user[field];
  account.created_at = timestampToDateTime(user.create_date ?? user.create);
  account.last_login_at = timestampToDateTime(user.last_login);
  return compact(account);
}

export const accountTools = [
  defineTool({
    operation: 'GET /api/v2/user/index',
    title: 'Get account',
    description:
      'Returns the signed-in BedBooking user: ID, e-mail, whether the account is active, creation and last login time (UTC), ' +
      'app language and date/time formats. Use it to tell which account the server works on.',
    input: {},
    request: () => ({}),
    output: (result) => presentAccount(asArray(result.data)[0] ?? result.data),
  }),
];
