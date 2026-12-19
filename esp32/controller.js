import { BAUD_RATE, CameraSerial, isCameraPort, isNativePort } from './serial.js?v=s3-screen-1';
import { saveForReload, takeReloadSession, previouslySelectedPort } from './reconnect.js?v=s3-reload-1';
import { Aim } from './aim.js?v=s3-screen-1';
import { ScreenView } from './screen-view.js?v=screen-1';
import { CAMERA_FPS, frameRateMeter, nextCameraRequest, playWebcam } from './webcam.js?v=s3-screen-1';
import { cameraCode } from './code-sheet.js?v=s3-screen-1';
import { keyboardPanel } from './keyboard-panel.js?v=s3-otg-1';
import { focusAid } from './focus.js?v=s3-otg-1';

const el = id => document.getElementById('esp-' + id);
const connect = el('connect'), upload = el('upload'), dialog = el('dialog');
const arrows = Array.from(el('pad').querySelectorAll('button'));
const aim = new Aim(el('image'), update);
const supported = Boolean(window.isSecureContext && navigator.serial?.requestPort);
const webcamHint = supported
  ? 'For direct video, choose Connect ESP32 → USB Serial Device, then Live video. For the webcam, choose Live video now.'
  : 'Choose Live video or Capture for the webcam.';
const cameraUploadHint = 'To upload, disconnect, hold BOOT, tap RST and release BOOT. Choose Connect ESP32 → Espressif USB JTAG/serial.';
const offline = () => cameraOnly() ? webcamHint : !supported ? 'Open this chapter in desktop Chrome or Edge over HTTPS or localhost for USB access.'
  : 'Connect one USB-C data cable to the left OTG port below RST. Leave the right TTL port empty.';
const reconnectOTG = 'Upload verified. Keep the cable in OTG. Release BOOT, press RST and choose Connect ESP32 again.';
const pair = 'Pair Pico Lab Mouse in iPhone AssistiveTouch. Keep Dwell Control off.';
const ready = 'Choose Mouse or Keyboard below the preview.';
const heatAdvice = 'If the camera or board is unusually hot, unplug it safely and stop using it.';
let port, board, state, task, generation = 0, flashing = false, recovering = false;
let lastRecovery = -Infinity;
let live = false, freshFrame = false, frameRequest, frameTimer, statusPoll, typingFrame, streamId = 0;
// Share the cooldown across pause/resume, retries and previews during typing.
const previewRestMs = 1000;
let nextPreviewAt = 0;
const cameraOnly = () => el('program').dataset.program === 'camera';
const screenView = aim.screen = new ScreenView(document);
screenView.enabled = cameraOnly();
// UVC is the default. Only Connect ESP32 opts in to serial video.
const webcamMode = () => cameraOnly() && !port;
const serialCamera = () => isCameraPort(port?.getInfo());
let webcam;
const matchesProgram = () => !!state && (state === 'CAMERA') === cameraOnly();
const keyboard = keyboardPanel(el, run, () => !cameraOnly() && matchesProgram() && board, () => typingFrame?.());
const focus = focusAid(aim, el('focus'), el('sharpness'), update);
const codeSheet = cameraCode({
  supported,
  stop: () => disconnect('Controller stopped. USB released.'),
  async run(app) {
    const chapter = el('program').dataset.chapter;
    if (!port) {
      codeSheet.uploadResult('warning', 'Select your ESP32-S3 USB port to continue.');
      await choosePort(true);
      if (!port && !el('control').hidden) codeSheet.uploadResult('warning', el('status').textContent);
    }
    if (port && !task && el('program').dataset.chapter === chapter) await uploadProgram(app);
  }
});

function message(text, error = false) {
  el('status').textContent = text;
  el('status').classList.toggle('esp-warning', error);
}

function connectedHint() {
  if (serialCamera()) return cameraOnly()
    ? 'Direct USB video ready. Choose Live video or Capture. Disconnect to return to the webcam.'
    : 'Open Chapter 18 for USB camera video. ' + cameraUploadHint;
  if (!matchesProgram()) return cameraOnly()
    ? 'The board is running Chapter 19. Open that chapter for iPhone controls, or upload Chapter 18 for the webcam.'
    : 'Open Chapter 18 to use the webcam, or upload Chapter 19 for iPhone controls.';
  return cameraOnly() ? 'Older serial camera detected. Choose Upload for the latest USB webcam firmware.' : state === 'READY' ? ready : pair;
}

