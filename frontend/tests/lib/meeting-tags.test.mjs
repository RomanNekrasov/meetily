import assert from 'node:assert/strict';
import test from 'node:test';
import { listTags, matchesTags } from '../../src/lib/meeting-tags.ts';

test('listTags counts meetings per tag in alphabetical order', () => {
  assert.deepEqual(listTags([['werk', 'klant'], ['klant'], []]), [
    { name: 'klant', count: 2 },
    { name: 'werk', count: 1 },
  ]);
});

test('matchesTags requires every selected tag', () => {
  assert.equal(matchesTags(['klant', 'werk'], ['klant']), true);
  assert.equal(matchesTags(['klant'], ['klant', 'werk']), false);
  assert.equal(matchesTags(undefined, ['klant']), false);
  assert.equal(matchesTags(undefined, []), true);
});
