// Shared by the direct USB and webcam previews.
export const CAMERA_FPS = 24;

export function nextCameraRequest(due, started) {
  const interval = 1000 / CAMERA_FPS;
  // Keep the fractional deadline across timer rounding. After a missed
  // interval, start a new cadence instead of catching up in a burst.
  return (due > 0 && started - due < interval ? due : started) + interval;
}

// Count intervals between displayed frames, excluding startup and skipped frames.
export function frameRateMeter(initial = '') {
  let start, frames = 0, label = initial;
  return (now = performance.now()) => {
    if (start === undefined) start = now;
    else frames++;
    if (now - start >= 1000) {
      label = (1000 * frames / (now - start)).toFixed(1) + ' fps';
      frames = 0;
      start = now;
    }
    return label;
  };
}

// The UVC path needs camera permission, but no serial connection or microphone.
const name = 'Pico Lab OV5640';
const serialHint = 'With the latest Camera only firmware, choose Connect ESP32 → USB Serial Device, then Live video.';
const missing = 'No Pico Lab OV5640 webcam found. Check OTG and the Camera only firmware.';
const matches = device => device && (/\bPico Lab OV5640\b/i.test(device.label) ||
  /\(303a:0002\)/i.test(device.label)); // Some Windows drivers show a generic video name.
const release = stream => stream.getTracks().forEach(track => track.stop());

async function openCamera(signal) {
  const media = navigator.mediaDevices;
  if (!media?.getUserMedia || !media.enumerateDevices) {
    throw new Error('Open the Controller on HTTPS or localhost in a browser with camera access.');
  }
  // Labels can be hidden until the first camera permission grant. If the
  // browser chose another device, release it before attaching any video.
  for (let attempt = 0; attempt < 2; attempt++) {
    const cameras = (await media.enumerateDevices()).filter(device => device.kind === 'videoinput');
    signal.throwIfAborted();
    const device = cameras.find(matches);
    if (!device && (attempt || cameras.every(camera => camera.label))) throw new Error(missing);
    const video = { width:{ideal:640}, height:{ideal:480}, frameRate:{ideal:CAMERA_FPS} };
    if (device?.deviceId) video.deviceId = {exact:device.deviceId};
    const stream = await media.getUserMedia({video, audio:false});
    const track = stream.getVideoTracks()[0];
    if (!signal.aborted && matches(track)) return stream;
    release(stream);
    signal.throwIfAborted();
    if (device) break;
  }
  throw new Error('Choose ' + name + ' in the browser camera settings and try again.');
}

// Each click owns an independent session. A late permission response, decoded
// frame or ended track from a previous session must never restart the camera.
export async function playWebcam(signal, onFrame, onError) {
  const video = document.createElement('video');
  video.muted = video.playsInline = true;
  const sample = document.createElement('canvas');
  sample.width = 32;
  sample.height = 24;
  const ctx = sample.getContext('2d', {willReadFrequently:true});
  let stream, callback, timer, blackTimer;
  function close() {
    clearTimeout(timer);
    clearTimeout(blackTimer);
    if (callback != null) video.cancelVideoFrameCallback(callback);
    video.pause();
    video.srcObject = null;
    if (stream) release(stream);
  }
  signal.addEventListener('abort', close, {once:true});
  function fail(text) {
    if (!signal.aborted) onError(navigator.serial?.requestPort ? text + ' ' + serialHint : text);
  }
  function watch() {
    clearTimeout(timer);
    timer = setTimeout(() => fail('Webcam stopped sending frames. Check the OV5640 and close other camera apps.'), 8000);
  }
  async function next() {
    if (signal.aborted) return;
    watch();
    try {
      const bitmap = await createImageBitmap(video);
      if (signal.aborted) { bitmap.close(); return; }
      // Some camera drivers deliver solid black buffers during startup or
      // a stall. Keep the last good frame until real image data resumes.
      ctx.drawImage(bitmap, 0, 0, sample.width, sample.height);
      const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
      if (pixels.some((level, i) => i % 4 !== 3 && level > 3)) {
        clearTimeout(blackTimer);
        blackTimer = undefined;
        onFrame(bitmap);
      } else {
        bitmap.close();
        blackTimer ??= setTimeout(() => fail('Only black frames received. Check the lens and lighting, then restart Live video.'), 3000);
      }
      if (!signal.aborted) callback = video.requestVideoFrameCallback(next);
    } catch {
      fail('Cannot decode the webcam image. Check the OTG cable and try again.');
    }
  }
  try {
    stream = await openCamera(signal);
    if (signal.aborted) { release(stream); return; }
    const ended = () => fail('Webcam disconnected. Video stopped.');
    stream.getVideoTracks()[0].addEventListener('ended', ended, {once:true});
    stream.addEventListener('inactive', ended, {once:true});
    video.srcObject = stream;
    watch();
    callback = video.requestVideoFrameCallback(next);
    await video.play();
  } catch (error) {
    const errors = {
      NotFoundError: missing,
      OverconstrainedError: missing,
      NotAllowedError: 'Allow camera access for this site and select ' + name + '.',
      NotReadableError: 'USB webcam could not start. Close other camera apps.'
    };
    fail(errors[error.name] || error.message || missing);
  }
}
