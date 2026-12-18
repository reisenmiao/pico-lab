// node --test pico-course/esp32/serial.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CameraSerial, isCameraPort, isNativePort } from './serial.js';

const ready = 'CAM18 1 READY\n';
const wait = 'CAM18 1 WAIT\n';
const encode = text => new TextEncoder().encode(text);

function setup(t, respond) {
  let input;
  const send = (...chunks) => {
    for (const chunk of chunks) input.enqueue(typeof chunk === 'string' ? encode(chunk) : chunk);
  };
  const commands = [];
  const port = {
    readable: new ReadableStream({ start(controller) { input = controller; } }),
    writable: new WritableStream({
      write(bytes) {
        const command = new TextDecoder().decode(bytes);
        commands.push(command);
        return respond(command, send, input);
      }
    }),
    async open(options) { this.options = options; },
    closes: 0,
    async close() { this.closes++; }
  };
  const log = [];
  const board = new CameraSerial(port, line => log.push(line));
  t.after(() => board.close());
  return { board, port, commands, log };
}

test('Camera only reports OV5640 after capture and blocks mouse dispatch', async t => {
  const {board, commands} = setup(t, (command, send) => {
    if (command === 'HELLO\n') return send('CAM18 1 CAMERA\n');
    assert.ok(command === 'FRAME\n' || command === 'SHOT\n');
    send('JPEG 100 OV5640\n', new Uint8Array([255,216]), new Uint8Array(96), new Uint8Array([255,217]));
  });
  assert.equal(await board.open(), 'CAMERA');
  assert.equal(board.sensorModel, '');
  assert.equal((await board.preview()).size, 100);
  assert.equal(board.sensorModel, 'OV5640');
  assert.equal(await board.pollStatus(), 'CAMERA');
  assert.equal((await board.snapshot()).size, 100);
  await assert.rejects(board.click(), /Pair/);
  assert.deepEqual(commands.map(s => s.trim()), ['HELLO','FRAME','HELLO','SHOT','HELLO']);
});

test('webcam CDC opens as video only, asserts DTR and handles two full VGA replies', async t => {
  const image = new Uint8Array(60 * 1024);
  image.set([255, 216]);
  image.set([255, 217], image.length - 2);
  const {board, port, commands} = setup(t, (command, send) => {
    if (command === 'HELLO\n') return send('CAM18 1 CAMERA\n');
    send('JPEG 61440 OV', '5640\n', image.subarray(0, 512), image.subarray(512));
  });
  port.getInfo = () => ({usbVendorId:0x303a, usbProductId:0x0002});
  let signals;
  port.setSignals = value => { signals = value; };
  assert.equal(isCameraPort(port.getInfo()), true);
  assert.equal(isCameraPort({usbVendorId:0x303a, usbProductId:0x1001}), false);
  assert.equal(isCameraPort({usbVendorId:0x2e8a, usbProductId:0x0002}), false);
  assert.equal(isNativePort(port.getInfo()), false);
  assert.equal(await board.open(), 'CAMERA');
  assert.equal(port.options.baudRate, 115200);
  assert.deepEqual(signals, {dataTerminalReady:true, requestToSend:false});
  assert.equal((await board.preview()).size, image.length);
  assert.equal((await board.snapshot()).size, image.length);
  assert.equal(board.sensorModel, 'OV5640');
  assert.deepEqual(commands, ['HELLO\n', 'FRAME\n', 'SHOT\n']);
});

test('webcam CDC rejects oversized JPEGs and invalid sensor headers', async t => {
  for (const header of ['JPEG 61441 OV5640\n', 'JPEG 100\n']) {
    const {board, port} = setup(t, (command, send) =>
      send(command === 'HELLO\n' ? 'CAM18 1 CAMERA\n' : header));
    port.getInfo = () => ({usbVendorId:0x303a, usbProductId:0x0002});
    port.setSignals = () => {};
    await board.open();
    await assert.rejects(board.preview(), /Invalid image header/);
  }
});

