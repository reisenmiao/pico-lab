// node --test pico-course/esp32/webcam.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CAMERA_FPS, frameRateMeter, nextCameraRequest, playWebcam} from './webcam.js';

const camera = {kind:'videoinput', label:'Pico Lab OV5640', deviceId:'s3'};
const laptop = {kind:'videoinput', label:'Integrated Camera', deviceId:'built-in'};

test('direct USB targets 24 fps without accumulating timer rounding or replaying missed requests', () => {
  assert.equal(CAMERA_FPS, 24);
  let due = 0, started = 100;
  for (let i = 0; i < 240; i++) {
    due = nextCameraRequest(due, started);
    started = Math.ceil(due);
  }
  assert.ok(Math.abs(due - 10100) < 0.001);
  const delayed = due + 300;
  assert.equal(nextCameraRequest(due, delayed), delayed + 1000 / CAMERA_FPS);
});

test('the preview badge measures displayed frames over a second and resets per session', () => {
  const rate = frameRateMeter();
  for (let i = 0; i < 24; i++) assert.equal(rate(Math.round(i * 1000 / 24)), '');
  assert.equal(rate(1000), '24.0 fps');
  assert.equal(rate(1040), '24.0 fps');
  assert.equal(rate(1700), '24.0 fps');
  assert.equal(rate(2000), '3.0 fps');
  assert.equal(frameRateMeter()(5000), '');
  const legacy = frameRateMeter('1 fps max');
  assert.equal(legacy(0), '1 fps max');
  assert.equal(legacy(1100), '0.9 fps');
});

function fixture(t) {
  const session = new AbortController();
  const frames = [], errors = [], stopped = [], requests = [];
  let next, light = 140;
  const video = {
    muted:false, playsInline:false, srcObject:null,
    play() {}, pause() {},
    requestVideoFrameCallback(cb) { next = cb; return 1; },
    cancelVideoFrameCallback() { next = null; }
  };
  const canvas = {
    getContext: () => ({
      drawImage() {},
      getImageData: () => ({data:Uint8Array.of(light, light, light, 255)})
    })
  };
  const stream = device => {
    const track = Object.assign(new EventTarget(), device, {stop:() => stopped.push(device.deviceId)});
    return Object.assign(new EventTarget(), {getTracks:() => [track], getVideoTracks:() => [track]});
  };
  const media = {
    enumerateDevices:async () => [laptop, camera],
    getUserMedia:async ({audio, video}) => {
      assert.equal(audio, false);
      assert.deepEqual(video.frameRate, {ideal:CAMERA_FPS});
      requests.push(video.deviceId?.exact);
      return stream(video.deviceId?.exact === camera.deviceId ? camera : laptop);
    }
  };
  function install(object, key, value) {
    const original = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, {value, configurable:true});
    t.after(() => original ? Object.defineProperty(object, key, original) : delete object[key]);
  }
  install(globalThis, 'navigator', {mediaDevices:media});
  install(globalThis, 'document', {createElement:tag => tag === 'video' ? video : canvas});
  install(globalThis, 'createImageBitmap', async () => ({value:light, close() {}}));
  t.after(() => session.abort());
  return {
    media, video, requests, errors, frames, stopped, session, stream,
    start: () => playWebcam(session.signal, bitmap => frames.push(bitmap.value),
      error => { errors.push(error); session.abort(); }),
    frame: value => { light = value; return next(); }
  };
}

test('one good frame survives blank frames, then live images resume without reopening USB', async t => {
  const f = fixture(t);
  await f.start();
  for (const value of [135, 0, 0, 225]) await f.frame(value);
  assert.deepEqual(f.frames, [135, 225]);
  assert.deepEqual(f.requests, ['s3']);
  f.session.abort();
  assert.deepEqual(f.stopped, ['s3']);
  assert.equal(f.video.srcObject, null);
});

test('persistent black video releases the track and reports a useful error', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const f = fixture(t);
  await f.start();
  await f.frame(0);
  t.mock.timers.tick(1500);
  await f.frame(0);
  t.mock.timers.tick(1500);
  assert.match(f.errors[0], /black/);
  assert.deepEqual(f.frames, []);
  assert.deepEqual(f.stopped, ['s3']);
});

test('permission may reveal the device list only after opening the browser default', async t => {
  const f = fixture(t);
  f.media.enumerateDevices = async () => f.requests.length ? [laptop, camera] : [{kind:'videoinput', label:''}];
  await f.start();
  assert.deepEqual(f.requests, [undefined, 's3']);
  assert.deepEqual(f.stopped, ['built-in']);
  assert.equal(f.video.srcObject.getVideoTracks()[0].label, camera.label);
});

test('a late permission grant after Pause releases the stream without displaying it', async t => {
  const f = fixture(t);
  f.media.getUserMedia = async () => { f.session.abort(); return f.stream(camera); };
  await f.start();
  assert.deepEqual(f.stopped, ['s3']);
  assert.equal(f.video.srcObject, null);
  assert.deepEqual(f.errors, []);
});

test('a webcam startup failure offers manual USB serial video without opening a chooser', async t => {
  const f = fixture(t);
  let chooser = 0;
  navigator.serial = {requestPort: () => { chooser++; }};
  f.media.getUserMedia = async () => { throw new DOMException('Start failed', 'NotReadableError'); };
  await f.start();
  assert.match(f.errors[0], /could not start.*Camera only firmware.*Connect ESP32.*USB Serial Device.*Live video/);
  assert.equal(chooser, 0);
  assert.equal(f.video.srcObject, null);
  assert.deepEqual(f.frames, []);
});
