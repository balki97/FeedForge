import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stampLyric, shiftLyrics} from '../desktop/ui/src/features/songsterr/sync.mjs';
import {exportLyricEvents} from '../desktop/ui/src/features/songsterr/lyrics.mjs';

test('stamping uses audio time and applies the shared export offset exactly once', () => {
  const lines = [{t:10, text:'Hello world', originalText:'Hello world', words:[{t:10,d:1,w:'Hello'},{t:11,d:1,w:'world+'}]}];
  const changed = stampLyric(lines, 0, 4, 6);
  const exported = exportLyricEvents(changed).map(word=>({...word,t:word.t+6}));
  assert.deepEqual(exported.map(word=>word.t), [4,5]);
  assert.equal(lines[0].t, 10);
});
test('shifting all lyrics preserves spacing at the audio boundary', () => {
  const lines=[{t:1,text:'one'}, {t:3,text:'two'}];
  assert.deepEqual(shiftLyrics(lines,-10,2).map(line=>line.t+2),[0,2]);
  assert.deepEqual(shiftLyrics(lines,.05,2,1).map(line=>line.t),[1,3.05]);
  assert.deepEqual(shiftLyrics([],1),[]);
});