function update() {
  const busy = !!task || flashing;
  const only = cameraOnly();
  const mouse = !only && state === 'READY';
  const photo = Boolean(aim.full);
  const info = port?.getInfo();
  const native = isNativePort(info), camera = isCameraPort(info);
  el('auto').disabled = busy;
  el('auto').setAttribute('aria-pressed',String(screenView.enabled));
  el('unmirror').disabled = busy || !screenView.enabled;
  el('unmirror').setAttribute('aria-pressed',String(screenView.enabled && screenView.unmirror));
  el('screen-state').textContent = !screenView.enabled ? (aim.box ? 'Manual crop' : 'Full frame')
    : screenView.projected ? 'Screen found' : !photo ? 'Auto detect' : live ? 'Searching…' : 'No screen';
  el('image').classList.toggle('screen-fitted', !!screenView.projected);
  el('ble').hidden = el('phone-options').hidden = el('reset').hidden = only;
  el('camera-footer').hidden = !only;
  el('panel').classList.toggle('camera-only', only);
  const uvc = webcamMode();
  el('heading').textContent = only ? (state === 'CAMERA' ? 'USB camera' : 'USB webcam') : 'ESP32-S3 Controller';
  el('camera-format').textContent = camera
    ? `USB serial · 640 × 480 · target ${CAMERA_FPS} fps. Capture pauses video and takes a 640 × 480 photo.`
    : state === 'CAMERA'
    ? 'Serial preview · 320 × 240 at up to 1 fps. Capture takes a 1024 × 768 photo.'
    : `UVC · 640 × 480 · target ${CAMERA_FPS} fps. Capture freezes one frame and stops video.`;
  el('check').title = only ? 'Check camera connection' : 'Check USB and iPhone pairing';
  upload.title = camera ? cameraUploadHint
    : 'Replace the board program with the bundled ' + (only ? 'Camera only' : 'iPhone controls') + ' firmware';
  el('save').disabled = !only || !photo || busy;
  if (only) {
    const dimensions = [aim.photo.width, aim.photo.height];
    const model = uvc ? 'OV5640' : board?.sensorModel;
    el('size').textContent = photo ? dimensions.join(' × ') + (model ? ' · ' + model : '') : 'No image yet';
  }
  codeSheet.update(!!port || !!webcam, busy, native || camera, !!webcam);
  keyboard.update(busy);
  focus.update(busy);
  el('usb').textContent = uvc ? (webcam && freshFrame ? 'UVC live' : 'UVC idle')
    : camera ? (state ? 'Serial ready' : 'Serial selected')
    : state ? (native ? 'OTG ready' : 'USB ready') : port ? (native ? 'OTG selected' : 'USB selected') : 'USB offline';
  el('ble').textContent = mouse ? 'iPhone paired' : keyboard.ready ? 'Keyboard paired' : state ? 'Pair iPhone' : 'iPhone offline';
  el('usb').classList.toggle('online', !!state || (!!webcam && freshFrame));
  el('ble').classList.toggle('online', mouse || keyboard.ready);
  connect.textContent = port ? 'Disconnect' : 'Connect ESP32';
  connect.disabled = (busy && !recovering) || !supported;
  connect.title = !supported ? offline() : port ? 'Release the USB port'
    : only ? 'Choose USB Serial Device for video or Espressif USB JTAG/serial to upload'
    : 'Select Espressif USB JTAG/serial on the left OTG port below RST';
  upload.disabled = busy || !port || camera;
  el('check').hidden = uvc;
  el('check').disabled = busy || !board;
  el('capture').disabled = busy || (!uvc && !matchesProgram()) || (webcam && !freshFrame);
  el('rotate').disabled = busy || !photo;
  el('reset').disabled = busy || !photo;
  const showGuide = !photo && !state && !webcam;
  el('photo').hidden = !showGuide;
  el('empty').hidden = photo || showGuide;
  el('hint').textContent = live ? 'Waiting for the first frame…' : state && !matchesProgram() ? 'Open the matching chapter or upload.'
    : state ? 'Choose Live video or Capture.'
    : 'Waiting for ESP32-S3 firmware';
  el('live').disabled = (!uvc && !matchesProgram()) || (!live && busy);
  el('live').textContent = live ? 'Pause' : 'Live video';
  el('live').setAttribute('aria-pressed', String(live));
  aim.liveClick = live && mouse && freshFrame && aim.pointer && aim.scale && !aim.measuring && !aim.inspecting ? clickLive : null;
  aim.busy = only || busy || aim.inspecting || (screenView.enabled && !aim.cropped) ||
    (live && (!freshFrame || (aim.cropped && !mouse)));
  if (aim.busy) aim.start = null;
  el('image').classList.toggle('direct', !!aim.liveClick);
  el('image').setAttribute('aria-label', aim.inspecting ? 'Magnified centre. Click Focus again to exit.'
    : only ? 'USB camera image'
    : aim.liveClick ? 'Click the live video to tap the iPhone.'
    : 'Camera view. Drag to crop the screen or mark the pointer.');
  el('instruction').textContent = aim.inspecting ? 'Aim at small text. Adjust the camera distance for a higher score. Tap Focus again to exit.'
    : live && !freshFrame ? 'Waiting for the camera…'
    : live && aim.cropped && !mouse ? 'Pair the iPhone to measure the pointer and click in the video.' : !photo && aim.box
    ? 'Capture again to use the same crop. Keep the camera and phone still.' : aim.instruction;
  el('scale').textContent = aim.scale ? aim.scale.toFixed(2) + ' px / count' : '';
  for (const button of [...arrows, el('click'), el('swipe'), el('step')]) button.disabled = busy || !mouse;
  el('measure').disabled = aim.busy || !mouse || !aim.pointer || !!aim.measuring;
  el('move').hidden = live;
  el('move').disabled = aim.busy || !mouse || !aim.pointer || !aim.scale || !aim.target;
  el('mark').hidden = !aim.pointer && !aim.measuring;
  el('mark').disabled = busy;
  el('find').disabled = busy || live || !aim.cropped || !el('label').value.trim() || !el('pair').value;
  el('pair').disabled = el('label').disabled = busy;
}

