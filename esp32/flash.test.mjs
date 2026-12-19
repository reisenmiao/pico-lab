// node --test pico-course/esp32/flash.test.mjs
// Exercise the real esptool-js library with local files and a simulated
// ESP32-S3 ROM and stub. No browser, device, network or npm install required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { flash, verifyFirmware } from './flash.js';

const files = ['bootloader.bin', 'partitions.bin', 'boot_app0.bin', 'camera-mouse.bin'];
const asset = file => new URL('./firmware/s3/' + file, import.meta.url);

function localFiles(t, corrupt) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url.pathname);
    const data = await readFile(url);
    if (corrupt && url.pathname === asset(corrupt).pathname) data[0] ^= 0x80;
    return new Response(data);
  });
  return requests;
}

test('Camera only verifies its own image with the same three startup regions', async t => {
  const requests = localFiles(t);
  const status = [];
  await verifyFirmware((pct, msg) => status.push(msg), undefined, 'camera');
  assert.match(status[0], /Chapter 18 .*N16R8 .*OV5640/);
  const expected = [...files.slice(0, 3), 'camera-only.bin'].map(f => asset(f).pathname);
  assert.deepEqual(requests.sort(), expected.sort());
});

test('a corrupt Camera only image cannot be uploaded or replaced by the phone program', async t => {
  localFiles(t, 'camera-only.bin');
  const port = new FakePort(true);
  await assert.rejects(flash(port, undefined, 's3', undefined, 'camera'), /integrity check failed for s3\/camera-only.bin/);
  assert.equal(port.opened.length, 0);
});

function localBuild(data) {
  return {
    app: data.toString('base64'),
    md5: createHash('md5').update(data).digest('hex'),
    sha256: createHash('sha256').update(data).digest('hex')
  };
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
  stubRegions = [];
  rtcWrites = [];

  constructor(native = false) { this.native = native; }

  getInfo() {
    return this.native ? { usbVendorId: 0x303a, usbProductId: 0x1001 }
      : { usbVendorId: 0x1a86, usbProductId: 0x7523 };
  }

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
      case 0x14: { // The original ESP32 lacks GET_SECURITY_INFO.
        if (this.classic) return this.reply(0, 0, [], 5);
        const info = Buffer.alloc(this.shortInfo ? 12 : 20);
        info.writeUInt32LE(this.flags ?? 0);
        info[4] = this.flashCryptCnt ?? 0;
        if (!this.shortInfo) {
          info.writeUInt32LE(this.chipId ?? 9, 12);
          info.writeUInt32LE(2, 16);
        }
        return this.reply(op, 0, info);
      }
      case 0x0a: {
        const address = data.readUInt32LE(8);
        const registers = {
          0x40001000: this.classic ? 0x00f01d83 : 9,
          0x600080b4: 0x1234,
          0x60007054: ((this.psram ?? 1) & 3) << 3 | (1 << 7),
          0x60007058: (this.psram & 4) << 17,
          0x60002058: this.flashId ?? 0x1840ef
        };
        assert.ok(address >= 0x40000000, 'S3 must not use original ESP32 eFuse registers');
        return this.reply(op, registers[address] ?? 0);
      }
      case 0x05: // RAM stub text and data
        assert.equal(data.readUInt32LE(16), 0x1800);
        this.stubRegions.push(data.readUInt32LE(20));
        break;
      case 0x06: // Start RAM stub.
        assert.deepEqual(this.stubRegions, [0x40378000, 0x3fcb2dc0]);
        assert.equal(data.readUInt32LE(12), 0x40379524);
        this.reply(op);
        this.controller.enqueue(frame(Buffer.from('OHAI')));
        return;
      case 0x09: {
        const address = data.readUInt32LE(8);
        if (address >= 0x60008000) {
          this.rtcWrites.push([address, data.readUInt32LE(12), data.readUInt32LE(16)]);
        }
        break;
      }
      case 0x07: case 0x0f:
        break; // RAM upload and UART baud change
      case 0x10: // Begin a compressed flash region.
        assert.equal(data.readUInt32LE(16), 0x4000);
        this.size = data.readUInt32LE(8);
        this.address = data.readUInt32LE(20);
        this.blocks = [];
        break;
      case 0x11: {
        const block = data.subarray(24);
        assert.ok(block.length <= 0x4000);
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
    await this.open({ baudRate: this.native ? 115200 : 460800 });
    await this.close();
  }
}

