// node --test pico-course/esp32/flash.test.mjs
// Exercise the real esptool-js library with local files and a simulated
// ESP32 ROM and stub. No browser, device, network or npm install required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { flash } from './flash.js';

function localFiles(t, corrupt = false) {
  t.mock.method(globalThis, 'fetch', async url => {
    const data = await readFile(url);
    if (corrupt && url.pathname.endsWith('camera-mouse.bin')) data[0] ^= 0x80;
    return new Response(data);
  });
}

function frame(data) {
  const out = [0xc0];
  for (const byte of data) {
    if (byte === 0xc0 || byte === 0xdb) out.push(0xdb, byte === 0xc0 ? 0xdc : 0xdd);
    else out.push(byte);
  }
  return Uint8Array.from([...out, 0xc0]);
}

function unframe(data) {
  const result = [];
  assert.equal(data.at(0), 0xc0);
  assert.equal(data.at(-1), 0xc0);
  for (let i = 1; i < data.length - 1; i++) {
    if (data[i] === 0xdb) result.push(data[++i] === 0xdc ? 0xc0 : 0xdb);
    else result.push(data[i]);
  }
  return Buffer.from(result);
}

class FakePort {
  opened = [];
  closed = 0;
  calls = [];
  written = [];
  control = [];

  getInfo() { return { usbVendorId: 0x1a86, usbProductId: 0x7523 }; }

  async open({ baudRate }) {
    assert.ok(!this.readable && !this.writable, 'port was still open');
    this.opened.push(baudRate);
    this.readable = new ReadableStream({ start: controller => { this.controller = controller; } });
    this.writable = new WritableStream({ write: data => this.send(data) });
  }

  async close() {
    assert.equal(this.readable.locked, false);
    assert.equal(this.writable.locked, false);
    this.closed++;
    this.readable = this.writable = null;
  }

  async setSignals(signals) {
    if (this.manual) throw new DOMException('unsupported', 'NotSupportedError');
    this.control.push(signals);
  }

  reply(op, value = 0, extra = [], status = 0) {
    const header = Buffer.alloc(8);
    header[0] = 1;
    header[1] = op;
    header.writeUInt16LE(extra.length + 2, 2);
    header.writeUInt32LE(value, 4);
    this.controller.enqueue(frame([...header, ...extra, status > 0 ? 1 : 0, status]));
  }

  send(bytes) {
    const data = unframe(bytes);
    assert.equal(data.readUInt16LE(2), data.length - 8);
    const op = data[1];
    this.calls.push(op);
    if (op === this.fail) throw new Error('test interrupted write');
    switch (op) {
      case 0x08: // ROM sync sends eight replies.
        for (let i = 0; i < 8; i++) this.reply(op, 1);
        return;
      case 0x14: // Original ESP32 lacks GET_SECURITY_INFO.
        return this.reply(0, 0, [], 5);
      case 0x0a: {
        const registers = {
          0x40001000: this.magic ?? 0x00f01d83,
          0x3ff5a000: this.crypto,
          0x3ff5a00c: this.config,
          0x3ff5a018: this.secure,
          0x3ff42080: this.flashId ?? 0x1640ef
        };
        return this.reply(op, registers[data.readUInt32LE(8)] ?? 0);
      }
      case 0x06: // Start RAM stub.
        this.reply(op);
        this.controller.enqueue(frame(Buffer.from('OHAI')));
        return;
      case 0x05: case 0x07: case 0x09: case 0x0f:
        break; // RAM upload, SPI register configuration and baud change
      case 0x10: // Begin a compressed flash region.
        this.size = data.readUInt32LE(8);
        this.address = data.readUInt32LE(20);
        this.blocks = [];
        break;
      case 0x11: {
        const block = data.subarray(24);
        assert.equal(data.readUInt32LE(12), this.blocks.length);
        assert.equal(data.readUInt32LE(8), block.length);
        assert.equal(data.readUInt32LE(4), block.reduce((a, b) => a ^ b, 0xef));
        this.blocks.push(block);
        break;
      }
      case 0x12:
        this.data = inflateSync(Buffer.concat(this.blocks));
        assert.equal(this.size, this.data.length);
        this.written.push([this.address, this.data]);
        break;
      case 0x13: {
        assert.equal(data.readUInt32LE(8), this.address);
        assert.equal(data.readUInt32LE(12), this.size);
        const digest = createHash('md5').update(this.data).digest();
        if (this.badMD5) digest[0] ^= 1;
        return this.reply(op, 0, digest);
      }
      default:
        assert.fail('Unexpected command ' + op);
    }
    this.reply(op);
  }

  async checkReleased() {
    assert.equal(this.closed, this.opened.length);
    assert.ok(!this.calls.includes(0xd0), 'never send erase-all');
    await this.open({ baudRate: 460800 });
    await this.close();
  }
}

for (const manual of [false, true]) {
  test('write and verify all regions with ' + (manual ? 'manual' : 'automatic') + ' reset', async t => {
    localFiles(t);
    const port = new FakePort();
    port.manual = manual;
    const status = [];
    await flash(port, (pct, msg) => status.push([pct, msg]));
    assert.equal(status[0][0], 0);
    assert.equal(status.at(-1)[0], 100);
    assert.ok(status.every(([p], i) => p >= (status[i - 1]?.[0] ?? 0)));
    assert.equal(port.calls.filter(c => c === 0x13).length, 4);
    assert.deepEqual(port.written.map(([address]) => address), [0x1000, 0x8000, 0xe000, 0x10000]);
    for (const [i, file] of ['bootloader', 'partitions', 'boot_app0', 'camera-mouse'].entries()) {
      const data = await readFile(new URL('./firmware/' + file + '.bin', import.meta.url));
      assert.ok(data.equals(port.written[i][1]));
    }
    if (manual) {
      assert.ok(status.some(([, s]) => s.includes('Hold BOOT')));
    } else {
      assert.deepEqual(port.opened, [115200, 460800]);
      assert.deepEqual(port.control.slice(-5), [
        { dataTerminalReady: false }, { requestToSend: true }, { dataTerminalReady: false },
        { requestToSend: false }, { dataTerminalReady: false }
      ]);
    }
    await port.checkReleased();
  });
}

test('a corrupt final asset stops the upload before opening the port', async t => {
  localFiles(t, true);
  const port = new FakePort();
  await assert.rejects(flash(port), /integrity/);
  assert.equal(port.opened.length, 0);
});

for (const [fault, expected] of [
  [{ magic: 9 }, /ESP32-S3/],
  [{ crypto: 0x100000 }, /encryption/],
  [{ secure: 0x10 }, /secure boot/],
  [{ config: 2 }, /Bluetooth/],
  [{ config: 1 }, /dual-core/],
  [{ flashId: 0x1540ef }, /4 MB/],
  [{ badMD5: true }, /verification failed/],
  [{ fail: 0x11 }, /interrupted write/]
]) {
  test('release the port on ' + expected.source, async t => {
    localFiles(t);
    const port = Object.assign(new FakePort(), fault);
    await assert.rejects(flash(port), expected);
    assert.equal(port.written.length, fault.badMD5 ? 1 : 0);
    if (!fault.badMD5 && !fault.fail) assert.ok(!port.calls.includes(0x10));
    await port.checkReleased();
  });
}