test('native S3 OTG carries preview, mouse and keyboard on the same connection', async t => {
  const {board, port, commands} = setup(t, (command, send) => {
    if (command === 'HELLO\n') return send(ready);
    if (command === 'KBD\n') return send('KBD READY\n');
    if (command === 'FRAME\n') return send('JPEG 100\n', new Uint8Array([255,216]), new Uint8Array(96), new Uint8Array([255,217]));
    send('OK\n');
  });
  port.getInfo = () => ({usbVendorId: 0x303a, usbProductId: 0x1001});
  assert.equal(isNativePort(port.getInfo()), true);
  assert.equal(isNativePort({usbVendorId: 0x303a, usbProductId: 0x0002}), false);
  let toggled = false;
  port.setSignals = () => { toggled = true; };
  assert.equal(await board.open(), 'READY');
  assert.equal(port.options.baudRate, 115200);
  assert.equal(toggled, false);
  assert.equal((await board.preview()).size, 100);
  await board.move(2, 1);
  assert.equal(await board.keyboardStatus(), 'READY');
  await board.key(0, 4);
  await board.click();
  assert.equal((await board.preview()).size, 100);
  assert.deepEqual(commands.map(s => s.trim()), ['HELLO','FRAME','HELLO','MOVE 2 1','KBD','KEY 0 4','HELLO','CLICK','FRAME']);
});

function quickTimeouts(t) {
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', fn => schedule(fn, 10));
}

for (const legacy of [false, true]) {
  test('live preview, full-size capture and resume ' + (legacy ? 'with earlier firmware' : 'with FRAME'), async t => {
    const bytes = new Uint8Array(120);
    bytes.set([255, 216]);
    bytes.set([255, 217], 118);
    const {board, commands} = setup(t, (command, send) => {
      if (command === 'HELLO\n') return send(wait);
      if (command === 'FRAME\n' && legacy) return send('ERR Bad command\n');
      send('JPEG 120\n', bytes);
    });
    await board.open();
    assert.equal((await board.preview()).size, 120);
    assert.equal((await board.snapshot()).size, 120);
    assert.equal((await board.preview()).size, 120);
    assert.deepEqual(commands, legacy
      ? ['HELLO\n', 'FRAME\n', 'SHOT\n', 'SHOT\n', 'SHOT\n']
      : ['HELLO\n', 'FRAME\n', 'SHOT\n', 'FRAME\n']);
  });
}

test('a camera error does not retry as a still photo', async t => {
  const {board, commands} = setup(t, (command, send) => {
    send(command === 'HELLO\n' ? ready : 'ERR Capture failed\n');
  });
  await board.open();
  await assert.rejects(board.preview(), /Capture failed/);
  assert.deepEqual(commands, ['HELLO\n', 'FRAME\n']);
});

test('a complete bad preview or capture error leaves the command stream aligned', async t => {
  const {board, commands} = setup(t, (command, send) => {
    if (command === 'HELLO\n') return send(ready);
    if (command === 'FRAME\n') {
      if (commands.length === 2) return send('JPEG 100\n', new Uint8Array(100));
      return send('ERR Capture failed\n');
    }
    if (command === 'KBD\n') return send('KBD READY\n');
    send('OK\n');
  });
  await board.open();
  await assert.rejects(board.preview(), {frameError:true});
  assert.equal(await board.keyboardStatus(), 'READY');
  await assert.rejects(board.preview(), {frameError:true});
  await board.key(0, 4);
  assert.deepEqual(commands.map(s => s.trim()), ['HELLO','FRAME','KBD','FRAME','KEY 0 4']);
});

test('a truncated OTG frame requires a new session and cannot confirm an action', async t => {
  quickTimeouts(t);
  const {board, port, commands} = setup(t, (cmd, send) =>
    send(cmd === 'HELLO\n' ? ready : 'JPEG 1024\nshort\nOK\n'));
  port.getInfo = () => ({usbVendorId:0x303a, usbProductId:0x1001});
  await board.open();
  await assert.rejects(board.preview(), {reconnect:true});
  await assert.rejects(board.click(), {reconnect:true});
  assert.deepEqual(commands, ['HELLO\n','FRAME\n']);
  await board.close();
  assert.equal(port.readable.locked || port.writable.locked, false);
});

test('boot chatter and fragmented lines, then binary photos while waiting for pairing', async t => {
  let frame;
  const { port, board, commands } = setup(t, (command, send) => {
    if (command === 'HELLO\n') {
      if (!frame) send('x'.repeat(500), '\nCAM18 1 W', 'AIT\r', '\n');
      else send(ready);
    } else {
      send('JP', 'EG ', encode(String(frame.length)), Uint8Array.of(10, ...frame.subarray(0, 27)));
      for (let i = 27; i < frame.length; i += 512) send(frame.subarray(i, i + 512));
    }
  });
  assert.equal(await board.open(), 'WAIT');
  assert.equal(port.options.baudRate, 460800);
  for (const size of [100, 600000]) {
    frame = new Uint8Array(size);
    frame.set([0xff, 0xd8, 0xff, 0, ...encode('\nOK\nERR Bad command\n')]);
    frame.set([0xff, 0xd9], size - 2);
    const blob = await board.snapshot();
    assert.equal(blob.type, 'image/jpeg');
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), frame);
  }
  assert.equal(await board.status(), 'READY');
  assert.deepEqual(commands, ['HELLO\n', 'SHOT\n', 'SHOT\n', 'HELLO\n']);
});

