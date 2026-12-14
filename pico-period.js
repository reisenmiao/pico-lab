// Chapter 15 settings use the running, unlocked sketch. No compile or reset.
(() => {
  const get = id => document.getElementById('period-' + id);
  const panel = get('panel');
  const manual = get('manual'), day = get('day'), time = get('time'), fields = get('fields');
  const slots = get('slots'), add = get('add'), apply = get('apply'), read = get('read');
  const defaults = [480, 600, 900, 1020];
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const week = 7 * 86400;
  const drafts = new Map();
  let board, timer, generation = 0, busy = false, edited = false;
  const pad = n => String(n).padStart(2, '0');
  const hhmm = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  const display = s => weekdays[Math.floor(s / 86400) % 7] + ' ' + hhmm(Math.floor(s / 60) % 1440);
  const minutes = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
  function localSeconds() {
    const d = new Date();
    return (((d.getDay() + 6) % 7 * 24 + d.getHours()) * 60 + d.getMinutes()) * 60 + d.getSeconds();
  }
  function clock() {
    return manual.hidden ? localSeconds() : day.selectedIndex * 86400 + minutes(time.value) * 60;
  }
  function schedule() {
    return [...slots.querySelectorAll('input')].map(input => minutes(input.value)).sort((a, b) => a - b);
  }
  function status(message, kind = '') {
    get('status').textContent = message;
    get('status').dataset.kind = kind;
  }
  function preview() {
    const now = clock(), times = schedule();
    const error = !Number.isFinite(now) ? 'Enter a time for the clock.'
      : times.some(Number.isNaN) ? 'Fill in each unlock time or remove the empty field.'
      : new Set(times).size !== times.length ? 'Choose a different time for each unlock.' : '';
    if (get('invalid').textContent !== error) get('invalid').textContent = error;
    get('clock').textContent = Number.isFinite(now) ? display(now) + ':' + pad(now % 60) : '—';
    const later = times.find(t => t * 60 > now % 86400);
    const target = Math.floor(now / 86400) * 86400 + (later ?? times[0] + 1440) * 60;
    get('next').textContent = error ? '—' : display(target);
    apply.disabled = busy || !navigator.serial || !!error;
    read.disabled = busy || !navigator.serial;
    add.disabled = times.length >= 8;
  }
  function changed() {
    if (navigator.serial) status('Ready to send to the unlocked ' + board + ' Pico.');
    preview();
  }
  function listTimes(values) {
    slots.replaceChildren();
    values.forEach((value, i) => {
      const row = document.createElement('div');
      const input = document.createElement('input'), remove = document.createElement('button');
      input.type = 'time';
      input.required = true;
      input.value = value;
      input.setAttribute('aria-label', 'Unlock time ' + (i + 1));
      remove.type = 'button';
      remove.textContent = '×';
      remove.disabled = values.length === 1;
      remove.setAttribute('aria-label', 'Remove unlock time ' + (i + 1));
      remove.onclick = () => {
        row.remove();
        edited = true;
        listTimes(currentValues());
        slots.children[Math.min(i, slots.children.length - 1)].firstChild.focus();
        changed();
      };
      row.append(input, remove);
      slots.append(row);
    });
  }
  const currentValues = () => [...slots.querySelectorAll('input')].map(el => el.value);
  add.onclick = () => {
    if (slots.children.length === 8) return;
    edited = true;
    listTimes([...currentValues(), '']);
    slots.lastElementChild.firstChild.focus();
    changed();
  };
  get('defaults').onclick = () => {
    edited = true;
    listTimes(defaults.map(hhmm));
    changed();
  };
  fields.oninput = event => {
    if (event.target.name === 'clock-source') {
      manual.hidden = event.target.value === 'computer';
      if (!manual.hidden && !time.value) {
        const now = localSeconds();
        day.selectedIndex = Math.floor(now / 86400);
        time.value = hhmm(Math.floor(now / 60) % 1440);
      }
    }
    if (slots.contains(event.target)) edited = true;
    changed();
  };

  function parseReply(line) {
    const errors = {
      BUSY: 'Unlock the Pico and release all buttons before applying.',
      STORAGE: 'The Pico could not save the clock or schedule. Check its LittleFS partition.',
      INVALID: 'The Pico rejected these settings. Check the times and try again.',
      TIMEOUT: 'The USB transfer timed out. Try again.'
    };
    if (line.startsWith('PL15 ERR ')) throw new Error(errors[line.slice(9)] || 'The Pico rejected the request.');
    const invalid = 'Unexpected reply. Install the latest Chapter 15 firmware and try again.';
    if (!/^PL15 OK (R2|Original) (-1|\d{1,6})( \d{1,4}){1,8}$/.test(line)) throw new Error(invalid);
    const [, , wiring, value, ...list] = line.split(' ');
    const seconds = Number(value), times = list.map(Number);
    if (seconds >= week || times.some((t, i) => t >= 1440 || (i && t <= times[i - 1]))) throw new Error(invalid);
    if (wiring !== board) throw new Error('The Pico runs ' + wiring + ' firmware. Select ' + wiring + ' wiring in Chapter 15.');
    return { seconds, times };
  }

  // Read a complete reply even if the driver splits a line across USB packets.
  async function exchange(port, write, revision) {
    if (revision !== generation) return;
    const reader = port.readable.getReader(), writer = port.writable.getWriter();
    const decoder = new TextDecoder(), encoder = new TextEncoder();
    let alarm, sent = false;
    async function request(command) {
      let text = '';
      const timeout = new Promise((_, reject) => {
        alarm = setTimeout(() => reject(new Error(sent
          ? 'No confirmation. Use Read Pico to check the saved settings.'
          : 'No reply. Check that the Pico is unlocked and has the latest Chapter 15 firmware.')), 3000);
      });
      try {
        await Promise.race([writer.write(encoder.encode(command + '\n')), timeout]);
        while (text.length < 128) {
          const { value, done } = await Promise.race([reader.read(), timeout]);
          if (done) throw new Error('Pico disconnected. Reconnect it while unlocked.');
          text += decoder.decode(value, {stream:true});
          if (text.includes('\n')) return parseReply(text.split('\n')[0].trimEnd());
        }
        throw new Error('Unexpected serial data. Select the Chapter 15 Pico.');
      } finally { clearTimeout(alarm); }
    }
    try {
      // Identify the sketch and wiring before sending any changes.
      const current = await request('PL15 GET');
      if (!write || revision !== generation) return current;
      const times = schedule();
      if (!edited && current.times.join() !== times.join()) return { ...current, review: true };
      const now = clock();
      sent = true;
      const saved = await request('PL15 SET ' + now + ' ' + times.join(' '));
      const elapsed = (saved.seconds - now + week) % week;
      if (saved.seconds < 0 || elapsed > 3 || saved.times.join() !== times.join()) {
        throw new Error('Settings did not match. Use Read Pico to check the board.');
      }
      return saved;
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
      writer.releaseLock();
    }
  }

  async function transfer(write) {
    if (!board || busy || (write ? apply : read).disabled) return;
    const revision = generation;
    busy = fields.disabled = true;
    preview();
    status(write ? 'Checking the Pico before applying…' : 'Reading the Pico…');
    try {
      const result = await window.picoConnection.withSettingsPort(port => exchange(port, write, revision));
      if (revision !== generation) return;
      listTimes(result.times.map(hhmm));
      edited = false;
      const reported = result.seconds === -1 ? 'Clock unset' : display(result.seconds) + ':' + pad(result.seconds % 60);
      if (result.review) status('Loaded a different schedule from the Pico. Review it and apply again.');
      else if (write) status('Saved on ' + board + ' · ' + reported + '. Press B4 to start a Period lock.', 'success');
      else status(board + ' · ' + reported + '. Saved unlock times loaded.', 'success');
    } catch (error) {
      if (revision !== generation) return;
      if (error.name === 'NotFoundError') status('No port selected. Choose the unlocked Pico to continue.');
      else {
        status(error instanceof DOMException ? 'Port unavailable. Check the cable and close other serial monitors.' : error.message, 'error');
        panel.querySelector('details').open = true;
      }
    } finally {
      busy = fields.disabled = false;
      if (board) preview();
    }
  }
  read.onclick = () => transfer(false);
  apply.onclick = () => transfer(true);
  // Rendering another sheet or moving a sheet must not reset an unfinished edit.
  function setSheet(visible, wiring) {
    const next = visible ? wiring : undefined;
    if (board === next) return;
    ++generation;
    clearInterval(timer);
    if (board) {
      drafts.set(board, { values: currentValues(), edited, manual: !manual.hidden,
        day: day.selectedIndex, time: time.value });
    }
    board = next;
    if (!board) return;
    const draft = drafts.get(board);
    edited = draft?.edited ?? false;
    manual.hidden = !draft?.manual;
    get(manual.hidden ? 'computer' : 'custom').checked = true;
    day.selectedIndex = draft?.day ?? 0;
    time.value = draft?.time ?? '';
    listTimes(draft?.values ?? defaults.map(hhmm));
    panel.scrollTop = 0;
    panel.querySelector('details').open = false;
    get('board').textContent = board;
    get('uf2').href = 'assets/arduino/Project_15_Timer_Phone_Lock_' + board + '.uf2?v=lock-clock-2';
    get('uf2').textContent = board + ' firmware (UF2)';
    status(navigator.serial ? 'Connect an unlocked Pico by USB. Read Pico loads its saved times.'
      : 'Use desktop Edge or Chrome with USB serial access to read or apply settings.');
    preview();
    timer = setInterval(preview, 1000);
  }
  // Preview settings even with the sheet closed, without opening a USB port.
  function settingsFor(wiring) {
    const draft = drafts.get(wiring);
    const seconds = board === wiring ? clock() : draft?.manual
      ? draft.day * 86400 + minutes(draft.time) * 60 : localSeconds();
    const times = board === wiring ? schedule()
      : draft ? draft.values.map(minutes).sort((a, b) => a - b) : [...defaults];
    if (!Number.isFinite(seconds) || times.some(Number.isNaN) || new Set(times).size !== times.length) return null;
    return { seconds, times };
  }
  window.picoPeriod = {setSheet, settingsFor};
})();
