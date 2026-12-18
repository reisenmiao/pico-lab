// Route the shared Code sheet's controls to the S3 UART and compiler only
// while its sketch is visible. The Pico compiler and BOOTSEL stay separate.
export function cameraCode({ run, stop, supported }) {
  const get = id => document.getElementById(id);
  const tools = get('sketch-tools'), editor = get('source-editor');
  const compile = get('compile-sketch'), play = get('run-sketch');
  const square = get('stop-sketch'), serial = get('toggle-console');
  const panel = get('build-result'), close = panel.querySelector('.build-line button:not(.install-built)');
  const status = panel.querySelector('[role=status]'), log = panel.querySelector('pre');
  const confirm = get('esp-upload-confirm'), progress = get('esp-progress');
  const accept = get('esp-confirm-upload'), cancel = get('esp-cancel-upload');
  const local = location.origin === 'http://127.0.0.1:8774';
  const actions = [compile, play, square, serial];
  const labels = actions.map(btn => [btn.title, btn.getAttribute('aria-label'), btn.getAttribute('aria-controls')]);
  const active = () => tools.hasAttribute('data-esp32');
  let connected = false, native = false, busy = false, job, built, listening = false, lines = [];
  let uploading = false, pending, phases = [];

  function sync() {
    if (!active()) return;
    compile.disabled = !!job || uploading;
    play.disabled = busy || compile.disabled || !supported;
    square.disabled = uploading || (!job && (!connected || busy));
    square.title = job ? 'Cancel build' : 'Stop control and disconnect USB';
    square.setAttribute('aria-label', square.title);
  }
  function report(kind, text, details = '') {
    panel.hidden = false;
    panel.dataset.state = kind;
    status.textContent = text;
    log.textContent = details;
    log.hidden = !details;
    close.title = kind === 'busy' ? 'Cancel build' : 'Dismiss build result';
    close.setAttribute('aria-label', close.title);
  }
  function clear() {
    job?.abort();
    job = undefined;
    pending?.(false);
    uploading = editor.readOnly = close.hidden = false;
    confirm.hidden = progress.hidden = true;
    phases = [];
    delete panel.dataset.upload;
    log.setAttribute('aria-label', 'Compiler output');
    panel.hidden = true;
    log.textContent = status.textContent = '';
    sync();
  }
  // Both the header and Run use this sheet. Only the confirmation can be
  // cancelled by the user. Never interrupt a flash by dismissing the log.
  function confirmUpload(details, signal) {
    if (!active() || signal.aborted) return Promise.resolve(false);
    clear();
    uploading = editor.readOnly = close.hidden = true;
    panel.dataset.upload = '';
    report('confirm', 'Replace the ESP32-S3 firmware?');
    get('esp-upload-detail').textContent = details;
    confirm.hidden = false;
    panel.scrollTop = 0;
    sync();
    return new Promise(resolve => {
      const abort = () => pending(false);
      pending = accepted => {
        signal.removeEventListener('abort', abort);
        pending = undefined;
        confirm.hidden = true;
        resolve(accepted);
      };
      signal.addEventListener('abort', abort, {once:true});
      cancel.focus({preventScroll:true});
    });
  }
  function uploadProgress(percent, detail) {
    if (!active() || !uploading) return;
    progress.hidden = false;
    progress.value = percent;
    if (phases.at(-1) !== detail) phases.push(detail);
    report('busy', progress.value + '% · ' + detail, phases.slice(0, -1).join('\n'));
    log.setAttribute('aria-label', 'Firmware upload log');
    log.scrollTop = log.scrollHeight;
  }
  function uploadResult(kind, text) {
    if (!active()) return;
    if (!uploading) clear();
    pending?.(false);
    uploading = editor.readOnly = close.hidden = false;
    progress.hidden = true;
    panel.dataset.upload = '';
    report(kind, text, phases.join('\n'));
    log.scrollTop = log.scrollHeight;
    sync();
  }
  accept.onclick = () => {
    if (!pending) return;
    pending(true);
    uploadProgress(0, 'Loading the ESP32 flasher…');
  };
  cancel.onclick = () => {
    if (pending) uploadResult('cancelled', 'Upload cancelled. No firmware was written.');
  };
  window.addEventListener('keydown', event => {
    if (pending && event.key === 'Escape') {
      event.preventDefault();
      cancel.click();
    }
  });
  async function check(launch) {
    if (uploading) return;
    if (panel.hasAttribute('data-upload')) clear();
    const source = editor.value;
    const program = get('esp-program').dataset.program;
    const sketch = window.picoCatalog.arduino.examples[18].find(item => item.program === program);
    const original = sketch.code.replace(/\r\n?/g, '\n');
    if (!source.trim()) return report('error', 'Empty sketch. Add your ESP32-S3 code first.');
    const modified = source !== original;
    if (modified && !local) {
      report('error', 'This page can only verify and upload the bundled firmware.',
        'Choose Course files to download your edits. Compile them in Arduino IDE or use the local Pico Lab server.');
      return;
    }
    // A user gesture is required to open the browser port chooser.
    if (launch && built?.source === source) return run(built.image);
    if (launch && !modified) return run();
    const current = job = new AbortController();
    sync();
    try {
      let image;
      if (local) {
        report('busy', 'Compiling for ESP32-S3 N16R8…');
        const response = await fetch('/api/esp32/compile', {
          method: 'POST', headers: {'Content-Type':'application/json'},
          body: JSON.stringify({source}), signal: current.signal
        });
        if (!response.headers.get('Content-Type')?.includes('application/json')) {
          throw new Error('Restart the local Pico Lab server to enable the ESP32-S3 compiler.');
        }
        image = await response.json();
        if (!response.ok || !image.app) throw Object.assign(new Error(image.error || 'Compilation failed.'), {log:image.log});
      }
      if (current !== job) return;
      report('busy', 'Checking ESP32-S3 firmware…');
      const { verifyFirmware } = await import('./flash.js?v=s3-only-1');
      await verifyFirmware(undefined, image, program);
      if (current !== job || source !== editor.value) return;
      built = {source, image};
      report('success', local ? 'Compiled for ESP32-S3. Choose Run to upload.'
        : 'Bundled ESP32-S3 firmware verified. Choose Run to upload.', image?.log);
      if (launch && connected) run(image);
    } catch (error) {
      if (current === job) report('error', error.message, error.log);
    } finally {
      if (current === job) { job = undefined; sync(); }
    }
  }

  // Observe the controller's existing serial session. Never open a second
  // reader, and never print JPEG payloads, AI requests or session codes.
  function publish(reveal = false) {
    serial.setAttribute('aria-expanded', String(listening));
    window.dispatchEvent(new CustomEvent('pico-console-output', {detail:{
      pane:'example-pane', open:listening, reveal,
      status:connected ? (native ? 'ESP32-S3 · Native USB (OTG)' : 'ESP32-S3 · TTL 460800 baud') : 'ESP32-S3 · USB offline',
      text:lines.join('\n')
    }}));
  }
  function logLine(line) {
    lines.push(line);
    if (lines.length > 100) lines.shift();
    if (listening) publish();
  }

  function sheetChanged() {
    if (!active()) {
      if (listening) { listening = false; publish(); }
      clear();
      actions.forEach((btn, i) => {
        btn.title = labels[i][0];
        btn.setAttribute('aria-label', labels[i][1]);
        if (labels[i][2]) btn.setAttribute('aria-controls', labels[i][2]);
        else btn.removeAttribute('aria-controls');
      });
      compile.disabled = play.disabled = false;
      square.disabled = !window.picoConnection?.canRestart();
      return;
    }
    compile.title = local ? 'Compile ESP32-S3 sketch' : 'Verify bundled ESP32-S3 firmware';
    play.title = 'Upload and run on ESP32-S3';
    play.setAttribute('aria-controls', 'build-result');
    for (const btn of [compile, play]) btn.setAttribute('aria-label', btn.title);
    sync();
  }
  window.addEventListener('esp-code-sheet', sheetChanged);
  window.addEventListener('esp-program-change', () => {
    built = undefined;
    if (active()) clear();
  });
  window.addEventListener('esp-leave', () => {
    lines = [];
    built = undefined;
    if (active()) clear();
  });
  editor.addEventListener('input', () => {
    if (active() && !uploading) { clear(); built = undefined; }
  });
  close.addEventListener('click', event => {
    if (!active()) return;
    event.stopImmediatePropagation();
    clear();
    compile.focus();
  }, true);
  tools.addEventListener('click', event => {
    if (!active()) return;
    const button = event.target.closest('button');
    if (!actions.includes(button)) return;
    event.stopPropagation();
    if (button === serial) {
      listening = !listening;
      publish(listening);
    } else if (button === square) {
      if (job) clear();
      else stop();
    } else check(button === play);
  }, true);
  if (active()) sheetChanged();
  return {
    logLine, confirmUpload, uploadProgress, uploadResult,
    update(hasPort, working, isNative) {
      const changed = connected !== hasPort;
      connected = hasPort;
      native = isNative;
      busy = working;
      sync();
      if (listening && changed) publish();
    }
  };
}