function ask(title, details, action, image = '') {
  el('question').textContent = title;
  el('detail').textContent = details;
  el('accept').textContent = action;
  el('review').hidden = !image;
  if (image) el('review').src = image;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => {
    dialog.onclose = () => {
      el('review').removeAttribute('src');
      resolve(dialog.returnValue === 'accept');
    };
  });
}

// Invalidate callbacks before releasing the port. An unplug or chapter switch
// can occur while a chooser, photo or vision request is still in flight.
async function disconnect(text = offline()) {
  generation++;
  stopLive();
  const previous = board;
  task?.abort();
  task = board = port = state = null;
  frameRequest = statusPoll = undefined;
  recovering = false;
  if (dialog.open) dialog.close('cancel');
  aim.reset();
  el('pair').value = el('label').value = '';
  message(text);
  update();
  await previous?.close();
}

async function run(work, quiet = false) {
  if (task || flashing || el('control').hidden) return;
  const mine = generation;
  const controller = new AbortController();
  const check = () => {
    controller.signal.throwIfAborted();
    if (mine !== generation) throw new DOMException('Session ended.', 'AbortError');
  };
  if (!quiet) {
    task = controller;
    update();
  }
  try {
    // Queue a user action behind a background poll or frame on the same port.
    if (!quiet && statusPoll) await statusPoll;
    else if (frameRequest) await frameRequest;
    if (mine !== generation) return;
    check();
    await work(check, controller.signal);
  } catch (error) {
    if (mine !== generation) return;
    if (error.reconnect || !board) return linkFailure(error.message);
    aim.measuring = null;
    if (/pair|mouse/i.test(error.message) && state) state = 'WAIT';
    message(error.message || 'Check the USB cable.', true);
  } finally {
    if (task === controller) task = null;
    if (mine === generation) update();
  }
}

