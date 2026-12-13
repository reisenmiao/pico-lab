// Exercise the same worker driver with local assets. No board is required.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createCompiler} from './driver.js';

globalThis.fetch = async url => new Response(await readFile(url));
const compile = await createCompiler(console.log);
const build = async source => (await compile(source, () => {})).uf2;
const blink = ms => 'void setup() { pinMode(25, OUTPUT); }\n' +
  'void loop() { pulse(); }\n' +
  'void pulse() { digitalWrite(25, HIGH); delay(' + ms + '); digitalWrite(25, LOW); delay(150); }';
const first = await build(blink(75));
await assert.rejects(build('void setup() { whoops; }\nvoid loop() {}'), /sketch\.ino:1:.*whoops/);
assert.notDeepEqual(first, await build(blink(250)), 'A changed sketch must produce new firmware');

for (const wiring of ['Original', 'R2']) {
  const file = '../assets/arduino/Project_15_Timer_Phone_Lock_' + wiring + '.ino';
  const bytes = await build(await readFile(new URL(file, import.meta.url), 'utf8'));
  assert.ok(bytes.length > 512 && bytes.length % 512 === 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < bytes.length; i += 512) {
    const word = off => view.getUint32(i + off, true);
    assert.equal(word(0), 0x0a324655);
    assert.equal(word(4), 0x9e5d5157);
    assert.ok(word(12) >= 0x10000000 && word(12) + 256 <= 0x101ef000);
    assert.equal(word(16), 256);
    assert.equal(word(20), i / 512);
    assert.equal(word(24), bytes.length / 512);
    assert.equal(word(28), 0xe48bff56);
    assert.equal(word(508), 0x0ab16f30);
  }
  console.log(wiring, 'passed with', bytes.length / 512, 'UF2 blocks');
}