test('unprogrammed board remains open for release and gets only HELLO', async t => {
  quickTimeouts(t);
  const { board, port, commands } = setup(t, (_, send) => send('CAM18 2 READY\n'));
  assert.equal(await board.open(), null);
  assert.equal(port.closes, 0);
  await assert.rejects(board.snapshot(), /upload/);
  await assert.rejects(board.keyboardStatus(), /upload/);
  await assert.rejects(board.key(0, 4), /upload/);
  assert.deepEqual(commands, Array(5).fill('HELLO\n'));
  await Promise.all([board.close(), board.close()]);
  assert.equal(port.readable.locked, false);
  assert.equal(port.writable.locked, false);
  assert.equal(port.closes, 1);
});

test('keyboard readiness is independent of the mouse and queried only on demand', async t => {
  let state = 'WAIT';
  const { board, commands, log } = setup(t, (command, send) => {
    if (command === 'HELLO\n') return send(wait);
    if (command === 'KBD\n') return send('KB', 'D ', state, '\r', '\n');
    send('OK\n');
  });
  assert.equal(await board.open(), 'WAIT');
  assert.deepEqual(commands, ['HELLO\n']);
  assert.equal(await board.keyboardStatus(), 'WAIT');
  state = 'READY';
  assert.equal(await board.keyboardStatus(), 'READY');
  const keys = [[0, 4], [2, 49], [8, 51], [10, 56], [0, 79], [0, 80], [0, 81], [0, 82]];
  for (const [modifier, usage] of keys) await board.key(modifier, usage);
  assert.deepEqual(commands, ['HELLO\n', 'KBD\n', 'KBD\n',
    'KEY 0 4\n', 'KEY 2 49\n', 'KEY 8 51\n', 'KEY 10 56\n',
    'KEY 0 79\n', 'KEY 0 80\n', 'KEY 0 81\n', 'KEY 0 82\n']);
  assert.deepEqual(log, ['> HELLO', '< CAM18 1 WAIT']);
});

test('mouse-only firmware can still click after rejecting KBD', async t => {
  const { board, commands } = setup(t, (command, send) => {
    if (command === 'KBD\n') return send('ERR Bad command\n');
    send(command === 'HELLO\n' ? ready : 'OK\n');
  });
  await board.open();
  assert.equal(await board.keyboardStatus(), 'UNSUPPORTED');
  await board.click();
  assert.deepEqual(commands, ['HELLO\n', 'KBD\n', 'HELLO\n', 'CLICK\n']);
});

test('key validation rejects modifiers, unsupported usages and malformed values before writing', async t => {
  const { board, commands } = setup(t, (_, send) => send(ready));
  await board.open();
  const invalid = [undefined, null, NaN, 4.5, '8', '4\nCLICK', {}, Infinity, -1];
  for (const modifier of [...invalid, 1, 3, 4, 9, 11, 64]) {
    await assert.rejects(board.key(modifier, 4), RangeError);
  }
  for (const usage of [...invalid, 0, 3, 50, 57, 78, 83, 255]) {
    await assert.rejects(board.key(0, usage), RangeError);
  }
  assert.deepEqual(commands, ['HELLO\n']);
});

test('keyboard errors stay private, do not retry and do not break later mouse probes', async t => {
  const { board, commands, log } = setup(t, (cmd, send) => {
    send(cmd === 'HELLO\n' ? ready : 'ERR private KEY 10 56\n');
  });
  await board.open();
  for (const request of [() => board.keyboardStatus(), () => board.key(10, 56)]) {
    await assert.rejects(request(), error => {
      assert.match(error.message, /keyboard/i);
      assert.doesNotMatch(error.message, /private|10|56/);
      return true;
    });
  }
  assert.equal(await board.status(), 'READY');
  assert.deepEqual(commands, ['HELLO\n', 'KBD\n', 'KEY 10 56\n', 'HELLO\n']);
  assert.deepEqual(log, ['> HELLO', '< CAM18 1 READY', '> HELLO', '< CAM18 1 READY']);
});