async function handshake(check, mode = 'manual') {
  const current = board = new CameraSerial(port, codeSheet.logLine);
  let result;
  try {
    result = await current.open();
    if (serialCamera() && result !== 'CAMERA') throw new Error('Unexpected camera reply.');
  } catch (error) {
    await current.close();
    check();
    board = null;
    if (serialCamera()) throw new Error('Cannot open the serial camera. Close other camera and serial apps, then choose Connect ESP32 → USB Serial Device.');
    // A bootloader or a different sketch can send bytes at the wrong baud
    // and break the camera probe. Keep that closed port available to flash.
    if (mode !== 'manual') throw error;
    if (error.reconnect && port.connected !== false) {
      message('No camera response. Check the selected board and choose Upload to install this chapter.');
      return;
    }
    throw new Error('Cannot open the programmer. Close other serial apps and reconnect the ESP32.');
  }
  check();
  state = result;
  if (!state) {
    if (mode !== 'manual') {
      await current.close();
      check();
      board = null;
      throw new Error('No ESP32-S3 reply. Choose Connect ESP32 to check your board.');
    }
    message('USB selected. Choose Upload to install this chapter’s firmware, or press RST and check with ↻.');
  } else {
    const tip = isNativePort(port.getInfo()) || serialCamera() ? '' : 'TTL preview. Upload the update and move this cable to OTG for faster video. ';
    await keyboard.poll(check);
    message(tip + connectedHint());
  }
}

function openSheet() {
  window.dispatchEvent(new Event('esp-open'));
}

// Reuse only this exact native handle. Opening a TTL bridge can reset a
// board. Never replay a failed command or start a camera after recovery.
async function reopen(check, delays) {
  for (const delay of delays) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    check();
    if (port.connected === false) continue;
    try {
      await handshake(check, 'reopen');
      return;
    } catch (error) {
      check();
      // Only a busy or temporarily absent port merits another open.
      // Once open, CameraSerial already probes the firmware five times.
      if (board || (error.name !== 'NetworkError' && port.connected !== false)) throw error;
    }
  }
  throw new Error('Could not reconnect. Close other serial apps and choose Connect ESP32.');
}

function linkFailure(reason) {
  const selected = port;
  const retry = state && isNativePort(selected?.getInfo()) && !recovering &&
    !flashing && performance.now() - lastRecovery > 15000;
  const released = disconnect(reason);
  if (!retry) {
    message(reason + (selected ? ' ' + heatAdvice : ''), true);
    return released;
  }
  lastRecovery = performance.now();
  port = selected;
  recovering = true;
  return run(async check => {
    message('USB interrupted. Checking the same OTG port…');
    await released;
    check();
    try {
      await reopen(check, [250, 500, 1000, 1500]);
      check();
      recovering = false;
      message('USB restored. Video is paused. ' + connectedHint());
    } catch (error) {
      check();
      await disconnect(reason + ' ' + heatAdvice);
    }
  });
}

// Wait for the course to restore the chapter and sheet layout. Never open
// a chooser, start video or upload firmware during a reload.
window.addEventListener('DOMContentLoaded', () => {
  if (webcamMode()) message(webcamHint);
  update();
  const session = takeReloadSession();
  if (!session || !supported || !navigator.serial.getPorts || el('control').hidden || port || task) return;
  if (session.showController && el('pane').hidden) openSheet();
  run(async check => {
    message('Reconnecting to ESP32…');
    const selected = await previouslySelectedPort(navigator.serial, session.model);
    check();
    if (isCameraPort(selected.getInfo())) { message(offline()); return; }
    port = selected;
    update();
    // The previous document may still be releasing the USB handle.
    await reopen(check, [0, 250, 750]);
  });
}, {once:true});

