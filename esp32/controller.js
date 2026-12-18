import { CameraSerial } from './serial.js?v=s3-code-2';
import { Aim } from './aim.js?v=s3-code-2';
import { cameraCode } from './code-sheet.js?v=s3-code-2';

const el = id => document.getElementById('esp-' + id);
const connect = el('connect'), upload = el('upload'), dialog = el('dialog');
const progress = el('progress'), form = dialog.querySelector('form');
const arrows = Array.from(el('pad').querySelectorAll('button'));
const aim = new Aim(el('image'), update);
const supported = Boolean(window.isSecureContext && navigator.serial?.requestPort);
const offline = () => !supported ? 'Open this chapter in desktop Chrome or Edge over HTTPS or localhost for USB access.'
  : 'Connect the right USB-C port marked TTL to your computer. Leave OTG empty.';
const pair = 'Pair Pico Lab Mouse in iPhone AssistiveTouch. Keep Dwell Control off.';
const ready = 'Mouse ready. Use the arrows or capture a photo to aim.';
let port, board, state, task, generation = 0, flashing = false;
let live = false, frameRequest, frameTimer, statusPoll, streamId = 0;
const codeSheet = cameraCode({
  supported,
  stop: () => disconnect('Controller stopped. USB released.'),
  async run(app) {
    if (!port) await choosePort();
    if (port && !task) uploadProgram(app);
  }
});

function message(text, error = false) {
  el('status').textContent = text;
  el('status').classList.toggle('esp-warning', error);
}

function update() {
  const busy = Boolean(task);
  const mouse = state === 'READY';
  const photo = Boolean(aim.full);
  codeSheet.update(!!port, busy);
  el('usb').textContent = state ? 'USB ready' : port ? 'USB selected' : 'USB offline';
  el('ble').textContent = mouse ? 'iPhone paired' : state ? 'Pair iPhone' : 'iPhone offline';
  el('usb').classList.toggle('online', !!state);
  el('ble').classList.toggle('online', mouse);
  connect.textContent = port ? 'Disconnect' : 'Connect ESP32';
  connect.disabled = busy || !supported;
  connect.title = !supported ? offline() : port ? 'Release the USB port'
    : 'Select the TTL serial port below BOOT';
  upload.disabled = busy || !port;
  el('check').disabled = busy || !board;
  el('capture').disabled = busy || !state;
  el('rotate').disabled = busy || !photo;
  el('reset').disabled = busy || !photo;
  const showGuide = !photo && !state;
  el('photo').hidden = !showGuide;
  el('empty').hidden = photo || showGuide;
  el('hint').textContent = live ? 'Waiting for the first frame…' : state ? 'Choose Live video or Capture.'
    : 'Waiting for Chapter 18 firmware';
  el('live').disabled = !state || (!live && busy);
  el('live').textContent = live ? 'Pause' : 'Live video';
  el('live').setAttribute('aria-pressed', String(live));
  el('image').classList.toggle('streaming', live);
  el('instruction').textContent = live ? 'Pause to mark a target or capture a full-resolution photo.' : !photo && aim.box
    ? 'Capture again to use the same crop. Keep the camera and phone still.' : aim.instruction;
  el('scale').textContent = aim.scale ? aim.scale.toFixed(2) + ' px / count' : '';
  for (const button of [...arrows, el('click'), el('step')]) button.disabled = busy || !mouse;
  el('measure').disabled = busy || !mouse || !aim.pointer;
  el('move').disabled = busy || !mouse || !aim.pointer || !aim.scale || !aim.target;
  el('mark').hidden = !aim.pointer && !aim.measuring;
  el('mark').disabled = busy;
  el('find').disabled = busy || live || !aim.box || !el('label').value.trim() || !el('pair').value;
  el('pair').disabled = el('label').disabled = busy;
  aim.busy = busy || live;
  if (busy) aim.start = null;
}

function ask(title, details, action, image = '') {
  el('question').textContent = title;
  el('detail').textContent = details;
  el('accept').textContent = action;
  el('review').hidden = !image;
  if (image) el('review').src = image;
  form.hidden = false;
  progress.value = 0;
  progress.hidden = true;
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
  if (dialog.open) dialog.close('cancel');
  aim.reset();
  el('pair').value = el('label').value = '';
  message(text);
  update();
  await previous?.close();
}

async function run(work, quiet = false) {
  if (task || el('control').hidden) return;
  const mine = generation;
  const controller = new AbortController();
  const check = () => controller.signal.throwIfAborted();
  if (!quiet) {
    task = controller;
    update();
  }
  try {
    // Queue a user action behind a background poll or frame on the same UART.
    if (!quiet && statusPoll) await statusPoll;
    else if (frameRequest) await frameRequest;
    if (mine !== generation) return;
    check();
    await work(check, controller.signal);
  } catch (error) {
    if (mine !== generation) return;
    if (error.reconnect || !board) await disconnect();
    else {
      aim.measuring = null;
      if (/pair|mouse/i.test(error.message) && state) state = 'WAIT';
    }
    message(error.message || 'Check the USB cable and reconnect.', true);
  } finally {
    if (task === controller) task = null;
    if (mine === generation) update();
  }
}