test('Check verifies all four S3 assets with no serial device', async t => {
  const requests = localFiles(t);
  const status = [];
  assert.equal(await verifyFirmware((pct, msg) => status.push([pct, msg])), undefined);
  assert.deepEqual(requests, files.map(file => asset(file).pathname));
  assert.equal(status[0][0], 0);
  assert.match(status[0][1], /Chapter 19 .*N16R8 .*OV5640/);
  assert.equal(status.at(-1)[0], 100);
  assert.match(status.at(-1)[1], /SHA-256/);
});

for (const [native, manual] of [[false, false], [false, true], [true, false], [true, true]]) {
  test(`S3 ${native ? 'USB Serial/JTAG' : 'TTL'} writes and verifies all regions with ${manual ? 'manual' : 'automatic'} reset`, async t => {
    localFiles(t);
    const port = new FakePort(native);
    port.manual = manual;
    const status = [];
    await flash(port, (pct, msg) => status.push([pct, msg]));
    assert.equal(status[0][0], 0);
    assert.equal(status.at(-1)[0], 100);
    assert.ok(status.every(([p], i) => p >= (status[i - 1]?.[0] ?? 0)));
    assert.equal(port.calls.filter(c => c === 0x13).length, 4);
    assert.deepEqual(port.written.map(([address]) => address), [0, 0x8000, 0xe000, 0x10000]);
    for (const [i, file] of files.entries()) {
      const data = await readFile(asset(file));
      assert.ok(data.equals(port.written[i][1]));
      if (i === 0 || i === 3) assert.equal(data.readUInt16LE(12), 9, 'correct image chip ID');
    }
    assert.equal(port.calls.includes(0x0f), !native, 'change baud only on UART');
    if (native) {
      assert.deepEqual(port.rtcWrites, [
        [0x600080b0, 0x50d83aa1, 0xffffffff], [0x60008098, 0, 0xffffffff], [0x600080b0, 0, 0xffffffff],
        [0x600080b8, 0x8f1d312a, 0xffffffff], [0x600080b4, 0x80001234, 0xffffffff], [0x600080b8, 0, 0xffffffff],
        [0x6000812c, 0, 1]
      ]);
    } else assert.deepEqual(port.rtcWrites, []);
    if (manual) {
      assert.ok(status.some(([, s]) => s.includes('Hold BOOT')));
    } else {
      assert.deepEqual(port.opened, native ? [115200] : [115200, 460800]);
      if (native) {
        // Verify the USB Serial/JTAG reset sequence including usbser.sys DTR repeats.
        const signals = port.control.slice(0, -5).map(s =>
          'requestToSend' in s ? 'R' + Number(s.requestToSend) : 'D' + Number(s.dataTerminalReady));
        assert.equal(signals.join(' '), 'R0 D0 D0 D1 R0 D1 R1 D1 D0 R1 D0 R0 D0 D0');
      }
      assert.deepEqual(port.control.slice(-5), [
        { dataTerminalReady: false }, { requestToSend: true }, { dataTerminalReady: false },
        { requestToSend: false }, { dataTerminalReady: false }
      ]);
    }
    await port.checkReleased();
  });
}

test('native USB reset can reopen the same selected port only after it returns', async t => {
  localFiles(t);
  const port = new FakePort(true);
  port.setSignals = async () => {
    delete port.setSignals;
    port.connected = false;
    setTimeout(() => { port.connected = true; }, 25);
    throw new DOMException('USB reset', 'NetworkError');
  };
  const status = [];
  await flash(port, (_, message) => status.push(message));
  assert.ok(status.some(message => message.includes('port to return')));
  assert.deepEqual(port.opened, [115200, 115200]);
  assert.ok(port.calls.indexOf(0x14) >= 0 && port.calls.indexOf(0x14) < port.calls.indexOf(0x05));
  assert.equal(port.calls.filter(op => op === 0x13).length, 4);
  await port.checkReleased();
});