test('unexpected keyboard replies cannot pass as readiness or acknowledgement', async t => {
  for (const [status, reply] of [[true, 'OK\n'], [true, ready], [true, 'KBD READY?\n'],
    [false, 'KBD READY\n'], [false, 'KEY 10 56\n']]) {
    const { board, commands, log } = setup(t, (cmd, send) => send(cmd === 'HELLO\n' ? ready : reply));
    await board.open();
    await assert.rejects(status ? board.keyboardStatus() : board.key(10, 56), { reconnect: true });
    await assert.rejects(board.key(0, 4), { reconnect: true });
    assert.deepEqual(commands, ['HELLO\n', status ? 'KBD\n' : 'KEY 10 56\n']);
    assert.deepEqual(log, ['> HELLO', '< CAM18 1 READY']);
  }
});

test('a failed USB write cannot echo key data into the log or the error message', async t => {
  const { board, commands, log } = setup(t, (cmd, send) => {
    if (cmd === 'HELLO\n') return send(ready);
    throw Object.assign(new Error('private ' + cmd), { reconnect: true });
  });
  await board.open();
  await assert.rejects(board.key(10, 56), error => {
    assert.equal(error.reconnect, true);
    assert.doesNotMatch(error.message, /private|KEY|10|56/);
    return true;
  });
  assert.deepEqual(commands, ['HELLO\n', 'KEY 10 56\n']);
  assert.deepEqual(log, ['> HELLO', '< CAM18 1 READY']);
});

test('a late acknowledgment cannot cause another key to be sent', async t => {
  quickTimeouts(t);
  let acknowledge;
  const { board, commands, log } = setup(t, (cmd, send) => {
    if (cmd === 'HELLO\n') return send(ready);
    acknowledge = () => send('OK\n');
  });
  await board.open();
  await assert.rejects(board.key(0, 4), /timeout/);
  acknowledge();
  await assert.rejects(board.key(0, 5), { reconnect: true });
  assert.deepEqual(commands, ['HELLO\n', 'KEY 0 4\n']);
  assert.deepEqual(log, ['> HELLO', '< CAM18 1 READY']);
});

test('a late boot reply survives a timed-out read and duplicate replies are drained', async t => {
  quickTimeouts(t);
  let count = 0;
  const { board } = setup(t, (_, send) => {
    if (++count === 2) send(ready, wait);
    if (count === 3) send(ready);
  });
  assert.equal(await board.open(), 'WAIT');
  assert.equal(await board.status(), 'READY');
});

test('validate axes locally, recheck pairing before each action, never retry a mouse command', async t => {
  let status = ready, ack = 'OK\n';
  const { board, commands } = setup(t, (cmd, send) => send(cmd === 'HELLO\n' ? status : ack));
  assert.equal(await board.open(), 'READY');
  for (const invalid of ['1\nCLICK', 1.5, 1201, -1201, NaN, undefined]) {
    await assert.rejects(board.move(0, invalid), RangeError);
  }
  status = wait;
  await assert.rejects(board.move(2, 4), /Pair/);
  await assert.rejects(board.click(), /Pair/);
  status = ready;
  await board.move(-1200, 1200);
  await board.click();
  ack = 'ERR Check mouse pairing and pointer\n';
  await assert.rejects(board.click(), /Check mouse pairing/);
  ack = 'OK?\n';
  await assert.rejects(board.move(4, 0), { reconnect: true });
  await assert.rejects(board.click(), { reconnect: true });
  assert.deepEqual(commands, ['HELLO\n', 'HELLO\n', 'HELLO\n', 'HELLO\n', 'MOVE -1200 1200\n',
    'HELLO\n', 'CLICK\n', 'HELLO\n', 'CLICK\n', 'HELLO\n', 'MOVE 4 0\n']);
});

test('malformed readiness cannot trigger a click', async t => {
  let reply = ready;
  const { board, commands } = setup(t, (_, send) => send(reply));
  await board.open();
  reply = 'CAM18 1 READY?\n';
  await assert.rejects(board.click(), { reconnect: true });
  assert.deepEqual(commands, ['HELLO\n', 'HELLO\n']);
});

test('swipe checks mouse readiness, sends one gesture and never captures or types', async t => {
  let state = wait;
  const {board, commands} = setup(t, (cmd, send) => send(cmd === 'HELLO\n' ? state : 'OK\n'));
  await board.open();
  await assert.rejects(board.swipeUp(), /Pair/);
  state = ready;
  await board.swipeUp();
  assert.deepEqual(commands, ['HELLO\n', 'HELLO\n', 'HELLO\n', 'SWIPE_UP\n']);
});

