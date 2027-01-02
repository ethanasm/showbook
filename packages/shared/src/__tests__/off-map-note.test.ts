import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offMapNote } from '../utils';

const at = (name: string, headlinerName: string | null = 'Perfect Daughter') => ({ headlinerName, place: { name, address: '221 4th Street' } });

test('a map says where the shows are that it has no pin for', () => {
  assert.equal(offMapNote([]), null);
  assert.equal(offMapNote([at('Creativity Theater')]), 'Perfect Daughter is at Creativity Theater, which isn’t on the map.');
  assert.equal(offMapNote([at('Creativity Theater', null)]), '1 show is at Creativity Theater, which isn’t on the map.');
  assert.equal(offMapNote([at('Creativity Theater'), at('Creativity Theater')]), '2 shows are at Creativity Theater, which isn’t on the map.');
  assert.equal(offMapNote([at('Creativity Theater'), at('Z Below')]), '2 shows are on stages that aren’t on the map.');
});