for (const swapped of [false, true]) {
  test(`native USB stops when reset reveals ${swapped ? 'different USB IDs' : 'an unexpected chip'}`, async t => {
    localFiles(t);
    const port = new FakePort(true);
    port.setSignals = async () => {
      if (swapped) port.native = false;
      else port.chipId = 5;
      throw new DOMException('USB reset', 'NetworkError');
    };
    await assert.rejects(flash(port), swapped ? /disconnected/ : /ESP32-C3/);
    assert.deepEqual(port.opened, swapped ? [115200] : [115200, 115200]);
    assert.ok(port.calls.every(op => op === 0x08 || op === 0x14));
    await port.checkReleased();
  });
}

test('native USB loss during the transfer stops without reopening or retrying flash writes', async t => {
  localFiles(t);
  const port = new FakePort(true);
  port.send = function(bytes) {
    if (bytes[2] === 0x11) {
      this.connected = false;
      this.fail = 0x11;
    }
    return FakePort.prototype.send.call(this, bytes);
  };
  const status = [];
  await assert.rejects(flash(port, pct => status.push(pct)), /disconnected/);
  assert.deepEqual(port.opened, [115200]);
  assert.equal(port.calls.filter(op => op === 0x11).length, 1);
  assert.equal(port.written.length, 0);
  assert.ok(!status.includes(100));
  await port.checkReleased();
});

test('USB re-enumeration after all four MD5 checks preserves verified upload status', async t => {
  localFiles(t);
  const port = new FakePort(true);
  port.setSignals = async function(signals) {
    if (this.written.length === 4) {
      this.connected = false;
      throw new DOMException('USB reset', 'NetworkError');
    }
    await FakePort.prototype.setSignals.call(this, signals);
  };
  port.close = async function() {
    await FakePort.prototype.close.call(this);
    throw new DOMException('USB detached', 'InvalidStateError');
  };
  const status = [];
  await flash(port, pct => status.push(pct));
  assert.equal(port.calls.filter(op => op === 0x13).length, 4);
  assert.deepEqual(port.opened, [115200]);
  assert.equal(port.closed, 1);
  assert.equal(status.at(-1), 100);
});

for (const file of files) {
  test(`Check and Upload both reject corrupt ${file} before opening the port`, async t => {
    localFiles(t, file);
    const port = new FakePort();
    const expected = new RegExp('integrity check failed for s3/' + file);
    await assert.rejects(verifyFirmware(), expected);
    await assert.rejects(flash(port), expected);
    assert.equal(port.opened.length, 0);
  });
}

test('Check reports a missing firmware file', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await assert.rejects(verifyFirmware(), /HTTP 404/);
});

test('a local build replaces only the app and verifies all four flash regions', async t => {
  const requests = localFiles(t);
  const data = await readFile(asset('camera-mouse.bin'));
  data[256] ^= 1; // Distinguish the simulated local build from the bundled bytes.
  const app = { ...localBuild(data), address: 0, log: 'Compiled' };
  const startup = files.slice(0, 3).map(file => asset(file).pathname);
  await verifyFirmware(undefined, app);
  assert.deepEqual(requests, startup);
  const port = new FakePort();
  await flash(port, undefined, 's3', app);
  assert.deepEqual(requests, startup.concat(startup));
  assert.deepEqual(port.written.map(([address]) => address), [0, 0x8000, 0xe000, 0x10000]);
  assert.equal(port.calls.filter(c => c === 0x13).length, 4);
  for (const [i, file] of files.slice(0, 3).entries()) {
    assert.ok((await readFile(asset(file))).equals(port.written[i][1]));
  }
  assert.ok(data.equals(port.written[3][1]));
  await port.checkReleased();
});