connect.onclick = () => {
  if (port) { disconnect('Disconnected. The USB port is released.'); return; }
  choosePort();
};
function choosePort(forUpload = false) {
  if (webcam) stopLive();
  if (!forUpload) openSheet();
  lastRecovery = -Infinity;
  return run(async check => {
    message(cameraOnly() && !forUpload ? 'Choose USB Serial Device for video or Espressif USB JTAG/serial to upload.'
      : 'Select Espressif USB JTAG/serial for the left OTG port.');
    let selected;
    try {
      selected = await navigator.serial.requestPort();
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
      message(cameraOnly() && !forUpload ? webcamHint : 'No OTG port? Hold BOOT, tap RST, release BOOT and choose Connect ESP32 again.');
      return;
    }
    check();
    const info = selected.getInfo();
    const id = info.usbVendorId;
    if (id === 0x2e8a) throw new Error('You chose a Pico. Select the ESP32 USB programmer instead.');
    if (isCameraPort(info)) {
      if (forUpload) throw new Error(cameraUploadHint);
      if (!cameraOnly()) throw new Error('Open Chapter 18 for USB camera video. ' + cameraUploadHint);
    } else if (id === 0x303a && !isNativePort(info)) {
      throw new Error('Select Espressif USB JTAG/serial. Hold BOOT, tap RST and release BOOT to enter download mode.');
    }
    port = selected;
    if (cameraOnly()) aim.reset();
    update();
    message('Checking the camera firmware…');
    await handshake(check);
  });
}

function refresh(quiet = false) {
  return run(async check => {
    const next = await (quiet ? board.pollStatus() : board.status());
    check();
    if (next !== state) {
      aim.scale = null;
      clearPoints();
    }
    const changed = next !== state;
    state = next;
    if (!matchesProgram()) stopLive();
    if (changed || !quiet) message(connectedHint());
    await keyboard.poll(check);
  }, quiet);
}
el('check').onclick = () => refresh();
// Poll only a known board. Never send data to a newly attached port.
setInterval(() => {
  if (state && !task && !statusPoll && !el('pane').hidden && !document.hidden && !aim.start) {
    const poll = statusPoll = refresh(true);
    poll.finally(() => { if (statusPoll === poll) statusPoll = undefined; });
  }
}, 3000);

function preventLeave(event) { event.preventDefault(); event.returnValue = true; }
upload.onclick = () => uploadProgram();
function uploadProgram(app) {
  if (!port || task || flashing) return;
  if (serialCamera()) {
    codeSheet.uploadResult('warning', cameraUploadHint);
    message(cameraUploadHint, true);
    return;
  }
  const program = el('program').dataset.program;
  const name = program === 'camera' ? 'Camera only' : 'iPhone controls';
  stopLive();
  window.dispatchEvent(new Event('esp-show-code'));
  return run(async (check, signal) => {
    const info = port.getInfo();
    const native = isNativePort(info);
    check();
    const source = app ? 'compiled sketch' : 'bundled firmware';
    if (!codeSheet.beginUpload(name + ' · ' + source + ' · ' + (native ? 'OTG' : 'TTL'))) return;
    flashing = true;
    window.addEventListener('beforeunload', preventLeave);
    state = null;
    aim.reset();
    update();
    let verified = false;
    try {
      const {flash} = await import('./flash.js?v=s3-screen-1');
      check();
      await board?.close();
      check();
      board = null;
      await flash(port, (percent, detail) => {
        // Let the flasher finish safely even if the course changes lessons.
        if (!signal.aborted) codeSheet.uploadProgress(percent, detail);
      }, 's3', app, program);
      check();
      verified = true;
      if (program === 'camera') {
        // After reboot the webcam replaces the OTG programmer.
        const result = native ? 'Upload verified. Choose Live video to open the OV5640 webcam.'
          : 'Upload verified. Move the cable to OTG to use the OV5640 webcam.';
        codeSheet.uploadResult('success', result);
        await disconnect(result);
        return;
      }
      if (!native) {
        codeSheet.uploadResult('warning', 'Upload verified. Move this same cable to the left OTG port below RST and choose Connect ESP32 again.');
        await disconnect();
        return;
      }
      codeSheet.uploadProgress(100, 'Checking the firmware after reset…');
      await reopen(check, [600, 500, 1000, 1500]);
      check();
      lastRecovery = -Infinity;
      if (matchesProgram()) codeSheet.uploadResult('success', 'Upload verified. ESP32-S3 ready on OTG.');
      else codeSheet.uploadResult('warning', 'Upload verified. ' + connectedHint());
    } catch (error) {
      if (signal.aborted) return;
      codeSheet.uploadResult(verified ? 'warning' : 'error', verified ? reconnectOTG : error.message);
      await disconnect();
    } finally {
      flashing = false;
      window.removeEventListener('beforeunload', preventLeave);
      update();
    }
  });
}

