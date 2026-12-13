// Static site. Run one compiler at a time in a dedicated worker and keep each
// download tied to the exact source that produced it.
(() => {
  const controls = [...document.querySelectorAll('[data-action="compile"]')];
  let worker, job, idleTimer, timeout;

  function stopWorker() {
    clearTimeout(idleTimer);
    worker?.terminate();
    worker = undefined;
  }

  function finish() {
    clearTimeout(timeout);
    job = undefined;
    for (const control of controls) control.disabled = false;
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

  function start(view) {
    if (job || !view.control.dataset.file) return;
    clear(view);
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
    for (const control of controls) control.disabled = true;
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
            present(job, 'success', 'Pico · ' + Math.ceil(data.uf2.byteLength / 1024) + ' KiB', data.diagnostics);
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
    view.close.onclick = () => {
      clear(view);
      control.focus();
    };
    window.addEventListener('pico-sketch-changed', ({detail}) => {
      if (detail.source && detail.source === control.dataset.file) clear(view);
    });
  }
})();
