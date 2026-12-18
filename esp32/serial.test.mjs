// node --test pico-course/esp32/serial.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CameraSerial } from './serial.js';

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
  const board = new CameraSerial(port);
  t.after(() => board.close());
  return { board, port, commands };
}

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
  assert.deepEqual(commands, Array(5).fill('HELLO\n'));
  await Promise.all([board.close(), board.close()]);
  assert.equal(port.readable.locked, false);
  assert.equal(port.writable.locked, false);
  assert.equal(port.closes, 1);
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