test('old firmware gets an upload hint and no workaround clicks', async t => {
  const {board, commands} = setup(t, (cmd, send) =>
    send(cmd === 'HELLO\n' ? ready : 'ERR Bad command\n'));
  await board.open();
  await assert.rejects(board.swipeUp(), /Upload/);
  assert.equal(await board.status(), 'READY');
  assert.deepEqual(commands, ['HELLO\n','HELLO\n','SWIPE_UP\n','HELLO\n']);
});

test('swipe is never replayed after a lost acknowledgement', async t => {
  quickTimeouts(t);
  const {board, commands} = setup(t, (cmd, send) => {
    if (cmd === 'HELLO\n') send(ready);
  });
  await board.open();
  await assert.rejects(board.swipeUp(), {reconnect:true});
  assert.deepEqual(commands, ['HELLO\n','HELLO\n','SWIPE_UP\n']);
});

test('one missed background HELLO can recover in place, an action never retries', async t => {
  quickTimeouts(t);
  const {board, commands, port} = setup(t, (_, send) => {
    if (commands.length === 1) send(ready);
    if (commands.length === 3) send(ready, wait);
  });
  assert.equal(await board.open(), 'READY');
  assert.equal(await board.pollStatus(), 'WAIT');
  assert.equal(port.closes, 0);
  await assert.rejects(board.click(), {reconnect:true});
  assert.deepEqual(commands, Array(4).fill('HELLO\n'));
});

test('a late acknowledgment cannot confirm a second click', async t => {
  quickTimeouts(t);
  let acknowledge;
  const { board, commands } = setup(t, (command, send) => {
    if (command === 'HELLO\n') send(ready);
    if (command === 'CLICK\n') acknowledge = () => send('OK\n');
  });
  await board.open();
  await assert.rejects(board.click(), /timeout/);
  acknowledge();
  await assert.rejects(board.click(), { reconnect: true });
  assert.deepEqual(commands, ['HELLO\n', 'HELLO\n', 'CLICK\n']);
});

test('reject invalid lengths and damaged or incomplete JPEGs, then release both locks', async t => {
  quickTimeouts(t);
  for (const payload of ['JPEG 99\n', 'JPEG 600001\n', 'JPEG -1\n', 'JPEG 100\nshort', 'JPEG 100\n' + 'x'.repeat(100)]) {
    const { board, port } = setup(t, (cmd, send) => send(cmd === 'SHOT\n' ? payload : wait));
    await board.open();
    await assert.rejects(board.snapshot(), { reconnect: true });
    await board.close();
    assert.equal(port.readable.locked || port.writable.locked, false);
  }
});

test('closing mid-photo cancels the read and rejects overlapping commands', async t => {
  let started;
  const shot = new Promise(resolve => { started = resolve; });
  const { board, commands, port } = setup(t, (command, send) => {
    if (command === 'HELLO\n') return send(ready);
    send('JPEG 100\n');
    started();
  });
  await board.open();
  const capture = assert.rejects(board.snapshot(), { reconnect: true });
  await shot;
  await assert.rejects(board.click(), /Wait/);
  await Promise.all([board.close(), capture]);
  assert.deepEqual(commands, ['HELLO\n', 'SHOT\n']);
  assert.equal(port.readable.locked || port.writable.locked, false);
});

test('stream failure during startup releases locks, an open failure leaves a busy port alone', async t => {
  for (const fail of [() => { throw new Error('Write failed'); }, (_, send, input) => input.error(new Error('Unplugged'))]) {
    const { board, port } = setup(t, fail);
    await assert.rejects(board.open(), { reconnect: true });
    assert.equal(port.readable.locked || port.writable.locked, false);
    assert.equal(port.closes, 1);
  }
  const { board, port } = setup(t);
  port.open = async () => { throw new Error('Busy'); };
  await assert.rejects(board.open(), /Busy/);
  await board.close();
  assert.equal(port.closes, 0);
});

test('disconnect while port.open is pending closes it as soon as it opens', async t => {
  const { board, port, commands } = setup(t);
  let finish;
  port.open = () => new Promise(resolve => { finish = resolve; });
  const opening = assert.rejects(board.open(), { reconnect: true });
  const closing = board.close();
  finish();
  await Promise.all([opening, closing]);
  assert.equal(port.closes, 1);
  assert.deepEqual(commands, []);
});
