import { describe, expect, test } from 'vitest';
import { allKeys, shapeProblems } from './live/shape.js';

describe('shapeProblems', () => {
  const shape = { id: 'string', price: 'string|number', 'note?': 'string', rooms: [{ id: 'string' }] };

  test('accepts matching data, extra keys, missing optional keys and empty arrays', () => {
    expect(shapeProblems({ id: '1', price: 10, rooms: [{ id: '7', extra: true }], more: 1 }, shape)).toEqual(
      [],
    );
    expect(shapeProblems({ id: '1', price: '10.00', rooms: [] }, shape)).toEqual([]);
  });

  test('reports paths and types of every mismatch, never the values', () => {
    const problems = shapeProblems(
      { id: 12345, note: null, rooms: [{ id: '7' }, { id: 'SECRET-VALUE' }, {}] },
      shape,
    );
    expect(problems).toEqual([
      '$.id: expected string, got number',
      '$.price: missing',
      '$.note: expected string, got null',
      '$.rooms[2].id: missing',
    ]);
    expect(problems.join()).not.toContain('12345');
  });

  test('reports a wrong container type', () => {
    expect(shapeProblems([], { a: 'string' })).toEqual(['$: expected object, got array']);
    expect(shapeProblems({ rooms: {} }, { rooms: [{}] })).toEqual(['$.rooms: expected array, got object']);
  });
});

test('allKeys lists keys at every depth', () => {
  expect(allKeys({ a: 1, b: [{ c: { d: 2 } }] })).toEqual(['a', 'b', 'c', 'd']);
});
