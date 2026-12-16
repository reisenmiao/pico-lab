// Chapter 15 settings use the running, unlocked sketch. No compile or reset.
(() => {
  const get = id => document.getElementById('period-' + id);
  const panel = get('panel');
  const manual = get('manual'), day = get('day'), time = get('time'), fields = get('fields');
  const apply = get('apply'), read = get('read');
  const unlocks = timeList('slots', get('add'), 'Unlock time', 1);
  const reminders = timeList('reminders', get('add-reminder'), 'Lock reminder', 0);
  const defaultUnlocks = ['08:00', '10:00', '15:00', '17:00'];
  const defaultReminders = ['09:00', '11:00', '16:00', '19:00'];
  const week = 7 * 86400;
  const drafts = new Map();
  let board, timer, generation = 0, busy = false, editing, nextTimes = [], nextReminders = [];
  const pad = n => String(n).padStart(2, '0');
  const hhmm = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  const display = s => hhmm(Math.floor(s / 60) % 1440);
  const minutes = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
  function localSeconds() {
    const d = new Date();
    return (((d.getDay() + 6) % 7 * 24 + d.getHours()) * 60 + d.getMinutes()) * 60 + d.getSeconds();
  }
  function clock() {
    return manual.hidden ? localSeconds() : day.selectedIndex * 86400 + minutes(time.value) * 60;
  }
  const sorted = values => values.map(minutes).sort((a, b) => a - b);
  function unlockError(times) {
    if (!times.length || times.length > 8) return 'Use 1–8 unlock times.';
    if (times.some(Number.isNaN)) return 'Fill in each unlock time or remove the empty field.';
    if (new Set(times).size !== times.length) return 'Choose a different time for each unlock.';
    return '';
  }
  function reminderError(alerts) {
    if (alerts.length > 8) return 'Use up to 8 lock reminders.';
    if (alerts.some(Number.isNaN)) return 'Fill in each reminder time or remove the empty field.';
    if (new Set(alerts).size !== alerts.length) return 'Choose a different time for each reminder.';
    return '';
  }
  function status(message, kind = '') {
    get('status').textContent = message;
    get('status').dataset.kind = kind;
  }
  // Clock ticks only refresh the preview. Schedule validation runs on edits.
  function displayNext(id, schedule, now, duration = 0) {
    const today = schedule.find(t => t * 60 + duration > now);
    const value = schedule.length ? hhmm(today ?? schedule[0]) : '—';
    const field = get(id), marker = get(id + '-day');
    if (field.textContent !== value) field.textContent = value;
    const hideMarker = !schedule.length || today !== undefined;
    if (marker.hidden !== hideMarker) marker.hidden = hideMarker;
  }
  function displayClock() {
    const now = clock() % 86400;
    const value = Number.isFinite(now) ? display(now) : '—';
    if (get('clock').textContent !== value) get('clock').textContent = value;
    // Keep Phone in on the current reminder while the LCD blinks.
    displayNext('phone-in', nextReminders, now, 30);
    displayNext('next', nextTimes, now);
  }
  function preview() {
    const now = clock(), times = sorted(unlocks.values()), alerts = sorted(reminders.values());
    const clockError = Number.isFinite(now) ? '' : 'Enter a time for the clock.';
    const timeError = unlockError(times), alertError = reminderError(alerts);
    const error = clockError || timeError || alertError;
    const warning = editing?.adding() ? '' : error;
    if (get('invalid').textContent !== warning) get('invalid').textContent = warning;
    nextTimes = clockError || timeError ? [] : times;
    nextReminders = clockError || alertError ? [] : alerts;
    displayClock();
    apply.disabled = busy || !navigator.serial || !!error;
    read.disabled = busy || !navigator.serial;
    get('defaults').disabled = busy;
  }
  function changed() {
    if (navigator.serial) status('Ready to send to the ' + board + ' Pico.');
    preview();
  }
  // Keep the edit flags independent so applying a reminder cannot overwrite
  // a different unlock schedule on a newly connected Pico (or vice versa).
  function timeList(id, add, label, minimum) {
    const group = get(id), page = get(id + '-page'), done = get(id + '-done');
    const addLabel = minimum ? '+ Add time' : '+ Add reminder';
    const values = () => [...group.querySelectorAll('input')].map(el => el.value);
    const list = {group, values, show, finish, edited: false, adding: () => placeholder && !placeholder.value};
    let placeholder;
    function updateControls() {
      const active = editing === list, full = group.children.length >= 8;
      group.toggleAttribute('data-editing', active);
      done.hidden = !active;
      add.disabled = active && full;
      add.hidden = active && (full || !!list.adding());
      if (minimum && group.children.length === 2) group.children[0].lastElementChild.disabled = !!list.adding();
      add.textContent = full ? 'Edit' : active ? '+ Add' : addLabel;
      add.setAttribute('aria-label', full ? 'Edit ' + label.toLowerCase() + 's' : addLabel);
      add.setAttribute('aria-pressed', String(active));
    }
    function finish() {
      if (editing !== list) return;
      editing = undefined;
      // Entering Add just to remove an existing time must not leave a blank row.
      if (placeholder && !placeholder.value) {
        const entries = values();
        entries.pop();
        show(entries, list.edited);
      } else {
        placeholder = undefined;
        updateControls();
      }
    }
    // Narrow sheets fit four times per list. Leave every input in the
    // form so changing pages never drops an edit or skips validation.
    function showPage(later) {
      const count = group.children.length;
      page.hidden = count <= 4;
      group.toggleAttribute('data-later', later);
      const range = later ? '1–4' : count === 5 ? '5' : '5–' + count;
      page.textContent = later ? '‹ ' + range : range + ' ›';
      page.setAttribute('aria-label', 'Show ' + label.toLowerCase() + ' ' + range);
      page.onclick = () => showPage(!later);
    }
    function show(entries, edited = false, focusIndex = 0) {
      placeholder = undefined;
      list.edited = edited;
      group.replaceChildren();
      entries.forEach((value, i) => {
        const row = document.createElement('div');
        const input = document.createElement('input'), remove = document.createElement('button');
        input.type = 'time';
        input.required = true;
        input.value = value;
        input.setAttribute('aria-label', label + ' ' + (i + 1));
        remove.type = 'button';
        remove.textContent = '×';
        remove.disabled = entries.length === minimum;
        remove.setAttribute('aria-label', 'Remove ' + label.toLowerCase() + ' ' + (i + 1));
        remove.onclick = () => {
          if (editing !== list) return;
          const empty = placeholder && !placeholder.value;
          const removingPlaceholder = input === placeholder;
          row.remove();
          const remaining = values();
          if (empty && !removingPlaceholder && remaining.length > minimum) remaining.pop();
          show(remaining, list.edited || !removingPlaceholder || !empty, Math.min(i, remaining.length - 1));
          changed();
          (group.children[Math.min(i, group.children.length - 1)]?.firstChild ?? add).focus();
        };
        row.append(input, remove);
        group.append(row);
      });
      showPage(focusIndex >= 4);
      updateControls();
    }
    add.onclick = () => {
      if (editing !== list) editing?.finish();
      editing = list;
      const entries = values();
      if (entries.length < 8 && !entries.includes('')) {
        show([...entries, ''], list.edited, entries.length === 4 ? 0 : entries.length);
        placeholder = group.lastElementChild.firstChild;
        placeholder.oninput = updateControls;
        placeholder.focus();
      } else done.focus();
      updateControls();
      preview();
    };
    done.onclick = () => { finish(); preview(); add.focus(); };
    return list;
  }
  fields.addEventListener('keydown', event => {
    if (event.key === 'Escape' && editing) {
      event.preventDefault();
      editing.finish();
      preview();
    }
  });
  get('defaults').onclick = () => {
    editing?.finish();
    unlocks.show(defaultUnlocks, true);
    reminders.show(defaultReminders, true);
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
    for (const list of [unlocks, reminders]) if (list.group.contains(event.target)) list.edited = true;
    changed();
  };

  function parseReply(line, command) {
    const errors = {
      BUSY: 'Unlock the Pico and release all buttons before applying.',
      STORAGE: 'The Pico could not save the clock or schedule. Check its LittleFS partition.',
      INVALID: 'The Pico rejected these settings. Check the times and try again.',
      TIMEOUT: 'The USB transfer timed out. Try again.'
    };
    // Older Chapter 15 sketches do not recognize the optional REM command.
    if (command === 'PL15 REM' && line === 'PL15 ERR INVALID') return null;
    if (line.startsWith('PL15 ERR ')) throw new Error(errors[line.slice(9)] || 'The Pico rejected the request.');
    const invalid = 'Unexpected reply. Install the latest Chapter 15 firmware and try again.';
    function parseTimes(list) {
      const values = list.map(Number);
      if (values.some((t, i) => t >= 1440 || (i && t <= values[i - 1]))) throw new Error(invalid);
      return values;
    }
    if (command === 'PL15 REM') {
      if (!/^PL15 REM( \d{1,4}){0,8}$/.test(line)) throw new Error(invalid);
      return parseTimes(line.split(' ').slice(2));
    }
    if (!/^PL15 OK (R2|Original) (-1|\d{1,6})( \d{1,4}){1,8}$/.test(line)) throw new Error(invalid);
    const [, , wiring, value, ...list] = line.split(' ');
    const seconds = Number(value), times = parseTimes(list);
    if (seconds >= week) throw new Error(invalid);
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
          if (text.includes('\n')) return parseReply(text.split('\n')[0].trimEnd(), command);
        }
        throw new Error('Unexpected serial data. Select the Chapter 15 Pico.');
      } finally { clearTimeout(alarm); }
    }
    try {
      // Identify the sketch and wiring before sending any changes.
      const current = await request('PL15 GET');
      if (revision !== generation) return;
      current.reminders = await request('PL15 REM');
      if (!write || revision !== generation) return current;
      const times = sorted(unlocks.values()), alerts = sorted(reminders.values());
      if (current.reminders === null && alerts.length) {
        throw new Error('Install the updated Chapter 15 firmware to use lock reminders. No settings were sent.');
      }
      // Only import conflicting saved times for review. An empty Pico reminder
      // list must leave the displayed reminders intact, even during unlock review.
      const reviewUnlocks = !unlocks.edited && current.times.join() !== times.join();
      const reviewReminders = !reminders.edited && current.reminders?.length > 0 &&
        current.reminders.join() !== alerts.join();
      if (reviewUnlocks || reviewReminders) {
        return { review: true, times: reviewUnlocks ? current.times : null,
          reminders: reviewReminders ? current.reminders : null };
      }
      const now = clock();
      // The slash with no following times explicitly disables all reminders.
      const setReminders = alerts.length || current.reminders?.length;
      const suffix = setReminders ? ' /' + alerts.map(t => ' ' + t).join('') : '';
      sent = true;
      const saved = await request('PL15 SET ' + now + ' ' + times.join(' ') + suffix);
      const elapsed = (saved.seconds - now + week) % week;
      if (saved.seconds < 0 || elapsed > 3 || saved.times.join() !== times.join()) {
        throw new Error('Settings did not match. Use Read Pico to check the board.');
      }
      if (revision !== generation) return;
      saved.reminders = setReminders ? await request('PL15 REM') : current.reminders;
      if (setReminders && saved.reminders?.join() !== alerts.join()) {
        throw new Error('Lock reminders did not match. Use Read Pico to check the board.');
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
    editing?.finish();
    const revision = generation;
    busy = fields.disabled = true;
    preview();
    status(write ? 'Checking the Pico before applying…' : 'Reading the Pico…');
    try {
      const result = await window.picoConnection.withSettingsPort(port => exchange(port, write, revision));
      if (revision !== generation) return;
      if (result.times) unlocks.show(result.times.map(hhmm));
      if (result.reminders) reminders.show(result.reminders.map(hhmm));
      if (result.review) {
        const loaded = result.times && result.reminders ? 'schedule' : result.times ? 'unlock times' : 'reminders';
        status('Loaded the Pico’s ' + loaded + '. Review and apply again.');
        return;
      }
      const reported = result.seconds === -1 ? 'Clock unset' : display(result.seconds);
      if (write) status('Saved on ' + board + ' · ' + reported + '. ' +
        (result.reminders?.length ? `Verified ${result.reminders.length} lock reminder${result.reminders.length === 1 ? '' : 's'}.`
          : 'Press B4 to start a Period lock.'), 'success');
      else if (result.reminders === null) status(board + ' · ' + reported + '. Unlock times loaded. Update the firmware for lock reminders.');
      else status(board + ' · ' + reported + '. Unlock times and reminders loaded.', 'success');
    } catch (error) {
      if (revision !== generation) return;
      if (error.name === 'NotFoundError') status('No port selected. Choose the unlocked Pico to continue.');
      else {
        status(error instanceof DOMException ? 'Port unavailable. Check the cable and close other serial monitors.' : error.message, 'error');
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
    editing?.finish();
    get('help').hidePopover?.();
    if (board) {
      drafts.set(board, { values: unlocks.values(), edited: unlocks.edited,
        reminders: reminders.values(), remindersEdited: reminders.edited, manual: !manual.hidden,
        day: day.selectedIndex, time: time.value });
    }
    board = next;
    if (!board) return;
    const draft = drafts.get(board);
    manual.hidden = !draft?.manual;
    get(manual.hidden ? 'computer' : 'custom').checked = true;
    day.selectedIndex = draft?.day ?? 0;
    time.value = draft?.time ?? '';
    unlocks.show(draft?.values ?? defaultUnlocks, draft?.edited);
    reminders.show(draft?.reminders ?? defaultReminders, draft?.remindersEdited);
    panel.scrollTop = 0;
    get('board').textContent = board;
    get('uf2').href = 'assets/arduino/Project_15_Timer_Phone_Lock_' + board + '.uf2?v=period-clock-5';
    get('uf2').textContent = board + ' firmware (UF2)';
    status(navigator.serial ? 'Connect an unlocked Pico by USB.'
      : 'Use desktop Edge or Chrome for USB access.');
    preview();
    timer = setInterval(() => {
      if (manual.hidden && !document.hidden) displayClock();
    }, 1000);
  }
  // Preview settings even with the sheet closed, without opening a USB port.
  function settingsFor(wiring) {
    const draft = drafts.get(wiring);
    const seconds = board === wiring ? clock() : draft?.manual
      ? draft.day * 86400 + minutes(draft.time) * 60 : localSeconds();
    const times = sorted(board === wiring ? unlocks.values() : draft?.values ?? defaultUnlocks);
    const alerts = sorted(board === wiring ? reminders.values() : draft?.reminders ?? defaultReminders);
    if (!Number.isFinite(seconds) || unlockError(times) || reminderError(alerts)) return null;
    return { seconds, times, reminders: alerts };
  }
  window.picoPeriod = {setSheet, settingsFor};
})();