test('Check and Upload reject invalid local builds without opening the port', async t => {
  localFiles(t);
  const port = new FakePort();
  const data = (await readFile(asset('camera-mouse.bin'))).subarray(0, 64);
  const valid = localBuild(data);
  for (const [app, expected] of [
    [null, /Invalid local build/],
    [{}, /Invalid local build/],
    [{ ...valid, md5: 'abc' }, /Invalid local build/],
    [{ ...valid, sha256: 'z'.repeat(64) }, /Invalid local build/],
    [{ ...valid, app: '!!!!' }, /base64/],
    [{ ...valid, app: valid.app + '\n' }, /base64/],
    [{ ...valid, app: 'A'.repeat(4 * 1024 * 1024 + 4) }, /3 MiB/],
    [localBuild(data.subarray(0, 16)), /ESP32-S3 application/],
    [localBuild(await readFile(asset('bootloader.bin'))), /ESP32-S3 application/],
    [localBuild(Buffer.from(data.with(0, 0))), /ESP32-S3 application/],
    [localBuild(Buffer.from(data.with(12, 0))), /ESP32-S3 application/],
    [localBuild(Buffer.from(data.with(13, 1))), /ESP32-S3 application/],
    [{ ...valid, sha256: '0'.repeat(64) }, /integrity check failed for compiled sketch/]
  ]) {
    await assert.rejects(verifyFirmware(undefined, app), expected);
    await assert.rejects(flash(port, undefined, 's3', app), expected);
  }
  assert.equal(port.opened.length, 0);
});

test('a local build with a mismatched readback MD5 stops after writing the app', async t => {
  localFiles(t);
  const port = new FakePort();
  const app = localBuild(await readFile(asset('camera-mouse.bin')));
  app.md5 = '0'.repeat(32);
  await assert.rejects(flash(port, undefined, 's3', app), /verification failed for compiled sketch/);
  assert.equal(port.written.length, 4);
  await port.checkReleased();
});

test('reject stale board choices, Pico and other Espressif USB interfaces before opening the port', async () => {
  const port = new FakePort();
  await assert.rejects(flash(port, undefined, 'ai-thinker'), /only the ESP32-S3/);
  await assert.rejects(flash(port, undefined, 'unknown'), /only the ESP32-S3/);
  port.getInfo = () => ({ usbVendorId: 0x2e8a });
  await assert.rejects(flash(port), /Pico/);
  for (const usbProductId of [undefined, 9, 0x1002]) {
    port.getInfo = () => ({ usbVendorId: 0x303a, usbProductId });
    await assert.rejects(flash(port), /Serial\/JTAG/);
  }
  assert.equal(port.opened.length, 0);
});

for (const [fault, expected] of [
  [{ classic: true }, /Detected ESP32\./],
  [{ chipId: 5 }, /Detected ESP32-C3/],
  [{ native: true, chipId: 5 }, /Detected ESP32-C3/],
  [{ native: true, flags: 4 }, /secure download/],
  [{ native: true, psram: 0 }, /8 MB/],
  [{ shortInfo: true }, /chip ID/],
  [{ flashCryptCnt: 1 }, /encryption/],
  [{ flags: 1 }, /secure boot/],
  [{ flags: 4 }, /secure download/],
  [{ psram: 0 }, /8 MB/],
  [{ psram: 2 }, /8 MB/],
  [{ psram: 5 }, /8 MB/]
]) {
  test(`S3 stops before loading any RAM stub on ${expected.source} ${JSON.stringify(fault)}`, async t => {
    localFiles(t);
    const port = Object.assign(new FakePort(), fault);
    await assert.rejects(flash(port), expected);
    assert.ok(!port.calls.includes(0x05) && !port.calls.includes(0x09) && !port.calls.includes(0x10));
    await port.checkReleased();
  });
}

for (const [fault, expected] of [
  [{ flashId: 0x1740ef }, /16 MB/],
  [{ flashId: 0x1940ef }, /16 MB/],
  [{ flashId: 0xffffff }, /16 MB/],
  [{ native: true, flashId: 0x1740ef }, /16 MB/],
  [{ badMD5: true }, /verification failed/],
  [{ fail: 0x11 }, /interrupted write/]
]) {
  test(`S3 releases the port on ${expected.source} ${JSON.stringify(fault)}`, async t => {
    localFiles(t);
    const port = Object.assign(new FakePort(), fault);
    await assert.rejects(flash(port), expected);
    assert.equal(port.written.length, fault.badMD5 ? 1 : 0);
    if (!fault.badMD5 && !fault.fail) assert.ok(!port.calls.includes(0x10));
    await port.checkReleased();
  });
}
