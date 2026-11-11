export type Scalar = string | number | boolean;
export type PathParams = Readonly<Record<string, Scalar | null | undefined>>;
export type FormBody = Readonly<Record<string, Scalar | readonly Scalar[] | null | undefined>>;

/** A request could not be built from the given arguments. */
export class EncodingError extends Error {
  override name = 'EncodingError';
}

function encodeSegment(name: string, value: Scalar): string {
  const text = typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
  // The API routes on "/key/value" pairs, so a value that could add, remove or
  // rename a segment would turn one operation into another.
  // eslint-disable-next-line no-control-regex
  if (text === '' || text === '.' || text === '..' || /[/\\?#\u0000-\u001f\u007f]/.test(text)) {
    throw new EncodingError(`path parameter "${name}" has a value that cannot be used in a URL path`);
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new EncodingError(`path parameter "${name}" must be a finite number`);
  }
  return encodeURIComponent(text);
}

/**
 * Fills a path template such as "/room/index/id_room/{id_room}/id_calendar/{id_calendar}".
 *
 * - `required` parameters must be present.
 * - Any other placeholder without a value is removed together with the key
 *   segment in front of it ("/start/{start}" disappears as a whole).
 * - `extra` parameters are appended as "/key/value" pairs; the vendor spec
 *   documents several filters that are not part of the path template.
 */
export function buildPath(
  template: string,
  params: PathParams = {},
  options: { required?: readonly string[]; extra?: PathParams } = {},
): string {
  const required = options.required ?? [];
  const trailingSlash = template.endsWith('/');
  const output: string[] = [];
  const seen = new Set<string>();

  for (const segment of template.split('/').filter((part) => part !== '')) {
    const placeholder = /^\{(\w+)\}$/.exec(segment);
    if (!placeholder) {
      output.push(segment);
      continue;
    }
    const name = placeholder[1]!;
    seen.add(name);
    const value = params[name];
    if (value === undefined || value === null) {
      if (required.includes(name)) throw new EncodingError(`path parameter "${name}" is required`);
      output.pop(); // the key segment that introduced this placeholder
      continue;
    }
    output.push(encodeSegment(name, value));
  }

  for (const name of Object.keys(params)) {
    if (!seen.has(name)) throw new EncodingError(`path parameter "${name}" is not part of ${template}`);
  }

  for (const [name, value] of Object.entries(options.extra ?? {})) {
    if (value === undefined || value === null) continue;
    if (!/^\w+$/.test(name)) throw new EncodingError(`invalid path parameter name "${name}"`);
    output.push(name, encodeSegment(name, value));
  }

  return `/${output.join('/')}${trailingSlash ? '/' : ''}`;
}

const formValue = (value: Scalar): string =>
  typeof value === 'boolean' ? (value ? '1' : '0') : String(value);

/**
 * Encodes an application/x-www-form-urlencoded body. Arrays become repeated
 * "key[]" entries, which is what the API expects for days[], rooms[] and kidsAge[].
 */
export function encodeForm(body: FormBody): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      const name = key.endsWith('[]') ? key : `${key}[]`;
      for (const item of value as readonly Scalar[]) params.append(name, formValue(item));
    } else if (typeof value === 'object') {
      throw new EncodingError(`form field "${key}" must be a scalar or an array of scalars`);
    } else {
      params.append(key, formValue(value as Scalar));
    }
  }
  return params.toString();
}