function clearPoints() {
  aim.pointer = aim.target = aim.measuring = aim.start = null;
  aim.note = '';
  aim.draw();
  update();
}

// Request one frame at a time. Mouse actions and full-size captures have priority.
function stopLive() {
  if (webcam) {
    webcam.abort();
    webcam = undefined;
    message('Webcam paused. Choose Live video to resume.');
  }
  if (!live) return;
  live = false;
  typingFrame = undefined;
  aim.start = null;
  streamId++;
  clearTimeout(frameTimer);
  el('live-status').hidden = true;
  el('stream-info').hidden = true;
  update();
}

window.addEventListener('esp-program-change', () => {
  pauseController();
  if (task && !flashing) disconnect();
  aim.reset();
  screenView.enabled = cameraOnly();
  screenView.unmirror = true;
  el('pair').value = el('label').value = '';
  message(state ? connectedHint() : port ? 'USB selected. Choose Upload or check the connection.' : offline());
  update();
});

function startLive() {
  if (webcamMode()) return startWebcam(false);
  if (!matchesProgram() || task || live) return;
  const session = ++streamId;
  const vga = serialCamera();
  const native = isNativePort(port.getInfo()) || vga;
  live = true;
  freshFrame = false;
  aim.note = '';
  aim.target = aim.start = null;
  update();
  const badge = el('live-status');
  badge.hidden = false;
  badge.textContent = 'Starting…';
  const rate = frameRateMeter(vga ? '' : '1 fps max');
  let dropped = 0;
  function schedule(delay) {
    if (session === streamId) frameTimer = setTimeout(next, delay);
  }
  // A text transfer owns the port. It can request a frame between keystrokes
  // without starting another timer or allowing overlapping serial readers.
  typingFrame = () => next(true);
  async function next(betweenKeys = false) {
    if (session !== streamId) return;
    if (el('pane').hidden || document.hidden || !state) { stopLive(); return; }
    const remaining = nextPreviewAt - performance.now();
    if (remaining > 0) {
      if (!betweenKeys) schedule(Math.ceil(remaining));
      return;
    }
    if ((task && !betweenKeys) || frameRequest || statusPoll) {
      if (!betweenKeys) schedule(native ? 12 : 60);
      return;
    }
    const source = board;
    const requested = performance.now();
    let done;
    try {
      const request = source.preview();
      // Other commands wait for completion. Only this loop handles the
      // frame error, so it cannot cancel a queued keyboard or mouse job.
      done = frameRequest = request.then(() => {}, () => {});
      const jpeg = await request;
      if (session !== streamId) return;
      const received = performance.now();
      let image;
      try { image = await createImageBitmap(jpeg); }
      catch { throw Object.assign(new Error('Unreadable preview image.'), {frameError:true}); }
      if (session !== streamId || source !== board || (task && !betweenKeys)) { image.close(); return; }
      const expected = vga ? image.width === 640 && image.height === 480
        : (image.width === 320 && image.height === 240) || (image.width === 1024 && image.height === 768);
      if (!expected) {
        image.close();
        throw new Error('Unexpected image size. Check the ESP32-S3 firmware.');
      }
      dropped = 0;
      const size = image.width + '×' + image.height;
      const info = el('stream-info');
      badge.textContent = rate() || 'Live';
      const requestMs = received - requested;
      info.textContent = (native ? 'Native USB (OTG) · ' : 'TTL · ') + size + ' · ' + (jpeg.size / 1024).toFixed(1) + ' KiB/frame · ' +
        Math.round(requestMs) + ' ms per request · ' + (jpeg.size / Math.max(1, requestMs)).toFixed(1) +
        ' kB/s.' + (native ? '' : ' At ' + BAUD_RATE + ' baud the image alone needs at least ' +
        Math.ceil(jpeg.size * 10000 / BAUD_RATE) + ' ms.') +
        (image.width === 1024 ? ' Upload the current firmware once for smaller 320×240 frames.' : '');
      badge.title = info.textContent;
      info.hidden = false;
      aim.setPhoto(image, true, vga);
      focus.sample();
      if (!freshFrame) {
        freshFrame = true;
        update();
      }
    } catch (error) {
      if (source !== board) return;
      if (error.reconnect) await linkFailure(error.message);
      else if (session === streamId) {
        if (error.frameError && ++dropped === 1) {
          freshFrame = false;
          badge.textContent = 'Skipped frame';
          update();
          return;
        }
        stopLive();
        message('Video paused. ' + error.message + ' ' + heatAdvice, true);
      }
    } finally {
      if (frameRequest === done) {
        // CDC keeps the sensor running. Space its requests start-to-start.
        // Legacy firmware needs a full second of rest after each transfer.
        nextPreviewAt = vga ? nextCameraRequest(nextPreviewAt, requested) : performance.now() + previewRestMs;
        frameRequest = undefined;
      }
      if (!betweenKeys) schedule(Math.max(0, Math.ceil(nextPreviewAt - performance.now())));
    }
  }
  next();
}
function startWebcam(still) {
  if (webcam || task || flashing || document.hidden || el('pane').hidden) return;
  const session = webcam = new AbortController();
  const badge = el('live-status');
  live = true;
  freshFrame = false;
  badge.hidden = false;
  badge.textContent = 'Opening webcam…';
  badge.title = '';
  message('Allow camera access and choose Pico Lab OV5640 if prompted.');
  update();
  const rate = frameRateMeter();
  playWebcam(session.signal, bitmap => {
    aim.setPhoto(bitmap, !still, true);
    if (still) {
      freezeWebcam();
      return;
    }
    badge.textContent = rate() || 'Live';
    badge.title = bitmap.width + '×' + bitmap.height;
    if (!freshFrame) {
      freshFrame = true;
      message('Pico Lab OV5640 · USB webcam. Choose Capture to keep a frame.');
      update();
    } else focus.sample();
  }, reason => {
    stopLive();
    message(reason, true);
  });
}
function freezeWebcam() {
  stopLive();
  message('Photo captured. Choose Save JPEG to download it.');
}
el('live').onclick = () => live ? stopLive() : startLive();
function pauseController() {
  keyboard.cancel();
  stopLive();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseController(); });
