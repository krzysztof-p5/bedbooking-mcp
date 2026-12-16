import type { AccessLevel } from '../../operation-policy.js';

/** HTML of the sign-in page. Every value from the request is escaped; the page has no scripts. */

const escape = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string,
  );

const LEVEL_LABELS: Record<AccessLevel, string> = {
  read: 'Tylko odczyt',
  write: 'Odczyt i zmiany (rezerwacje, ceny, pokoje…)',
  destructive: 'Odczyt, zmiany i usuwanie',
};

const STYLE = `
body{font-family:system-ui,-apple-system,sans-serif;background:#f4f5f7;color:#1d2433;margin:0;padding:24px}
main{max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:24px 28px;box-shadow:0 1px 4px #0002}
h1{font-size:1.3rem;margin:0 0 4px}
p{line-height:1.45}
.client{background:#f0f4ff;border-radius:8px;padding:10px 12px}
.error{background:#fdecec;color:#8a1c1c;border-radius:8px;padding:10px 12px}
label{display:block;margin:14px 0 4px;font-weight:600}
input[type=text],input[type=password]{width:100%;box-sizing:border-box;padding:10px;font-size:1rem;border:1px solid #c5cad3;border-radius:6px}
fieldset{border:1px solid #c5cad3;border-radius:6px;margin:14px 0 0;padding:6px 12px 10px}
fieldset label{font-weight:400;margin:6px 0}
.buttons{display:flex;flex-direction:row-reverse;gap:12px;margin-top:20px}
button{flex:1;padding:11px;font-size:1rem;border-radius:6px;border:0;cursor:pointer}
button[value=allow]{background:#2456d3;color:#fff}
button[value=deny]{background:#e4e7ec;color:#1d2433}
small{color:#5b6475}
`;

export interface SignInPage {
  /** Validated authorization request parameters, sent back unchanged with the form. */
  params: Record<string, string>;
  clientName: string;
  redirectHost: string;
  levels: readonly AccessLevel[];
  selectedLevel: AccessLevel;
  totp: boolean;
  login?: string;
  error?: string;
}

export function signInPage(page: SignInPage): string {
  const hidden = Object.entries(page.params)
    .map(([name, value]) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`)
    .join('\n');
  const levels = page.levels
    .map(
      (level) =>
        `<label><input type="radio" name="level" value="${level}"${level === page.selectedLevel ? ' checked' : ''}> ${escape(LEVEL_LABELS[level])}</label>`,
    )
    .join('\n');
  const client =
    page.clientName === '' ? 'Aplikacja' : `Aplikacja <strong>${escape(page.clientName)}</strong>`;
  return `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Logowanie — BedBooking MCP</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>BedBooking MCP</h1>
<p class="client">${client} prosi o dostęp do Twojego konta BedBooking. Po zalogowaniu wrócisz do:
<strong>${escape(page.redirectHost)}</strong>.</p>
<p><small>Jeśli nie łączysz właśnie aplikacji z tym serwerem albo nie znasz tego adresu, kliknij „Odmów”.</small></p>
${page.error ? `<p class="error" role="alert">${escape(page.error)}</p>` : ''}
<form method="post" autocomplete="on">
${hidden}
<label for="login">Login BedBooking</label>
<input type="text" id="login" name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${escape(page.login ?? '')}">
<label for="password">Hasło BedBooking</label>
<input type="password" id="password" name="password" autocomplete="current-password" required>
${
  page.totp
    ? `<label for="totp">Kod z aplikacji uwierzytelniającej</label>
<input type="text" id="totp" name="totp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" required>`
    : ''
}
<fieldset><legend>Uprawnienia tej aplikacji</legend>
${levels}
</fieldset>
<div class="buttons">
<!-- First in the form, so Enter signs in; shown on the right. -->
<button type="submit" name="action" value="allow">Zaloguj i zezwól</button>
<button type="submit" name="action" value="deny" formnovalidate>Odmów</button>
</div>
</form>
</main>
</body>
</html>
`;
}

export function errorPage(message: string): string {
  return `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Błąd logowania — BedBooking MCP</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>BedBooking MCP</h1>
<p class="error" role="alert">${escape(message)}</p>
<p><small>Wróć do aplikacji i spróbuj połączyć się ponownie.</small></p>
</main>
</body>
</html>
`;
}