async function handshake(check, afterUpload = false) {
  const current = board = new CameraSerial(port, codeSheet.logLine);
  let result;
  try {
    result = await current.open();
  } catch (error) {
    await current.close();
    check();
    board = null;
    // A bootloader or a different sketch can send bytes at the wrong baud
    // and break the camera probe. Keep that closed port available to flash.
    if (error.reconnect && port.connected !== false) {
      message(afterUpload ? 'Upload verified. Press RST, disconnect and reconnect to check the camera.'
        : 'No camera response. Check the selected board and choose Upload to install Chapter 18.');
      return;
    }
    throw new Error((afterUpload ? 'Upload finished. ' : '') +
      'Cannot open the programmer. Close other serial apps and reconnect the ESP32.');
  }
  check();
  state = result;
  if (!state) {
    message(afterUpload ? 'Firmware written. Release BOOT, press RST and check the connection with ↻.'
      : 'USB selected. Choose Upload to install the Chapter 18 firmware, or press RST and check with ↻.');
  } else {
    message((afterUpload ? 'Upload complete. ' : '') + (state === 'READY' ? ready : pair));
  }
}

function openSheet() {
  document.getElementById('sheet-focus').close();
  window.dispatchEvent(new Event('esp-open'));
}
connect.onclick = () => {
  if (port) { disconnect('Disconnected. The USB port is released.'); return; }
  choosePort();
};
function choosePort() {
  openSheet();
  return run(async check => {
    message('Select the serial port for the right TTL socket.');
    let selected;
    try {
      selected = await navigator.serial.requestPort();
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
      message('No port selected. Choose Connect ESP32 to try again.');
      return;
    }
    check();
    const id = selected.getInfo().usbVendorId;
    if (id === 0x2e8a) throw new Error('You chose a Pico. Select the ESP32 USB programmer instead.');
    if (id === 0x303a) throw new Error('Native USB selected. Move the cable to the right TTL port below BOOT and reconnect.');
    port = selected;
    update();
    message('Checking the camera firmware…');
    await handshake(check);
  });
}

function refresh(quiet = false) {
  return run(async check => {
    const next = await board.status();
    check();
    if (next !== state || !quiet) message(next === 'READY' ? ready : pair);
    state = next;
  }, quiet);
}
el('check').onclick = () => refresh();
// Poll only a known board. Never send data to a newly attached port.
setInterval(() => {
  if (state && !task && !statusPoll && !el('pane').hidden && !document.hidden && !aim.start) {
    statusPoll = refresh(true).finally(() => { statusPoll = undefined; });
  }
}, 3000);