new MutationObserver(() => {
  if (el('pane').hidden) pauseController();
}).observe(el('pane'), { attributes:true, attributeFilter:['hidden'] });

async function capture(check) {
  message('Receiving a photo over USB…');
  const data = await board.snapshot();
  check();
  let image;
  try { image = await createImageBitmap(data); }
  catch { throw new Error('Cannot decode the camera photo. Capture again.'); }
  const vga = serialCamera();
  const width = vga ? 640 : 1024, height = vga ? 480 : 768;
  if (image.width !== width || image.height !== height || !board) {
    image.close();
    throw new Error(`Expected a ${width} × ${height} photo. Check the ESP32-S3 firmware.`);
  }
  check();
  aim.setPhoto(image, false, vga);
  message(cameraOnly() ? 'Photo captured. Choose Save JPEG to download it.' : state === 'READY' ? 'Photo captured locally.' : pair);
}
el('capture').onclick = () => {
  if (webcamMode()) return webcam && freshFrame ? freezeWebcam() : startWebcam(true);
  stopLive();
  run(check => {
    clearPoints();
    return capture(check);
  });
};
el('rotate').onclick = () => { aim.rotate(); update(); };
el('auto').onclick = () => {
  aim.setAutoCrop(!screenView.enabled);
  update();
};
el('unmirror').onclick = () => {
  screenView.unmirror = !screenView.unmirror;
  aim.clearCrop();
  update();
};
el('save').onclick = () => {
  if (!cameraOnly() || !aim.full) return;
  // Save the corrected pixels without the live badge or the focus zoom.
  aim.photo.toBlob(blob => {
    if (!blob) return message('Cannot save this image. Capture again.', true);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'esp32-camera-' + Date.now() + '.jpg';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }, 'image/jpeg', .95);
};
el('reset').onclick = () => {
  if (screenView.enabled) aim.setAutoCrop(false);
  else aim.clearCrop();
  update();
};
el('mark').onclick = clearPoints;

