// Check the descriptors Windows actually receives from the bundled application.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Camera only exposes one UVC 1.1 VGA MJPEG mode over full-speed bulk', async () => {
  const image = await readFile(new URL('./firmware/s3/camera-only.bin', import.meta.url));
  // CDC uses interfaces 0/1 and leaves IN endpoint 3 for video.
  const cdc = image.indexOf(Buffer.from([8, 11, 0, 2, 2, 2, 0, 0, 9, 4, 0, 0, 1, 2, 2]));
  assert.ok(cdc >= 0, 'Missing direct camera serial interface');
  assert.deepEqual([...image.subarray(cdc + 52, cdc + 66)], [7, 5, 3, 2, 64, 0, 0, 7, 5, 0x84, 2, 64, 0, 0]);
  const iad = Buffer.from([8, 11, 2, 2, 14, 3, 0, 0]);
  let offset = image.indexOf(iad);
  assert.ok(offset >= 0, 'Missing video interface association');
  const next = (type, length) => {
    const bytes = image.subarray(offset, offset + length);
    assert.equal(bytes[0], length);
    assert.equal(bytes[1], type);
    offset += length;
    return bytes;
  };
  next(11, 8);
  assert.deepEqual([...next(4, 9)], [9, 4, 2, 0, 0, 14, 1, 0, 0]);
  const control = next(36, 13);
  assert.equal(control.readUInt16LE(3), 0x0110);
  assert.equal(control[12], 3);
  const input = next(36, 18);
  const output = next(36, 9);
  assert.equal(control.readUInt16LE(5), control.length + input.length + output.length);
  assert.equal(output[7], input[3]);
  assert.deepEqual([...next(4, 9)], [9, 4, 3, 0, 1, 14, 2, 0, 0]);
  const stream = next(36, 14);
  const format = next(36, 11);
  const frame = next(36, 30);
  const color = next(36, 6);
  assert.equal(stream.readUInt16LE(4), stream.length + format.length + frame.length + color.length);
  assert.equal(stream[8], output[3]);
  assert.deepEqual([...format.subarray(2, 7)], [6, 1, 1, 0, 1]);
  assert.deepEqual([...frame.subarray(2, 4)], [7, 1]);
  assert.equal(frame.readUInt16LE(5), 640);
  assert.equal(frame.readUInt16LE(7), 480);
  assert.equal(frame.readUInt32LE(17), 640 * 480 * 2);
  assert.equal(frame[25], 1);
  assert.equal(frame.readUInt32LE(21), Math.floor(10000000 / 15));
  assert.equal(frame.readUInt32LE(26), frame.readUInt32LE(21));
  assert.equal(stream[6], 0x83);
  assert.deepEqual([...next(5, 7)], [7, 5, 0x83, 2, 64, 0, 0]);
});
