import { encodeText } from './keyboard.js?v=s3-keys-1';

// Use the controller's single serial queue. Only the composer and its buttons
// generate keystrokes, never page-wide key events or the Code sheet editor.
export function keyboardPanel(el, run, currentBoard, preview) {
  const text = el('text'), send = el('send'), stop = el('key-stop');
  const status = el('key-status'), layout = el('layout');
  const keys = [...el('keys').querySelectorAll('button')];
  const hints = {
    OFFLINE: 'Connect the ESP32-S3 to type.',
    CHECK: 'Checking keyboard…',
    UNSUPPORTED: 'Choose Upload once to install the keyboard firmware.',
    WAIT: 'Waiting for the keyboard. If already paired, forget Pico Lab Mouse on the iPhone and pair again.',
    READY: 'Select a text field on the iPhone. Use Send text or Ctrl+Enter.'
  };
  let active = false, busy = false, connection = 'OFFLINE', batch;

  function render() {
    const disabled = busy || connection !== 'READY';
    for (const key of keys) key.disabled = disabled;
    text.readOnly = !!batch || connection === 'OFFLINE';
    layout.disabled = busy;
    send.disabled = disabled || !text.value;
    send.hidden = !!batch;
    stop.hidden = !batch;
    el('keyboard').disabled = el('mouse').disabled = busy;
  }
  function setConnection(value) {
    if (value !== connection) status.textContent = hints[value];
    connection = value;
    render();
  }
  async function poll(check) {
    const board = currentBoard();
    if (!active || !board || connection === 'UNSUPPORTED') return;
    const next = await board.keyboardStatus();
    check();
    if (board === currentBoard() && active) setConnection(next);
  }
  function select(on) {
    if (active === on || busy) return;
    active = on;
    el('mouse').setAttribute('aria-pressed', String(!on));
    el('keyboard').setAttribute('aria-pressed', String(on));
    for (const id of ['step-label', 'pointer', 'aim', 'ai']) el(id).hidden = on;
    el('layout-label').hidden = el('key-panel').hidden = !on;
    if (on && currentBoard()) {
      setConnection('CHECK');
      run(poll);
    }
  }
  el('keyboard').onclick = () => select(true);
  el('mouse').onclick = () => select(false);

  function cancel() {
    if (batch) batch.cancelled = true;
  }
  stop.onclick = cancel;
  function submit(button) {
    if (!active || busy || connection !== 'READY' || !currentBoard()) return;
    const content = text.value.normalize('NFC');
    let codes;
    try {
      codes = button ? [[0, Number(button.dataset.key)]] : encodeText(content, layout.value);
    } catch (error) {
      status.textContent = error.message;
      return;
    }
    if (!codes.length) return;
    const job = batch = {cancelled:false};
    run(async check => {
      const board = currentBoard();
      if (!board) return;
      let sent = 0;
      try {
        await poll(check);
        if (connection !== 'READY') return;
        for (const [modifier, usage] of codes) {
          if (job.cancelled || document.hidden || el('pane').hidden) break;
          if (sent % 5 === 0) status.textContent = 'Typing ' + sent + ' / ' + codes.length + '…';
          await board.key(modifier, usage);
          check();
          sent++;
          if (!job.cancelled && sent % 8 === 0 && sent < codes.length) {
            await preview();
            check();
          }
        }
        status.textContent = sent === codes.length
          ? (button ? 'Key sent.' : 'Text sent.')
          : 'Stopped after ' + sent + ' of ' + codes.length + ' keys.';
      } catch (error) {
        if (error.reconnect || batch !== job) throw error;
        setConnection('CHECK');
        status.textContent = 'Stopped after ' + sent + ' confirmed keys. Check the phone before continuing.';
      } finally {
        if (batch === job) {
          if (!button && sent) text.value = content.slice(sent);
          batch = null;
          render();
        }
      }
    });
  }
  send.onclick = () => submit();
  for (const key of keys) key.onclick = () => submit(key);
  layout.onchange = text.oninput = () => {
    status.textContent = hints[connection];
    render();
  };
  text.onkeydown = event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      if (!event.repeat) submit();
    }
  };
  return {
    cancel, poll,
    get ready() { return active && connection === 'READY'; },
    update(working) {
      busy = working;
      if (!currentBoard()) {
        cancel();
        batch = null;
        text.value = '';
        setConnection('OFFLINE');
      } else render();
    }
  };
}