async function move(check, dx, dy, measure = false) {
  message(measure ? 'Measuring pointer motion…' : 'Moving the iPhone pointer…');
  await board.move(dx,dy);
  check();
  if (!measure) clearPoints();
  if (live) {
    freshFrame = false;
    message('Pointer moved.');
  }
  else if (aim.full) {
    await new Promise(resolve => setTimeout(resolve, 300));
    check();
    await capture(check);
  } else message('Pointer moved.');
}
for (const arrow of arrows) arrow.onclick = () => run(check => {
  const step = Number(el('step').value);
  return move(check, step * arrow.dataset.x, step * arrow.dataset.y);
});
el('measure').onclick = () => run(check => move(check, aim.measurement(), 0, true));
el('move').onclick = () => run(check => move(check, ...aim.movement()));
function clickLive() {
  const session = streamId;
  const valid = () => session === streamId && live && state === 'READY' && !document.hidden && !el('pane').hidden;
  run(async check => {
    if (!valid()) return;
    let clicked = false;
    try {
      const [dx, dy] = aim.movement();
      if (dx || dy) await board.move(dx, dy);
      check();
      if (!valid()) return;
      await board.click();
      check();
      // The board reports relative motion, not the actual iPhone position.
      aim.pointer = {x:aim.pointer.x + dx * aim.scale, y:aim.pointer.y + dy * aim.scale};
      clicked = true;
      message('Click sent.');
    } finally {
      if (!clicked) aim.pointer = null;
      aim.target = null;
      aim.draw();
    }
  });
}
el('click').onclick = () => run(async check => {
  await board.click();
  check();
  if (live) { message('Click sent.'); return; }
  message('Click sent. Capture again to see the result.');
  // The next screen might contain private content. Wait for Capture, but
  // keep orientation, crop and measured scale while the mount stays fixed.
  aim.clearPhoto();
});
el('swipe').onclick = () => {
  // Keep the passcode screen out of the preview and discard stale targets.
  stopLive();
  aim.clearPhoto();
  return run(async check => {
    message('Swiping up from the bottom edge…');
    await board.swipeUp();
    check();
    message('Swipe sent. Check the iPhone and enter your passcode there if prompted.');
  });
};

el('pair').oninput = update;
el('label').oninput = () => { aim.target = null; aim.draw(); update(); };
el('find').onclick = () => run(async (check,signal) => {
  const code = el('pair').value.trim();
  if (!/^[0-9a-f]{16}$/.test(code)) throw new Error('Paste the 16-character session code from vision_bridge.py.');
  const label = el('label').value.trim();
  const image = aim.photo.toDataURL('image/jpeg',.94);
  if (!await ask('Send this crop to OpenAI?', 'Find “' + label +
    '” using the helper on this computer. Check for private details first. API charges may apply.',
    'Send crop', image)) return;
  check();
  aim.target = null;
  aim.draw();
  message('Finding the target…');
  let reply;
  try {
    reply = await fetch('http://127.0.0.1:8775/target', {
      method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(55000)]),
      headers: {'Content-Type': 'application/json', 'X-Pico-Lab-Code': code},
      body: JSON.stringify({label, image: image.split(',')[1]})
    });
  } catch {
    throw new Error('Cannot reach the helper. Run py vision_bridge.py and allow local network access in this browser.');
  }
  const point = await reply.json();
  check();
  if (!reply.ok) throw new Error(point.error || 'No target found.');
  const {x,y} = point;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x<0 || y<0 ||
      x>=aim.photo.width || y>=aim.photo.height) throw new Error('The suggested point is outside the photo.');
  aim.target = {x,y};
  aim.draw();
  message('Check the pink ring before moving. No click has been sent.');
});

navigator.serial?.addEventListener('disconnect', event => {
  // A native USB reset can temporarily remove the port. The uploader owns
  // errors until verification, then reconnects only to the same selection.
  if (!flashing && !recovering && port && event.target === port) linkFailure('USB disconnected.');
});
window.addEventListener('esp-leave', () => disconnect());
window.addEventListener('pagehide', () => {
  // READY and WAIT both identify the camera. An unconfirmed port, a stopped
  // session or a board in the bootloader must remain a manual selection.
  saveForReload(state && !flashing && !serialCamera() ? port : null, !el('pane').hidden);
  if (port || task || webcam) disconnect();
});
message(offline());
update();
