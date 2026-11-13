/**
 * Shape checks for live tests. A failure names the path and the types
 * involved, never a value, so test output cannot leak account data.
 *
 * An expected shape is written like the data it describes, with type names in
 * place of values: { rooms: [{ id: 'string', capacity: 'string|number' }] }.
 * Only the keys listed are checked; extra keys in the data are allowed. An
 * array shape describes every element; an empty array in the data passes.
 * A key ending in "?" is optional.
 */
export type Shape = string | Shape[] | { [key: string]: Shape };

export function typeName(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

export function shapeProblems(value: unknown, shape: Shape, path = '$'): string[] {
  if (typeof shape === 'string') {
    const allowed = shape.split('|');
    return allowed.includes(typeName(value)) ? [] : [`${path}: expected ${shape}, got ${typeName(value)}`];
  }
  if (Array.isArray(shape)) {
    if (!Array.isArray(value)) return [`${path}: expected array, got ${typeName(value)}`];
    return value.flatMap((item, index) => shapeProblems(item, shape[0]!, `${path}[${index}]`));
  }
  if (typeName(value) !== 'object') return [`${path}: expected object, got ${typeName(value)}`];
  const record = value as Record<string, unknown>;
  return Object.entries(shape).flatMap(([rawKey, inner]) => {
    const optional = rawKey.endsWith('?');
    const key = optional ? rawKey.slice(0, -1) : rawKey;
    if (!(key in record)) return optional ? [] : [`${path}.${key}: missing`];
    return shapeProblems(record[key], inner, `${path}.${key}`);
  });
}

/** Key names anywhere in the data, for checks such as "no secret-looking field". */
export function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => [key, ...allKeys(item)]);
  }
  return [];
}
