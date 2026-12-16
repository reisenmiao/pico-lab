// Chapter 15 runs its bundled sketch in a virtual board with its own clock and flash.
(() => {
  const get = name => document.getElementById('sim-' + name);
  const keys = [...get('keys').children], programs = [...get('programs').children];
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = get('lcd'), sessions = new Map();
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const pad = n => String(n).padStart(2, '0');
  const time = minutes => pad(Math.floor(minutes / 60) % 24) + ':' + pad(minutes % 60);
  const clockLabel = s => s < 0 ? 'Clock unset' : days[Math.floor(s / 86400)] + ' ' + time(Math.floor(s / 60)) + ':' + pad(s % 60);
  const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
  let wiring, session, engine, timer, pressed, revision = 0;
  let previousState, activeUntil = 0;

  async function loadEngine() {
    const [{createSimulator}, response] = await Promise.all([
      import('./simulator/engine.js?v=period-defaults-2'),
      fetch('simulator/lock.wasm?v=period-defaults-2')
    ]);
    if (!response.ok) throw new Error('Simulator download failed (' + response.status + ')');
    const module = await WebAssembly.compile(await response.arrayBuffer());
    return () => ({ sim: createSimulator(module), last: performance.now(), message: '' });
  }

  function tick() {
    if (!session) return;
    const elapsed = Math.floor(performance.now() - session.last);
    if (elapsed > 0) {
      session.sim.advance(elapsed);
      session.last += elapsed;
    }
  }

  function refresh() {
    tick();
    draw(false);
  }

  function draw(interaction = true) {
    clearTimeout(timer);
    const {sim, message} = session;
    if (interaction) activeUntil = sim.now() + 2050;
    if (document.hidden) return;
    const reminding = !!sim.reminding();
    const seconds = sim.clock();
    const phase = sim.phase(), program = sim.program(), awake = sim.screen(), test = !!sim.test();
    // Keep the 50 ms cadence for gestures, short notices and backlight pulses.
    // After that, wake at countdown and Period clock boundaries. A static
    // screen with no clock needs no timer until the next interaction.
    if (pressed || reminding || sim.now() < activeUntil) {
      timer = setTimeout(refresh, 50);
    } else {
      const deadline = sim.untilConfirm() || sim.untilRelease() || sim.untilReminder();
      let delay = deadline ? deadline % 1000 || 1000 : Infinity;
      // Outside Period the clock need not be aligned with the countdown.
      if (seconds >= 0 && (!deadline || program !== 2 || phase === 1)) delay = Math.min(delay, 250);
      if (Number.isFinite(delay)) timer = setTimeout(refresh, delay);
    }
    const memory = sim.memory.buffer;
    const cells = new Uint8Array(memory, sim.rows(), 32);
    const glyphs = new Uint8Array(memory, sim.glyphs(), 64);
    const cursor = sim.cursor();
    const lit = !!sim.backlight() || (reminding && reduceMotion.matches);
    window.drawPicoLCD(canvas, cells, glyphs, cursor < 0 ? -1 : 16 + cursor, lit);
    const clock = clockLabel(seconds);
    text(get('clock'), clock);
    const lcd = awake ? String.fromCharCode(...cells).replace(/[\x00-\x07]/g, ' ').replace(/ +/g, ' ').trim() : 'Screen asleep';
    if (canvas.getAttribute('aria-label') !== lcd) canvas.setAttribute('aria-label', lcd);

    const showReminder = phase === 0 && program === 2 && sim.untilReminder() > 0;
    const state = [phase, program, awake, test, reminding, showReminder, sim.recovered(), sim.field(), message, !!pressed].join('|');
    if (state === previousState) return;
    previousState = state;
    const locked = phase === 2, open = phase === 0;
    const latch = get('latch');
    latch.dataset.phase = phase;
    latch.classList.toggle('is-reminder', reminding);
    text(latch, reminding ? 'Lock phone now' : ['Unlocked · 0°', 'Locking…', 'Locked · 90°', 'Storage error'][phase]);
    get('minus').setAttribute('d', locked ? 'M15 3a9 9 0 1 0 6 13A9 9 0 0 1 15 3Z' : 'M4 12h16');
    get('lock').setAttribute('d', locked ? 'M7 10V7a5 5 0 0 1 10 0v3' : 'M7 10V7a5 5 0 0 1 10 0');
    const labels = ['Select', 'Increase', locked ? 'Sleep' : 'Decrease',
      locked ? (test ? 'Tap ×3' : 'Locked') : program === 1 ? 'Save' : 'Start'];
    if (reminding) {
      labels.fill('Dismiss', 0, 3);
    } else if (program === 2) {
      labels[1] = '—';
      if (!locked) labels[2] = '—';
      if (locked) labels[0] = '—';
    }
    keys.forEach((key, i) => {
      const label = !awake ? 'Wake' : phase === 1 ? 'Cancel' : labels[i];
      text(key.querySelector('b'), label);
      key.setAttribute('aria-label', 'B' + (i + 1) + ' ' + (label === '—' ? 'Inactive' : label));
    });
    programs.forEach((btn, i) => {
      btn.disabled = !open || !!pressed || reminding;
      btn.setAttribute('aria-pressed', String(i === program));
    });
    get('test').setAttribute('aria-pressed', String(test));
    get('test').disabled = !open || !!pressed || reminding;
    get('import').disabled = !open || !!pressed;
    get('five').disabled = get('minute').disabled = !!pressed;
    get('reminder').hidden = !showReminder;
    get('reminder').disabled = !!pressed || reminding;
    get('unlock').hidden = showReminder;
    get('unlock').disabled = !!pressed || !(phase === 1 || locked);
    get('recovery').hidden = !sim.recovered();
    let hint;
    if (reminding) hint = 'Press B4 to lock until the next unlock time. Press B1, B2 or B3 to dismiss the reminder.';
    else if (!awake) hint = 'Tap any button to wake the display. The first tap only wakes it.';
    else if (phase === 1) hint = 'Tap any button to cancel, or advance 5 seconds to lock.';
    else if (locked) hint = (program === 0 ? 'B1 selects the unit. B2 adds time. ' : '') +
      'B3 puts the LCD to sleep.' + (test ? ' Tap B4 three times to unlock early.' : '');
    else if (program === 0) hint = ['Minutes', 'Hours', 'Days'][sim.field()] +
      ' selected. B1 changes units. Adjust with B2 and B3, then press B4 to start.';
    else if (program === 1) hint = ['Weekday', 'Hour', 'Minute'][sim.field()] +
      ' selected. Change fields with B1 and adjust with B2 and B3. B4 saves and selects Period.';
    else if (seconds < 0) hint = 'Use controller settings below or press B4 to set the clock on the virtual Pico.';
    else hint = 'Daily unlocks · ' + Array.from({length: sim.slotCount()}, (_, i) => time(sim.slot(i))).join(' · ') +
      (sim.recovered() ? '' : '. Press B4 to lock until the next time.');
    if (showReminder && !reminding) {
      const next = seconds + Math.ceil(sim.untilReminder() / 1000);
      hint = 'Next reminder at ' + time(Math.floor(next / 60)) + '. ' + hint;
    }
    text(get('hint'), hint);
    text(get('status'), message || 'Copy the clock and daily times from Pico Controller. Only the simulator changes.');
  }

  // The actual sketch debounces both edges, including when a click is very short.
  function buttonEdge(id, down) {
    const {sim} = session;
    const before = sim.now();
    sim.button(id, down);
    // The virtual board has already spent this time debouncing the edge.
    session.last += sim.now() - before;
  }
  function press(id, owner) {
    if (!session || pressed) return;
    tick();
    pressed = { id, owner };
    keys[id - 1].classList.add('is-down');
    session.message = '';
    buttonEdge(id, 1);
    draw();
  }
  function release(owner) {
    if (!pressed || (owner !== undefined && owner !== pressed.owner)) return;
    tick();
    keys[pressed.id - 1].classList.remove('is-down');
    buttonEdge(pressed.id, 0);
    pressed = null;
    draw();
  }
  keys.forEach((button, i) => {
    button.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary || pressed) return;
      button.setPointerCapture(event.pointerId);
      press(i + 1, event.pointerId);
    };
    button.onpointerup = button.onpointercancel = button.onlostpointercapture = e => release(e.pointerId);
    button.onkeydown = e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      if (!e.repeat) press(i + 1, button);
    };
    button.onkeyup = e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      release(button);
    };
    button.onblur = () => release(button);
    button.onclick = e => {
      // Screen readers can dispatch click without a key or pointer sequence.
      if (e.detail === 0 && !pressed) act(sim => sim.tap(i + 1, 80));
    };
    button.oncontextmenu = e => e.preventDefault();
  });
  window.addEventListener('blur', () => release());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(timer);
      release();
    } else if (session) {
      // The firmware visits missed deadlines as it catches up on elapsed time.
      previousState = null;
      refresh();
    }
  });

  function act(action) {
    if (!session || pressed) return;
    tick();
    session.message = '';
    action(session.sim);
    previousState = null;
    draw();
  }
  // Program shortcuts go through the firmware's normal B1 gesture handling.
  programs.forEach((button, i) => {
    button.onclick = () => act(sim => {
      if (sim.phase() !== 0 || sim.program() === i) return;
      sim.advance(405);
      for (let n = 0; n < 2 && sim.program() !== i; n++) {
        sim.tap(1, 80);
        sim.tap(1, 80);
      }
    });
  });
  get('test').onclick = () => act(sim => sim.tap(1, 2050));
  get('five').onclick = () => act(sim => sim.advance(5000));
  get('minute').onclick = () => act(sim => sim.advance(60000));
  get('reminder').onclick = () => act(sim => {
    if (sim.phase() !== 0 || sim.program() !== 2 || sim.reminding()) return;
    sim.advance(sim.untilReminder());
    get('panel').scrollTop = 0;
  });
  get('unlock').onclick = () => act(sim => sim.advance(sim.untilRelease()));
  get('import').onclick = () => act(sim => {
    const settings = window.picoPeriod.settingsFor(wiring);
    if (!settings || !sim.applySchedule(settings)) {
      session.message = 'Check Pico Controller for an empty clock, missing times or duplicate unlock times.';
      return;
    }
    session.message = settings.reminders.length
      ? 'Schedule copied. Choose To reminder to preview the next alert.'
      : 'Clock and schedule copied to the simulator. Press B4 to try Period.';
  });
  get('restart').onclick = () => act(sim => {
    sim.reboot();
    session.message = 'Virtual Pico restarted from its last save. Your physical Pico is unchanged.';
  });
  get('reset').onclick = async () => {
    const create = await engine;
    if (!session || pressed) return;
    sessions.set(wiring, session = create());
    get('body').querySelector('details').open = false;
    get('panel').scrollTop = 0;
    previousState = null;
    draw();
  };

  async function setSheet(visible, board, retry = false) {
    const next = visible ? board : undefined;
    if (wiring === next && !retry) return;
    const version = ++revision;
    release();
    clearTimeout(timer);
    wiring = next;
    session = previousState = null;
    if (!wiring) return;
    text(get('board'), wiring);
    get('body').hidden = get('retry').hidden = get('restart').disabled = true;
    get('loading').hidden = false;
    text(get('loading'), 'Loading the virtual Pico…');
    try {
      const create = await (engine ??= loadEngine());
      if (revision !== version) return;
      if (!sessions.has(wiring)) sessions.set(wiring, create());
      session = sessions.get(wiring);
      tick();
      draw();
      get('body').hidden = get('restart').disabled = false;
      get('loading').hidden = true;
    } catch (error) {
      if (revision !== version) return;
      console.error(error);
      clearTimeout(timer);
      session = null;
      engine = null;
      text(get('loading'), 'The simulator could not start. Check your connection and WebAssembly support.');
      get('retry').hidden = false;
    }
  }
  get('retry').onclick = () => setSheet(true, wiring, true);
  window.picoSimulator = { setSheet };
})();
