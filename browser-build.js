// Run one compiler at a time in a dedicated worker and keep each
// download tied to the exact source that produced it.
(() => {
  const controls = [...document.querySelectorAll('[data-action="compile"]')];
  const browserRun = [...document.querySelectorAll('[data-browser-run]')];
  const buttons = [...controls, ...browserRun];
  let worker, job, idleTimer, timeout, installing = false;

  function stopWorker() {
    clearTimeout(idleTimer);
    worker?.terminate();
    worker = undefined;
  }

  function finish() {
    clearTimeout(timeout);
    job = undefined;
    for (const control of buttons) control.disabled = false;
    window.dispatchEvent(new CustomEvent('pico-compiler-busy', {detail: {busy: false}}));
    idleTimer = setTimeout(stopWorker, 120000);
  }

  function present(view, kind, message, log = '') {
    view.panel.hidden = false;
    view.panel.dataset.state = kind;
    view.status.textContent = message;
    view.log.textContent = log;
    view.log.hidden = !log;
    view.close.setAttribute('aria-label', kind === 'busy' ? 'Cancel compilation' : 'Dismiss build result');
    view.close.title = view.close.getAttribute('aria-label');
  }

  function clear(view) {
    view.image = undefined;
    if (view.install) view.install.hidden = true;
    if (job === view) {
      finish();
      stopWorker();
    }
    if (view.link.hasAttribute('href')) URL.revokeObjectURL(view.link.href);
    view.link.removeAttribute('href');
    view.link.hidden = true;
    view.panel.hidden = true;
    view.log.textContent = '';
    view.status.textContent = '';
  }

  function fail(message) {
    if (job) {
      present(job, 'error', 'Build failed', message);
      finish();
    }
    stopWorker();
  }

  // Pages has no native drive service. Only touch a board the user selects
  // for this specific build, after verifying the UF2 bootloader identity.
  async function installUF2(view) {
    if (installing || job || !view.image) return;
    const image = view.image;
    const source = view.control.dataset.file;
    const current = () => image === view.image && view.control.dataset.file === source;
    let writing = false;
    installing = true;
    view.install.disabled = true;
    for (const button of buttons) button.disabled = true;
    try {
      const drive = await window.showDirectoryPicker({mode:'readwrite'});
      const info = await drive.getFileHandle('INFO_UF2.TXT');
      const board = await (await info.getFile()).text();
      if (!current()) return;
      if (!/^UF2 Bootloader/im.test(board) || !/^Board-ID:[ \t]*RPI-RP2\s*$/im.test(board)) {
        present(view, 'error', 'Select the original Pico’s RPI-RP2 drive.');
        return;
      }
      const file = await drive.getFileHandle('PICO.UF2', {create:true});
      if (!current()) return;
      const stream = await file.createWritable();
      if (!current()) { await stream.abort(); return; }
      writing = true;
      present(view, 'busy', 'Writing firmware. Keep the Pico plugged in.');
      view.close.disabled = true;
      await stream.write(image);
      await stream.close();
      window.dispatchEvent(new CustomEvent('pico-firmware-sent', {detail:{source}}));
      if (current()) {
        view.install.hidden = true;
        present(view, 'success', 'Sketch sent. The Pico will restart.');
      }
    } catch (error) {
      if (!current() || (!writing && error.name === 'AbortError')) return;
      present(view, 'error', writing ? 'Check whether the Pico restarted.' : 'Drive unavailable.',
        'If RPI-RP2 is visible, download the UF2 and copy it to the drive manually.');
    } finally {
      installing = false;
      view.close.disabled = view.install.disabled = false;
      for (const button of buttons) button.disabled = false;
    }
  }

  function start(view, run = false) {
    if (installing || job || !view.control.dataset.file) return;
    clear(view);
    view.run = run;
    if (!window.Worker || !window.WebAssembly || !window.DecompressionStream || !crypto.subtle) {
      present(view, 'error', 'Compiler unavailable', 'Use the HTTPS site in a current browser with WebAssembly support.');
      return;
    }
    const source = view.editor.value;
    if (!source.trim()) {
      present(view, 'error', 'Empty sketch', 'Add setup() and loop() before compiling.');
      return;
    }
    clearTimeout(idleTimer);
    job = view;
    for (const control of buttons) control.disabled = true;
    window.dispatchEvent(new CustomEvent('pico-compiler-busy', {
      detail: {busy: true, source: view.control.dataset.file}
    }));
    present(view, 'busy', 'Starting the browser compiler…');
    try {
      if (!worker) {
        worker = new Worker(new URL('compiler/worker.js?v=1', document.baseURI), {type:'module'});
        worker.onerror = () => fail('Could not start the compiler. Refresh the page and check that WebAssembly is enabled.');
        worker.onmessage = ({data}) => {
          if (!job) return;
          if (data.progress) {
            present(job, 'busy', data.progress);
            return;
          }
          if (data.error) {
            present(job, 'error', 'Build failed', data.error);
          } else {
            const file = job.control.dataset.file.replace(/\.ino$/i, '') + '.uf2';
            job.link.href = URL.createObjectURL(new Blob([data.uf2], {type:'application/octet-stream'}));
            job.link.download = file;
            job.link.title = file;
            job.link.hidden = false;
            let message = 'Pico · ' + Math.ceil(data.uf2.byteLength / 1024) + ' KiB';
            if (job.run) {
              const choose = job.install && window.showDirectoryPicker;
              if (choose) {
                job.image = data.uf2;
                job.install.hidden = false;
              }
              message = 'When unlocked, hold BOOTSEL while connecting USB. ' +
                (choose ? 'Choose RPI-RP2 to replace the program.' :
                  'Copy the downloaded UF2 to RPI-RP2 to replace the program.');
            }
            present(job, 'success', message, data.diagnostics);
          }
          finish();
        };
      }
      timeout = setTimeout(() => fail('Build timed out. Check the connection and try again.'), 180000);
      worker.postMessage(source);
    } catch (error) {
      fail(error.message);
    }
  }

  for (const control of controls) {
    const pane = control.closest('.viewer-pane');
    const panel = pane.querySelector('.build-result');
    const view = {control, panel, editor:pane.querySelector('textarea'),
      status:panel.querySelector('[role=status]'), close:panel.querySelector('button'),
      link:panel.querySelector('a'), log:panel.querySelector('pre')};
    control.onclick = () => start(view);
    const run = pane.querySelector('[data-browser-run]');
    if (run) {
      run.onclick = () => start(view, true);
      view.install = document.createElement('button');
      view.install.type = 'button';
      view.install.className = 'install-built';
      view.install.textContent = 'Install on Pico';
      view.install.hidden = true;
      view.install.onclick = () => installUF2(view);
      view.link.after(view.install);
    }
    view.close.onclick = () => {
      clear(view);
      control.focus();
    };
    window.addEventListener('pico-sketch-changed', ({detail}) => {
      if (detail.source && detail.source === control.dataset.file) clear(view);
    });
  }
})();
