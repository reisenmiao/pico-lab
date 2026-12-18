// node --test pico-course/esp32/keyboard.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeText } from './keyboard.js';

test('all printable US ASCII characters have distinct allowed key combinations', () => {
  const printable = Array.from({ length: 95 }, (_, i) => String.fromCharCode(i + 32)).join('');
  const keys = encodeText(printable);
  assert.equal(keys.length, 95);
  assert.equal(new Set(keys.map(key => key.join(','))).size, 95);
  for (const [modifier, usage] of keys) {
    assert.ok(modifier === 0 || modifier === 2);
    assert.ok((usage >= 4 && usage <= 39) || (usage >= 44 && usage <= 56 && usage !== 50));
  }
  assert.deepEqual(encodeText('AzYyZ0!@#( )'), [
    [2, 4], [0, 29], [2, 28], [0, 28], [2, 29], [0, 39], [2, 30], [2, 31],
    [2, 32], [2, 38], [0, 44], [2, 39]
  ]);
  assert.deepEqual(encodeText("=+|\\'\"~`<>?:;", 'us'), [
    [0, 46], [2, 46], [2, 49], [0, 49], [0, 52], [2, 52], [2, 53], [0, 53],
    [2, 54], [2, 55], [2, 56], [2, 51], [0, 51]
  ]);
});

test('German QWERTZ handles swapped letters, composed and decomposed umlauts and punctuation', () => {
  assert.deepEqual(encodeText('yYzZäÄöÖüÜß', 'de'), [
    [0, 29], [2, 29], [0, 28], [2, 28], [0, 52], [2, 52],
    [0, 51], [2, 51], [0, 47], [2, 47], [0, 45]
  ]);
  assert.deepEqual(encodeText('a\u0308O\u0308u\u0308', 'de'), [[0, 52], [2, 51], [0, 47]]);
  assert.deepEqual(encodeText('!"§$%&/()=?+*,;.:-_', 'de'), [
    [2, 30], [2, 31], [2, 32], [2, 33], [2, 34], [2, 35], [2, 36], [2, 37],
    [2, 38], [2, 39], [2, 45], [0, 48], [2, 48], [0, 54], [2, 54], [0, 55],
    [2, 55], [0, 56], [2, 56]
  ]);
});

test('tabs, spaces and one Return per line break, including pasted CRLF', () => {
  for (const layout of ['us', 'de']) {
    assert.deepEqual(encodeText('', layout), []);
    assert.deepEqual(encodeText('\t \n\r\n\r', layout), [[0, 43], [0, 44], [0, 40], [0, 40], [0, 40]]);
  }
});

test('unsupported input aborts the whole sequence and stays out of errors', () => {
  const sent = [];
  for (const [layout, chars] of [['us', 'üé😀中文\0\b\x1b\x7f'], ['de', "@€^~|[]{}\\<>'#"]]) {
    for (const char of chars) {
      assert.throws(() => {
        for (const key of encodeText('private' + char, layout)) sent.push(key);
      }, { name: 'RangeError', message: 'This text contains a character unavailable on the selected keyboard layout.' });
    }
  }
  assert.deepEqual(sent, []);
  assert.throws(() => encodeText('a', 'unknown'), RangeError);
  assert.throws(() => encodeText(null), TypeError);
});

test('a caller cannot change later keys by editing the returned sequence', () => {
  const keys = encodeText('aa');
  keys[0][0] = 8;
  assert.deepEqual(keys[1], [0, 4]);
  assert.deepEqual(encodeText('a'), [[0, 4]]);
});