function preventLeave(event) { event.preventDefault(); event.returnValue = true; }
dialog.oncancel = event => { if (flashing) event.preventDefault(); };
upload.onclick = () => uploadProgram();
function uploadProgram(app) {
  stopLive();
  openSheet();
  run(async check => {
    const info = port.getInfo();
    const firmware = app ? 'the sketch compiled locally from the Code sheet' : 'the bundled Chapter 18 firmware. Editor changes are excluded';
    const usb = [info.usbVendorId, info.usbProductId].map(n => n?.toString(16).padStart(4,'0')).join(' / ');
    if (!await ask('Upload to ESP32-S3-CAM?',
      'Confirm the selected programmer' + (info.usbVendorId ? ' (' + usb + ')' : '') +
      ' is connected to the right TTL port of your ESP32-S3-CAM N16R8. Upload replaces its program with ' + firmware + '. Keep USB connected.',
      'Upload firmware')) return;
    check();
    flashing = true;
    window.addEventListener('beforeunload', preventLeave);
    form.hidden = true;
    progress.hidden = false;
    progress.value = 0;
    el('question').textContent = 'Uploading firmware';
    el('detail').textContent = 'Loading the ESP32 flasher…';
    dialog.onclose = null;
    dialog.showModal();
    state = null;
    aim.reset();
    try {
      const {flash} = await import('./flash.js?v=s3-code-2');
      check();
      await board?.close();
      check();
      await flash(port, (percent, detail) => {
        progress.value = percent;
        el('detail').textContent = detail;
      }, 's3', app);
      check();
      el('detail').textContent = 'Checking the camera firmware after reset…';
      await new Promise(resolve => setTimeout(resolve, 600));
      check();
      await handshake(check, true);
    } catch (error) {
      check();
      await disconnect();
      message(error.message + ' Reconnect to retry. Check the USB & iPhone setup below.', true);
    } finally {
      flashing = false;
      window.removeEventListener('beforeunload', preventLeave);
      if (dialog.open) dialog.close();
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
  if (!live) return;
  live = false;
  streamId++;
  clearTimeout(frameTimer);
  el('live-status').hidden = true;
  update();
}

function startLive() {
  if (!state || task || live) return;
  const session = ++streamId;
  live = true;
  clearPoints();
  const badge = el('live-status');
  badge.hidden = false;
  badge.textContent = 'Starting…';
  let since = performance.now(), count = 0;
  function schedule(delay) {
    if (session === streamId) frameTimer = setTimeout(next, delay);
  }
  async function next() {
    if (session !== streamId) return;
    if (el('pane').hidden || document.hidden || !state) { stopLive(); return; }
    if (task || frameRequest || statusPoll) { schedule(60); return; }
    const source = board;
    try {
      frameRequest = source.preview();
      const jpeg = await frameRequest;
      if (session !== streamId) return;
      const image = await createImageBitmap(jpeg);
      if (session !== streamId || source !== board) { image.close(); return; }
      if (!((image.width === 320 && image.height === 240) || (image.width === 1024 && image.height === 768))) {
        image.close();
        throw new Error('Unexpected image size. Check the Chapter 18 firmware.');
      }
      const now = performance.now();
      if (++count === 1 || now - since >= 1200) {
        const fps = count * 1000 / Math.max(1, now - since);
        badge.textContent = 'Live · ' + fps.toFixed(1) + ' fps';
        if (now - since >= 1200) { count = 0; since = now; }
      }
      aim.setPhoto(image);
      update();
    } catch (error) {
      if (source !== board) return;
      if (error.reconnect) await disconnect(error.message);
      else if (session === streamId) {
        stopLive();
        message(error.message || 'Video paused. Check the camera and try again.', true);
      }
    } finally {
      frameRequest = undefined;
      schedule(12);
    }
  }
  next();
}
el('live').onclick = () => live ? stopLive() : startLive();
document.addEventListener('visibilitychange', () => { if (document.hidden) stopLive(); });
new MutationObserver(() => {
  if (el('pane').hidden) stopLive();
}).observe(el('pane'), { attributes:true, attributeFilter:['hidden'] });

async function capture(check) {
  message('Receiving a photo over USB…');
  const data = await board.snapshot();
  check();
  let image;
  try { image = await createImageBitmap(data); }
  catch { throw new Error('Cannot decode the camera photo. Capture again.'); }
  if (image.width !== 1024 || image.height !== 768 || !board) {
    image.close();
    throw new Error('Expected a 1024 × 768 photo. Check the Chapter 18 firmware.');
  }
  check();
  aim.setPhoto(image);
  message(state === 'READY' ? 'Photo captured locally. Check the actual iPhone pointer before clicking.' : pair);
}
el('capture').onclick = () => {
  stopLive();
  run(check => {
    clearPoints();
    return capture(check);
  });
};
el('rotate').onclick = () => { aim.rotate(); update(); };
el('reset').onclick = () => { aim.clearCrop(); update(); };
el('mark').onclick = clearPoints;

async function move(check, dx, dy, measure = false) {
  message(measure ? 'Measuring pointer motion…' : 'Moving the iPhone pointer…');
  await board.move(dx,dy);
  check();
  if (!measure) clearPoints();
  if (live) message('Movement sent. Check the pointer on your iPhone.');
  else if (aim.full) {
    await new Promise(resolve => setTimeout(resolve, 300));
    check();
    await capture(check);
  } else message('Movement sent. Check the pointer on your iPhone.');
}
for (const arrow of arrows) arrow.onclick = () => run(check => {
  const step = Number(el('step').value);
  return move(check, step * arrow.dataset.x, step * arrow.dataset.y);
});
el('measure').onclick = () => run(check => move(check, aim.measurement(), 0, true));
el('move').onclick = () => run(check => move(check, ...aim.movement()));
el('click').onclick = () => run(async check => {
  if (!await ask('Click on the iPhone?', 'Check the actual iPhone pointer. This sends one left click at its current position.', 'Send click')) return;
  check();
  clearPoints();
  await board.click();
  check();
  if (live) { message('Click sent. Check the live preview.'); return; }
  message('Click sent. Check your iPhone. Capture again to see the result.');
  // The next screen might contain private content. Wait for Capture, but
  // keep orientation, crop and measured scale while the mount stays fixed.
  aim.clearPhoto();
});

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
  if (port && event.target === port) disconnect('USB disconnected. Reconnect the programmer to continue.');
});
window.addEventListener('esp-leave', () => disconnect());
window.addEventListener('pagehide', () => { if (port || task) disconnect(); });
message(offline());
update();
