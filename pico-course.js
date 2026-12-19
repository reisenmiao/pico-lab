(() => {
  const get = id => document.getElementById(id);
  const track = get('track'), lesson = get('lesson'), material = get('material');
  const readingPositionKey = 'pico-course:reading-position';
  const sheet = get('sheet'), nav = document.querySelector('nav');
  const examplePane = get('example-pane'), guidePane = get('guide-pane');
  const guidePrevious = get('guide-prev'), guideNext = get('guide-next');
  const exampleButton = get('show-example');
  const exampleControl = get('example-control'), guideControl = get('guide-control');
  const exampleGrip = exampleControl.querySelector('.view-grip');
  const circuitPane = get('circuit-pane'), circuitControl = get('circuit-control');
  const circuitImage = get('circuit-image');
  const viewButtons = exampleControl.parentElement;
  const schematicControl = get('schematic-control'), schematicPane = get('schematic-pane');
  const simulatorControl = get('simulator-control'), simulatorPane = get('simulator-pane');
  const practiceControl = get('practice-control'), practicePane = get('practice-pane');
  const espControl = get('esp-control'), espPane = get('esp-pane');
  const espProgram = get('esp-program');
  const cameraOnly = () => !espControl.hidden && espProgram.dataset.program === 'camera';
  const targets = get('practice-targets');
  let hits = 0;
  function showHit(button) {
    for (const shape of targets.children) shape.classList.toggle('last-hit', shape === button);
    get('practice-last').textContent = button ? button.dataset.shape : '—';
    hits = button ? hits + 1 : 0;
    get('practice-count').textContent = hits;
  }
  for (const button of targets.children) button.onclick = () => showHit(button);
  get('practice-reset').onclick = () => showHit(null);
  const periodControl = get('period-control'), periodPane = get('period-pane');
  const sweepControl = get('sweep-control');
  const wiringPanel = get('timer-wiring');
  const timerVersion = 'period-clock-5';
  const timerAsset = path => wiring ? path + '?v=period-clock-5' : path;
  const wiringKey = 'pico-course:timer-wiring';
  const wiringProfiles = {
    r2: {
      label: 'R2', buttons: 'GP12–GP15', sda: 'GP16', scl: 'GP17', servo: 'GP18',
      circuit: 'project-15-r2-breadboard.svg',
      schematic: 'project-15-r2-schematic.svg'
    },
    original: {
      label: 'Original', buttons: 'GP2–GP5', sda: 'GP0', scl: 'GP1', servo: 'GP16',
      guide: 'Project_15_Timer_Phone_Lock_Original.pdf', preview: 'p119-original.webp',
      circuit: 'arduino-timer-lock.webp',
      schematic: 'project-15-original-schematic.svg'
    }
  };
  let wiringId = 'r2', wiring;
  try { if (localStorage.getItem(wiringKey) === 'original') wiringId = 'original'; } catch {}
  function showWiring() {
    wiring = track.value === 'arduino' && chapter === 15 ? wiringProfiles[wiringId] : undefined;
    wiringPanel.hidden = simulatorControl.hidden = periodControl.hidden = schematicControl.hidden = !wiring;
    get('lock-usb-note').hidden = !wiring;
    if (!wiring) return;
    for (const input of wiringPanel.querySelectorAll('input')) input.checked = input.value === wiringId;
    get('button-pins').textContent = wiring.buttons;
    get('lcd-pins').textContent = wiring.sda + '/' + wiring.scl;
    get('servo-pin').textContent = wiring.servo;
    get('schematic-title').textContent = 'Timer phone lock · ' + wiring.label;
    get('schematic-image').alt = wiring.label + ' wiring. Pico ' + wiring.buttons +
      ' connect to B1 through B4, SDA to ' + wiring.sda + ', SCL to ' + wiring.scl +
      ' and the SG90 signal to ' + wiring.servo + '. LCD and servo share USB VBUS and ground.';
  }
  wiringPanel.onchange = event => {
    if (!wiring || !event.target.checked) return;
    wiringId = event.target.value;
    try { localStorage.setItem(wiringKey, wiringId); } catch { /* Keep this session's selection. */ }
    showPage(page, true);
  };
  function cloneCodePane(prefix, label) {
    const pane = examplePane.cloneNode(true);
    pane.id = prefix + '-pane';
    pane.setAttribute('aria-label', label);
    for (const node of pane.querySelectorAll('[id]')) node.id = prefix + '-' + node.id;
    for (const node of pane.querySelectorAll('[aria-controls]')) {
      node.setAttribute('aria-controls', prefix + '-' + node.getAttribute('aria-controls'));
    }
    examplePane.after(pane);
    return pane;
  }
  const sweepPane = cloneCodePane('sweep', 'SG90 sweep code');
  const originalName = document.createElement('span');
  originalName.className = 'sheet-name';
  originalName.textContent = 'Potentiometer';
  originalName.hidden = true;
  const sweepName = originalName.cloneNode();
  sweepName.hidden = false;
  sweepName.textContent = 'SG90 sweep';
  get('sketch-tools').prepend(originalName);
  get('sweep-sketch-tools').prepend(sweepName);
  const viewControls = [exampleControl, guideControl, circuitControl, sweepControl, schematicControl, periodControl, simulatorControl, practiceControl, espControl];
  const paneFor = control => get(control.firstElementChild.getAttribute('aria-controls'));
  const viewer = examplePane.parentElement;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const papers = viewControls.map(control => paneFor(control).firstElementChild);
  // Move the live sheet into a modal inside its own pane. The saved layout,
  // editor, USB session and controller form all stay in place.
  const focusView = get('sheet-focus');
  const focusImage = get('focus-image');
  function movePaper(paper, parent) {
    if (parent.moveBefore) parent.moveBefore(paper, null);
    else parent.append(paper);
  }
  function enlarge(paper, name) {
    if (focusView.open) return;
    paper.getAnimations().forEach(motion => motion.cancel());
    const pane = paper.parentElement;
    const image = paper.querySelector('.diagram:not([hidden]) img');
    focusImage.hidden = !image;
    if (image) focusImage.href = image.src;
    get('focus-title').textContent = name;
    pane.append(focusView);
    focusView.showModal();
    movePaper(paper, focusView);
    focusView.onclose = () => {
      movePaper(paper, pane);
      document.body.append(focusView);
    };
  }
  get('focus-restore').onclick = () => focusView.close();
  papers.forEach((paper, i) => {
    const toggle = viewControls[i].firstElementChild;
    const expand = document.createElement('button');
    expand.type = 'button';
    expand.className = 'expand-sheet';
    expand.title = 'Enlarge sheet (or double-click the sheet)';
    expand.setAttribute('aria-haspopup', 'dialog');
    expand.setAttribute('aria-label', 'Enlarge ' + toggle.textContent + ' sheet');
    expand.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5"/></svg>';
    expand.onclick = () => enlarge(paper, toggle.textContent);
    paper.append(expand);
    paper.addEventListener('dblclick', event => {
      if (event.target.closest('button, a, input, textarea, select, label, summary, canvas, [contenteditable]')) return;
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      if (focusView.open) focusView.close();
      else enlarge(paper, toggle.textContent);
    });
  });
  sheet.addEventListener('load', () => {
    if (!guidePane.hidden) viewer.style.setProperty('--sheet-ratio', sheet.naturalWidth / sheet.naturalHeight);
    if (!guidePane.hidden) turnPage(sheet, guideDirection);
  });
  const names = ['Hello, LED!', 'Button-controlled LED', 'LED brightness with PWM', 'RGB LED', 'Custom buzzer tones', 'Analog input', 'Servo control with a potentiometer', 'Light-sensitive LED', 'Thermometer', 'LCD temperature display', 'Intruder alarm', 'RGB LED strip'];
  const piper = [names[0], names[1], 'Tilt switch and LED', names[10], names[7], 'Servo', names[11]];
  let data, base, labels, page, chapter, chapterFiles, examples, sweepExample;
  let installedSource = '', runtimePresent = false;
  try { installedSource = sessionStorage.getItem('pico-course:installed-sketch') || ''; } catch {}
  if (installedSource === 'Project_16_Gearmotor_Test.ino') installedSource = 'Project_17_Gearmotor_Test.ino';
  function updateRunningChapter() {
    const running = runtimePresent && track.value === 'arduino' && installedSource
      ? Object.keys(data.examples).find(key => data.examples[key].some(file => file.file === installedSource))
      : undefined;
    for (const button of nav.children) {
      button.classList.toggle('running-chapter', button.value === running);
    }
    get('chapter-number')?.classList.toggle('running-chapter', String(chapter) === running);
  }
  window.addEventListener('pico-firmware-sent', event => {
    installedSource = event.detail?.source || '';
    runtimePresent = false;
    try { sessionStorage.setItem('pico-course:installed-sketch', installedSource); } catch {}
    updateRunningChapter();
  });
  window.addEventListener('pico-presence', ({ detail }) => {
    const present = detail.present && !detail.bootsel;
    if (present === runtimePresent) return;
    runtimePresent = present;
    updateRunningChapter();
  });
  // Keep the camera workspace independent of the Pico sheets and their saved order.
  const courseLayout = 'pico-course:sheet-layout', cameraLayout = courseLayout + ':camera';
  const cameraViews = {pdf: guideControl, circuit: circuitControl, code: exampleControl, controller: espControl, practice: practiceControl};
  const defaultCameraViews = () => matchMedia('(max-width:800px)').matches
    ? [espControl] : [exampleControl, espControl];
  let layoutKey, cameraRequest;
  const openSheets = new Set();
  function saveLayout() {
    const sheets = [...viewButtons.children].map(control => ({ id: control.id, open: openSheets.has(control) }));
    try { localStorage.setItem(layoutKey, JSON.stringify(sheets)); } catch { /* Keep the layout for this session. */ }
  }
  function restoreLayout(camera = false, key = courseLayout) {
    layoutKey = key;
    let order = camera ? Object.values(cameraViews) : [guideControl, exampleControl, circuitControl];
    openSheets.clear();
    for (const control of camera ? defaultCameraViews() : [guideControl, exampleControl]) openSheets.add(control);
    try {
      const saved = JSON.parse(localStorage.getItem(layoutKey));
      const sheets = Array.isArray(saved) ? saved.filter(sheet => sheet?.id !== 'test-control') : [];
      // Preserve the positions and open state of the two replaced sheets.
      for (const sheet of sheets) {
        if (sheet?.id === 'pcb-control') sheet.id = schematicControl.id;
        if (sheet?.id === 'model-control') sheet.id = periodControl.id;
      }
      // Older layouts could have only the separate Test code sheet open.
      if (sheets.length && saved.some(sheet => sheet?.id === 'test-control' && sheet.open)) {
        const code = sheets.find(sheet => sheet?.id === exampleControl.id);
        if (code) code.open = true;
      }
      if ([guideControl, exampleControl, circuitControl].every(control => sheets.some(sheet => sheet?.id === control.id)) &&
          sheets.every(sheet => sheet && typeof sheet.open === 'boolean' && viewControls.some(control => control.id === sheet.id)) &&
          new Set(sheets.map(sheet => sheet.id)).size === sheets.length && sheets.some(sheet => sheet.open)) {
        order = sheets.map(sheet => get(sheet.id));
        openSheets.clear();
        sheets.forEach((sheet, i) => { if (sheet.open) openSheets.add(order[i]); });
      }
    } catch { /* Use the default layout when storage is unavailable. */ }
    if (camera && cameraRequest) {
      openSheets.clear();
      for (const control of cameraRequest) openSheets.add(control);
      cameraRequest = undefined;
    }
    for (const control of viewControls) if (!order.includes(control)) order.push(control);
    viewButtons.append(...order);
    viewer.append(...order.map(paneFor));
  }
  // Figures follow each track's guide, including its setup pinout at index zero.
  const circuits = {
    arduino: ['pinout', 'arduino-led', 'arduino-button-led', 'arduino-pwm-led', 'arduino-rgb-led', 'arduino-buzzer', 'arduino-analog-input', 'arduino-servo-potentiometer', 'arduino-light-sensor', 'arduino-thermometer', 'arduino-lcd-temperature', 'arduino-intruder-alarm', 'arduino-led-strip', 'arduino-servo-lcd', null, 'arduino-timer-lock', 'arduino-battery-power', 'arduino-gearmotor', 'esp32-s3-camera-usb', 'esp32-s3-camera-usb'],
    python: ['pinout', 'pinout', 'arduino-button-led', 'arduino-led', 'arduino-rgb-led', 'arduino-buzzer', 'arduino-analog-input', 'arduino-servo-potentiometer', 'arduino-light-sensor', 'arduino-thermometer', 'arduino-lcd-temperature', 'arduino-intruder-alarm', 'python-led-strip'],
    piper: ['pinout', 'arduino-led', 'piper-button-led', 'piper-tilt-led', 'piper-intruder-alarm', 'arduino-light-sensor', 'piper-servo', 'piper-led-strip']
  };
  const kitManifest = {"arduino": {"1": [["Project_1_Hello_LED.ino", "Project_1_Hello_LED.ino"]], "10": [["Project_10_LCD1602_Show_Temperature.ino", "Project_10_LCD1602_Show_Temperature.ino"]], "11": [["Project_11_Intruder_Alarm.ino", "Project_11_Intruder_Alarm.ino"]], "12": [["Project_12_RGB_LED_Strip.ino", "Project_12_RGB_LED_Strip.ino"]], "2": [["Project_2_Button_Control_LED.ino", "Project_2_Button_Control_LED.ino"]], "3": [["Project_3_PWM_Control_LED.ino", "Project_3_PWM_Control_LED.ino"]], "4": [["Project_4_RGB_LED.ino", "Project_4_RGB_LED.ino"]], "5": [["Project_5_Custom_Tone.ino", "Project_5_Custom_Tone.ino"]], "6": [["Project_6_Analog_Input.ino", "Project_6_Analog_Input.ino"]], "7": [["Project_7_Potentiometer_Control_Servo.ino", "Project_7_Potentiometer_Control_Servo.ino"]], "8": [["Project_8_Photoresistor_Control_LED.ino", "Project_8_Photoresistor_Control_LED.ino"]], "9": [["Project_9_Thermometer.ino", "Project_9_Thermometer.ino"]]}, "python": {"1": [["Hello_Led.py", "Hello_Led.py"]], "10": [["LCD1602.py", "LCD1602.py"], ["LCD1602_Show_Temperature.py", "LCD1602_Show_Temperature.py"]], "11": [["Intruder_Alarm.py", "Intruder_Alarm.py"]], "12": [["RGB LED Strip.py", "RGB_LED_Strip.py"], ["ws2812.py", "ws2812.py"]], "2": [["Button_Control_LED.py", "Button_Control_LED.py"]], "3": [["PWM_Control_LED.py", "PWM_Control_LED.py"]], "4": [["RGB_LED.py", "RGB_LED.py"]], "5": [["Buzzer_Tone.py", "Buzzer_Tone.py"]], "6": [["Analog_Input.py", "Analog_Input.py"]], "7": [["Potentiometer Control Servo.py", "Potentiometer_Control_Servo.py"]], "8": [["Photoresistor_Control_LED.py", "Photoresistor_Control_LED.py"]], "9": [["Thermometer.py", "Thermometer.py"]]}, "piper": {"1": [["Hello LED.png", "Hello_LED.png"]], "2": [["Button_Control_LED.png", "Button_Control_LED.png"]], "3": [["Tilt_Switch_Control_LED.png", "Tilt_Switch_Control_LED.png"]], "4": [["Intruder_Alarm.png", "Intruder_Alarm.png"]], "5": [["Photoresistor_Control_LED.png", "Photoresistor_Control_LED.png"]], "6": [["Servo.png", "Servo.png"]], "7": [["RGB_LED_Strip.png", "RGB_LED_Strip.png"]]}};
  const manualNames = {"arduino": "Arduino IDE--Raspberry Pi Pico Starter Kit.pdf", "python": "MicroPython--Raspberry Pi Pico Starter Kit.pdf", "piper": "Piper Make--Raspberry Pi Pico Starter Kit.pdf"};
  const manuals = {};
  const fileUrls = {};
  const assetsForTrack = Object.fromEntries(Object.entries(window.picoCatalog).map(([key, value]) =>
    [key, Object.fromEntries(Object.entries(value.examples).map(([chapter, files]) => [chapter, [...files]]))]));
  const isKitLesson = () => track.value !== 'arduino' || chapter < 13;
  const askForKit = () => get('kit-picker').click();
  get('kit-open').onclick = askForKit;
  get('kit-picker').onchange = async event => {
    const files = new Map(Array.from(event.target.files, file => [file.name.toLowerCase(), file]));
    const status = get('kit-status');
    if (!Object.values(manualNames).some(name => files.has(name.toLowerCase()))) {
      status.textContent = 'No kit manual found. Extract the inner ZIP and choose the kit folder again.';
      return;
    }
    const input = event.target;
    input.disabled = true;
    try {
      for (const [key, name] of Object.entries(manualNames)) {
        const manual = files.get(name.toLowerCase());
        if (!manual) continue;
        if (manuals[key]) URL.revokeObjectURL(manuals[key]);
        manuals[key] = URL.createObjectURL(manual);
        for (const [ch, entries] of Object.entries(kitManifest[key])) {
          const available = [...assetsForTrack[key][ch]];
          for (const [label, filename] of entries) {
            const file = files.get(label.toLowerCase());
            if (!file) continue;
            const slot = key + '/' + filename;
            if (fileUrls[slot]) URL.revokeObjectURL(fileUrls[slot]);
            fileUrls[slot] = URL.createObjectURL(file);
            const entry = {name:label, file:filename};
            if (key !== 'piper') entry.code = await file.text();
            available.push(entry);
          }
          window.picoCatalog[key].examples[ch] = available;
        }
      }
      status.textContent = 'Kit opened for this tab.';
      showPage(page, true);
      if (get('files-panel').open) get('files-panel').close();
    } catch { status.textContent = 'The kit could not be read. Choose the extracted folder again.'; }
    finally { input.disabled = false; input.value = ''; }
  };
  function setFrame(id, url) {
    const frame = get(id);
    frame.hidden = !url;
    if (!url) { if (frame.hasAttribute('src')) frame.removeAttribute('src'); }
    else if (frame.getAttribute('src') !== url) frame.src = url;
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', e => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
    });
  }

  function showCircuitFigure() {
    const kit = isKitLesson();
    const manual = manuals[track.value];
    const wiringPage = data.wiringPages[chapter] || data.starts[chapter-1] || 1;
    const original = get('circuit-original');
    original.hidden = kit;
    setFrame('kit-wiring', kit && manual ? manual + '#page=' + wiringPage + '&view=Fit' : '');
    if (kit) {
      get('circuit-label').textContent = 'Circuit';
      get('circuit-title').textContent = labels[chapter];
      const note = get('circuit-note');
      note.hidden = !!manual;
      note.replaceChildren('Open the kit folder to see the wiring in the lesson manual. ');
      const button = document.createElement('button');
      button.textContent = 'Open kit folder'; button.onclick = askForKit; note.append(button);
      circuitImage.dataset.lesson = '';
      return;
    }
    const figure = circuits[track.value][chapter];
    const s3 = figure === 'esp32-s3-camera-usb';
    const src = s3 ? 'assets/circuits/esp32-s3-camera-usb.svg?v=s3-screen-1'
      : wiring ? timerAsset('assets/circuits/' + wiring.circuit)
      : figure === 'arduino-gearmotor' ? 'assets/circuits/arduino-gearmotor-breadboard.svg?v=charger'
      : figure === 'arduino-battery-power'
      ? 'assets/circuits/arduino-battery-breadboard.svg?v=voltage'
      : 'assets/circuits/' + figure + '.webp';
    const figureId = track.value + chapter + (s3 ? espProgram.dataset.program : '');
    if (circuitImage.getAttribute('src') === src && circuitImage.dataset.lesson === figureId) return;
    circuitImage.dataset.lesson = figureId;
    circuitImage.src = src;
    const subject = s3 ? 'ESP32-S3-CAM N16R8 + OV5640' : chapter ? labels[chapter] : 'Raspberry Pi Pico pinout';
    const description = s3
      ? 'Photo of the diymore ESP32-S3-CAM N16R8 with OV5640. Lens facing you, USB ports at the bottom. Connect to OTG on the left, under RST. Leave TTL on the right empty.'
      : wiring
      ? `${wiring.label} breadboard with Pico USB left. B1–B4 use ${wiring.buttons}. LCD SDA uses ${wiring.sda} and SCL uses ${wiring.scl}. SG90 signal uses ${wiring.servo}.`
      : figure === 'arduino-gearmotor'
      ? 'Pico H1–H20 and C1–C20. Driver F27–F33 and E27–E33, grounds on the left. GP6 to B32, GP7 to B31, 3V3 to A28, GND to J27. Link A27–A33. Motor to J32 and J31. Charger 4.5V to J55, H55 to I28 (VIN). Diode I55 to I59, band at I59; J59 to J2 (VSYS). Charger minus to J3, I3 to J27.'
      : figure === 'arduino-battery-power'
      ? 'Pico USB left, charger at J45–J52. Load to J55, diode I55 to I59 (band), J59 to J2 (VSYS), charger minus to J3 (GND). Two 10 kΩ resistors: H50 to H43 and F43 to F49. Wire I43 to I10 for GP26 (pin 31).'
      : figure === 'pinout' ? 'Pico GPIO pinout' : subject + ' breadboard wiring';
    circuitImage.alt = description;
    get('circuit-label').textContent = chapter ? 'Circuit / Project ' + String(chapter).padStart(2, '0') : 'Circuit / Setup';
    get('circuit-title').textContent = wiring ? 'Timer phone lock · ' + wiring.label + ' wiring' : subject;
    let note = '';
    if (s3 && cameraOnly()) {
      note = 'For the diymore ESP32-S3-CAM N16R8 with OV5640, connect one USB-C data cable to the left OTG port below RST. Leave TTL empty. Select Espressif USB JTAG/serial, then choose Upload to replace the board program. After reset, open Live video and select Pico Lab OV5640. To upload again, pause video, hold BOOT, tap RST and release BOOT.';
    } else if (s3) {
      note = 'Connect one USB-C data cable to the left OTG port below RST. Leave TTL empty. Choose Connect ESP32, select Espressif USB JTAG/serial and choose Upload. Keep the same cable connected for live video. Pair Pico Lab Mouse in iPhone AssistiveTouch for both mouse and keyboard.';
    } else if (wiring) {
      note = 'Use the ' + wiring.label + ' firmware. Open the Pico Controller sheet to set the clock and daily unlock times over USB. While unlocked, double-tap B1 to cycle through Normal, Set time and Period. Hold B1 for 2 seconds to toggle Test. Tap B1 to select a field and B2/B3 to adjust it. B4 saves the clock or starts a lock. While locked, B2 adds time in Normal and B3 puts the LCD to sleep. Press any button to wake it. In Test, tap B4 three times to unlock early.';
    } else if (figure === 'arduino-gearmotor') {
      note = 'Double-click the wiring diagram to enlarge it. Mount the driver component-side up with its GND pair in column 27. Power the Adafruit 6092 by USB-C. Its 4.5V terminal feeds both VIN and the diode to Pico VSYS. Leave the LiPo disconnected. With the two motor tabs facing you, connect the left tab to J32 (AOUT1) and the right to J31 (AOUT2). Swapping the wires reverses rotation. Leave the shaft clear for the half-second test.';
    } else if (figure === 'arduino-battery-power') {
      note = 'Unplug the battery and both USB cables before wiring. Hole numbers assume the Pico starts in column 1 and the charger header in J45. For an off-board charger, wire its BAT and G pads to columns 50 and 49 on the F–J side. Keep the servo and LCD 5 V rail separate. The second guide page explains the console reading.';
    } else if (track.value === 'python' && chapter === 1) {
      note = 'The sketch drives the onboard LED on GP25. Connect the Pico by USB.';
    }
    get('circuit-note').textContent = note;
    get('circuit-note').hidden = !note;
    turnPage(circuitImage, 1);
  }
  let guideDirection = 1;
  const slide = { duration: 440, easing: 'cubic-bezier(.22,.8,.24,1)' };
  function setLayers(panes) {
    for (const pane of viewControls.map(paneFor)) pane.style.zIndex = '1';
    panes.forEach((pane, i) => { pane.style.zIndex = String(panes.length - i + 1); });
  }
  function turnPage(element, direction) {
    if (reducedMotion.matches) return;
    element.getAnimations().forEach(animation => animation.cancel());
    element.animate([
      { opacity: .25, transform: `translateX(${direction * 16}px)` },
      { opacity: 1, transform: 'none' }
    ], { ...slide, duration: 300 });
  }
  // Read the on-screen positions before interrupting an in-flight rearrangement.
  function measurePapers() {
    viewer.querySelectorAll('.departing-paper').forEach(copy => copy.remove());
    const positions = papers.map(paper => {
      const rect = paper.getBoundingClientRect();
      const opacity = Number(getComputedStyle(paper).opacity);
      paper.getAnimations().forEach(animation => animation.cancel());
      return { rect, opacity };
    });
    return reducedMotion.matches ? [] : positions;
  }
  function animatePapers(before) {
    const motions = [];
    before.forEach(({ rect: from }, i) => {
      const paper = papers[i];
      if (paper.parentElement.hidden) return;
      const to = paper.getBoundingClientRect();
      if (!to.width || !to.height) return;
      if (from.width) {
        motions.push(paper.animate([
          { transform: `translate(${from.x - to.x}px,${from.y - to.y}px) scale(${from.width / to.width},${from.height / to.height})` },
          { transform: 'none' }
        ], slide));
      } else {
        motions.push(paper.animate([
          { opacity: 0, transform: 'translateY(28px) scale(.95) rotate(.8deg)' },
          { opacity: 1, transform: 'none' }
        ], slide));
      }
    });
    const ordered = () => [...viewer.querySelectorAll('.viewer-pane:not([hidden])')];
    if (!motions.length) {
      setLayers(ordered());
      return;
    }
    Promise.all(motions.map(motion => motion.finished)).then(() => {
      setLayers(ordered());
    }, () => {}); // A new layout cancels the old motions and decides the layer order.
  }
  function animateDeparture(paper, { rect, opacity }) {
    // Cloning a radio group into the same document can uncheck the live controls.
    if (paper.parentElement === periodPane || paper.parentElement === simulatorPane) return;
    const board = viewer.getBoundingClientRect();
    const copy = paper.cloneNode(true);
    copy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    copy.classList.add('departing-paper');
    Object.assign(copy.style, {
      left: (rect.left - board.left) + 'px', top: (rect.top - board.top) + 'px',
      width: rect.width + 'px', height: rect.height + 'px'
    });
    viewer.append(copy);
    const timing = { duration: 240, easing: 'ease-in', fill: 'forwards' };
    const exit = copy.animate([
      { opacity, transform: 'none' },
      { opacity: 0, transform: 'translateY(24px) scale(.94) rotate(-1deg)' }
    ], timing);
    exit.finished.then(() => copy.remove(), () => copy.remove());
  }
  function moveView(source, target, dragged = false) {
    if (!target || source === target) return;
    const moving = reducedMotion.matches ? [] : [...viewButtons.children];
    const paperPositions = measurePapers();
    const positions = moving.map(element => element.getBoundingClientRect());
    for (const element of moving) {
      for (const animation of element.getAnimations()) animation.cancel();
    }
    if (dragged) source.style.removeProperty('translate');
    const focused = document.activeElement;
    const after = [...viewButtons.children].indexOf(source) < [...viewButtons.children].indexOf(target);
    target[after ? 'after' : 'before'](source);
    const targetPane = paneFor(target);
    targetPane[after ? 'after' : 'before'](paneFor(source));
    saveLayout();
    animatePapers(paperPositions);
    if (viewButtons.contains(focused) || viewer.contains(focused)) focused.focus({ preventScroll: true });

    moving.forEach((element, index) => {
      const before = positions[index];
      const after = element.getBoundingClientRect();
      element.animate([
        { transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)` },
        { transform: 'translate(0, 0)' }
      ], slide);
    });
  }
  function download(label, file, originalName) {
    const link = document.createElement('a');
    link.textContent = label;
    link.href = fileUrls[track.value + '/' + file] || timerAsset(base + file) + (!espControl.hidden && /\.(pdf|zip|ino|png|c|py)$/i.test(file) ? '?v=s3-screen-1' : '');
    if (originalName) link.download = originalName;
    else { link.target = '_blank'; link.rel = 'noopener'; }
    get('downloads').append(link);
  }
  function createCodeSheet(pane, prefix) {
    const get = id => document.getElementById(prefix + id);
    const code = get('code'), editor = get('source-editor'), editButton = get('edit-source');
    const blocks = get('blocks');
    let displayedExample, chunks = [], chunk = 0;
    function controls(label, first, last) {
      get('position').textContent = label;
      get('prev').disabled = first;
      get('next').disabled = last;
    }
    let sheetParts = [], activeSketch = '';
    let consoleOutput = { open: false }, followLast = false;
    let espTerminal = '', returnPage = 0;
    const result = !prefix && get('build-result');
    let terminalRange;
    let measuredText = '', measuredSize = '', readingOffset;
    const drafts = new Map();
    let fileKey = '', editing = false, storedLocally = true;
    function setEditing(enabled) {
      editing = enabled;
      editor.hidden = !enabled;
      editButton.setAttribute('aria-pressed', String(enabled));
      editButton.title = enabled ? 'Finish editing' : 'Edit code';
      editButton.setAttribute('aria-label', editButton.title);
      get('prev').hidden = get('next').hidden = enabled;
      get('last').hidden = enabled;
    }
    function pageStart() {
      return chunks.slice(0, chunk).reduce((sum, part) => sum + part.length, 0);
    }
    function beginEditing(offset) {
      setEditing(true);
      display(displayedExample);
      editor.focus({ preventScroll: true });
      editor.setSelectionRange(offset, offset);
    }
    editButton.onclick = () => {
      if (editing) {
        setEditing(false);
        display(displayedExample);
      } else {
        beginEditing(pageStart());
      }
    };
    let editDelay;
    code.onclick = event => {
      clearTimeout(editDelay);
      if (event.detail > 1 || event.target !== code || !fileKey) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && code.contains(selection.anchorNode)) return;
      const start = pageStart();
      if (sheetParts.length > 1 && start >= sheetParts[0].text.length) return;
      const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY);
      const node = caret?.offsetNode ?? selection?.focusNode;
      const offset = caret?.offset ?? selection?.focusOffset ?? 0;
      if (sheetParts.length > 1 && node !== code.firstChild) return;
      const withinPage = node === code.firstChild && node?.nodeType === Node.TEXT_NODE
        ? offset : chunks[chunk].length;
      // A double-click enlarges the sheet before the editor replaces the preview.
      const current = fileKey, inFocus = focusView.open;
      editDelay = setTimeout(() => {
        if (fileKey === current && !pane.hidden && !code.hidden && pageStart() === start &&
            inFocus === focusView.open && !document.querySelector('dialog[open]:not(#sheet-focus)')) {
          beginEditing(Math.min(start + withinPage, editor.value.length));
        }
      }, 320);
    };
    editor.oninput = () => {
      if (!fileKey) return;
      const original = displayedExample.code.replace(/\r\n?/g, '\n');
      const modified = editor.value !== original;
      if (modified) drafts.set(fileKey, editor.value);
      else drafts.delete(fileKey);
      try {
        if (modified) localStorage.setItem(fileKey, editor.value);
        else localStorage.removeItem(fileKey);
        storedLocally = true;
      } catch { storedLocally = false; }
      get('position').textContent = storedLocally ? 'Saved in this browser' : 'Saved for this session';
      window.dispatchEvent(new CustomEvent('pico-sketch-changed', { detail: { source: activeSketch } }));
    };
    // Reserve room in the text flow for the live status and its dismiss button.
    // Keep the controls outside the pre so copying a log never copies the UI.
    function terminalHeading(continued) {
      const heading = document.createElement('span');
      heading.className = 'esp-terminal-title';
      if (!continued) heading.textContent = terminalRange.text;
      return heading;
    }
    function showCode() {
      const start = pageStart();
      const end = start + chunks[chunk].length;
      let offset = 0;
      const content = document.createDocumentFragment();
      for (const part of sheetParts) {
        const visible = part.text.slice(Math.max(0, start - offset), Math.max(0, end - offset));
        offset += part.text.length;
        if (part === terminalRange) {
          if (end > part.start && start < part.end) content.append(terminalHeading(start >= part.body));
          continue;
        }
        if (!visible) continue;
        if (!part.kind) {
          content.append(visible);
          continue;
        }
        const node = document.createElement(part.kind);
        node.textContent = visible;
        if (part.className) node.className = part.className;
        if (part.divider) {
          node.textContent = '';
          node.className = 'output-divider';
          node.setAttribute('role', 'separator');
        }
        content.append(node);
      }
      code.replaceChildren(content);
      if (terminalRange) {
        const heading = code.querySelector('.esp-terminal-title');
        if (heading) result.style.setProperty('--esp-result-top', code.offsetTop + heading.offsetTop + 'px');
      }
      controls('Code ' + (chunk + 1) + ' / ' + chunks.length, chunk === 0, chunk === chunks.length - 1);
      get('last').setAttribute('aria-pressed', String(followLast));
    }
    // Measure wrapped text in the actual pane, including long lines on small screens.
    function paginate(source, reveal) {
      sheetParts = [{ text: source }];
      let messageStart = source.length;
      // Measure output together with the sketch. Even a long USB log uses
      // the same line wrapping, page controls and reading position as code.
      terminalRange = undefined;
      if (espTerminal) {
        sheetParts[0].text = source.trimEnd() + '\n';
        const start = sheetParts[0].text.length, title = '\n\nTerminal\n';
        const body = start + title.length;
        terminalRange = { text: title, start, body, end: body + espTerminal.length };
        sheetParts.push(terminalRange, { text: espTerminal, kind: 'span', className: 'esp-terminal-output' });
      }
      if (consoleOutput.open) {
        if (sheetParts.length === 1) sheetParts[0].text = source.trimEnd();
        sheetParts.push({ text: '\n\n' }, { text: '-', kind: 'span', divider: true }, { text: '\n' });
        if (reveal === 'console') messageStart = sheetParts.reduce((sum, part) => sum + part.text.length, 0);
        sheetParts.push({ text: 'Serial console · ' + consoleOutput.status, kind: 'span' });
        if (consoleOutput.text) sheetParts.push({ text: '\n' + consoleOutput.text, kind: 'span' });
      }
      const text = sheetParts.map(part => part.text).join('');
      const width = code.clientWidth, height = code.clientHeight;
      if (!width || !height) return;
      const style = getComputedStyle(code);
      const statusHeight = terminalRange ? result.offsetHeight : 0;
      if (terminalRange) code.style.setProperty('--esp-result-height', statusHeight + 'px');
      const size = [width, height, style.fontSize, style.lineHeight, style.padding, statusHeight].join('/');
      // Anchor by text position across size changes, even when page counts change.
      if (reveal || !text.startsWith(measuredText)) readingOffset = undefined;
      else if (size !== measuredSize && chunks.length) readingOffset ??= pageStart();
      // Appended output can only change the final page and the pages after it.
      let offset = measuredText.length;
      if (size !== measuredSize || !chunks.length || !text.startsWith(measuredText)) {
        chunks = [];
        offset = 0;
      } else if (text.length > offset) {
        offset -= chunks.pop().length;
      }
      measuredText = text;
      measuredSize = size;
      // Only whole-line boundaries can end a page unless one line is taller
      // than the pane. Probe those first to avoid a layout per character guess.
      const ends = [];
      for (let i = offset; i < text.length;) {
        const newline = text.indexOf('\n', i);
        i = newline < 0 ? text.length : newline + 1;
        // Keep both dashed rules, the heading and the first log line together.
        if (!terminalRange || i <= terminalRange.start || i > terminalRange.body) ends.push(i);
      }
      const maxLines = Math.ceil(height / (parseFloat(style.lineHeight) || 1)) + 1;
      function fits(end) {
        if (terminalRange && end > terminalRange.start && offset < terminalRange.end) {
          const {start, body} = terminalRange;
          code.replaceChildren(text.slice(offset, start), terminalHeading(offset >= body),
            text.slice(Math.max(offset, body), end));
        } else code.textContent = text.slice(offset, end);
        return code.scrollHeight <= height;
      }
      function lastFit(low, high, boundary) {
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          if (fits(boundary(mid))) low = mid;
          else high = mid - 1;
        }
        return low;
      }
      let line = 0;
      while (line < ends.length) {
        let high = Math.min(line + maxLines, ends.length);
        // Serial data may have no line breaks. Avoid laying out the entire
        // remaining buffer for each page of a single very long line.
        let limit = Math.min(offset + 4096, ends[high - 1]);
        while (limit < ends[high - 1] && fits(limit)) {
          limit = Math.min(offset + 2 * (limit - offset), ends[high - 1]);
        }
        while (high > line && ends[high - 1] > limit) --high;
        const next = lastFit(line, high, n => ends[n - 1]);
        const first = offset === terminalRange?.start ? terminalRange.body + 1 : offset + 1;
        const end = next > line ? ends[next - 1]
          : lastFit(first, Math.min(ends[line], limit), n => n);
        chunks.push(text.slice(offset, end));
        offset = end;
        line = next;
        if (ends[line] === end) ++line;
      }
      if (!chunks.length) chunks.push('');
      if (followLast) chunk = chunks.length - 1;
      else if (reveal || readingOffset !== undefined) {
        let end = 0;
        const target = reveal ? messageStart : readingOffset;
        chunk = chunks.findIndex(part => (end += part.length) > target);
        if (chunk < 0) chunk = chunks.length - 1;
      } else chunk = Math.min(chunk, chunks.length - 1);
      showCode();
    }
    function display(file) {
      // Keep the Pico compiler and UF2 installer isolated from ESP32-S3 firmware.
      const cameraFile = file?.target === 'esp32';
      const sketch = track.value === 'arduino' && file && !cameraFile ? file.file : '';
      if (activeSketch !== sketch) {
        window.dispatchEvent(new CustomEvent('pico-sketch-changed', { detail: { source: activeSketch } }));
        activeSketch = sketch;
      }
      const isCode = file?.code !== undefined;
      // Keep each wiring profile's previous drafts separate from new firmware.
      const revision = wiring && sketch ? ':' + timerVersion : '';
      const nextKey = isCode ? 'pico-course:draft:' + track.value + '/' + file.file + revision : '';
      if (fileKey !== nextKey) {
        chunk = 0;
        readingOffset = undefined;
        fileKey = nextKey;
        followLast = false;
        if (consoleOutput.open) window.picoConsole?.hide();
        setEditing(false);
        if (isCode) {
          let draft = drafts.get(fileKey);
          if (draft === undefined) {
            try {
              draft = localStorage.getItem(fileKey);
              if (draft === null && file.file === 'esp32/Project_19_S3_Camera_Mouse.ino') {
                draft = localStorage.getItem('pico-course:draft:arduino/esp32/Project_18_S3_Camera_Mouse.ino');
              }
              if (draft === null && file.file === 'Project_17_Gearmotor_Test.ino') {
                draft = localStorage.getItem('pico-course:draft:arduino/Project_16_Gearmotor_Test.ino');
                if (draft !== null) localStorage.setItem(fileKey, draft);
              }
            } catch { /* Use the session copy. */ }
          }
          editor.value = draft ?? file.code;
        }
      }
      get('sketch-tools').hidden = !isCode;
      get('compile-sketch').hidden = get('run-sketch').hidden = get('stop-sketch').hidden = !sketch && !cameraFile;
      const tools = get('sketch-tools');
      if (cameraFile !== tools.hasAttribute('data-esp32')) {
        tools.toggleAttribute('data-esp32', cameraFile);
        window.dispatchEvent(new Event('esp-code-sheet'));
      }
      get('last').hidden = !isCode || editing;
      get('compile-sketch').dataset.file = sketch;
      code.hidden = !isCode || editing;
      blocks.hidden = !file || isCode;
      if (editing) {
        get('position').textContent = storedLocally ? 'Editing · autosave' : 'Saved for this session';
      } else if (isCode) paginate(editor.value);
      else if (file) {
        blocks.src = fileUrls[track.value + '/' + file.file] || base + file.file;
        blocks.alt = labels[chapter] + ' block diagram';
        controls('Block diagram', true, true);
      }
      if (file && displayedExample && file !== displayedExample) turnPage(isCode ? code : blocks, 1);
      displayedExample = file;
    }
    if (!prefix) window.addEventListener('esp-terminal', ({ detail }) => {
      if (detail.reveal) {
        returnPage = chunk;
        followLast = true;
        if (editing) {
          setEditing(false);
          code.hidden = false;
        }
      } else if (!detail.text) {
        // Dismiss returns to the sketch unless the reader turned back already.
        if (followLast) chunk = returnPage;
        followLast = false;
      }
      espTerminal = detail.text;
      if (fileKey && !pane.hidden && !code.hidden && get('sketch-tools').hasAttribute('data-esp32')) {
        paginate(editor.value);
      }
    });
    window.addEventListener('pico-console-output', ({ detail }) => {
      consoleOutput = detail.pane === pane.id ? detail : { open: false };
      const reveal = consoleOutput.open && detail.reveal;
      if (!fileKey || pane.hidden) return;
      if (editing && reveal) {
        setEditing(false);
        code.hidden = false;
      }
      if (!code.hidden) paginate(editor.value, reveal && 'console');
    });
    function moveCodePage(page, follow = false) {
      const direction = Math.sign(page - chunk);
      readingOffset = undefined;
      followLast = follow;
      chunk = page;
      showCode();
      if (direction) turnPage(code, direction);
    }
    get('prev').onclick = () => moveCodePage(chunk - 1);
    get('next').onclick = () => moveCodePage(chunk + 1);
    get('last').onclick = () => moveCodePage(chunks.length - 1, true);
    const resize = new ResizeObserver(entries => {
      if (!espTerminal && entries.every(entry => entry.target === result)) return;
      if (displayedExample && !code.hidden && !pane.hidden) paginate(editor.value);
    });
    resize.observe(code);
    if (result) resize.observe(result);
    return display;
  }
  const displayExample = createCodeSheet(examplePane, '');
  const displaySweep = createCodeSheet(sweepPane, 'sweep-');
  const shortWindow = matchMedia('(max-height:800px), (max-width:1150px)');
  const narrowWorkspace = matchMedia('(max-width:1570px)');
  function fitNavigation() {
    const crowded = narrowWorkspace.matches && viewer.querySelectorAll('.viewer-pane:not([hidden])').length >= 4;
    viewer.closest('main').classList.toggle('compact-course', shortWindow.matches || crowded);
  }
  shortWindow.addEventListener('change', fitNavigation);
  narrowWorkspace.addEventListener('change', fitNavigation);
  function render() {
    const file = openSheets.has(exampleControl) ? examples[Number(material.value)] : undefined;
    const sweep = openSheets.has(sweepControl) ? sweepExample : undefined;
    const showCircuit = openSheets.has(circuitControl);
    const showSchematic = !schematicControl.hidden && openSheets.has(schematicControl);
    const showPeriod = !periodControl.hidden && openSheets.has(periodControl);
    const showSimulator = !simulatorControl.hidden && openSheets.has(simulatorControl);
    const showPractice = !practiceControl.hidden && openSheets.has(practiceControl);
    const showEsp = !espControl.hidden && openSheets.has(espControl);
    const hasOtherSheet = file || sweep || showCircuit || showSchematic || showPeriod || showSimulator || showPractice || showEsp;
    const guideVisible = openSheets.has(guideControl) || !hasOtherSheet;
    const visibility = [!!file, guideVisible, showCircuit, !!sweep, showSchematic, showPeriod, showSimulator, showPractice, showEsp];
    const layoutChanged = papers.some((paper, i) => paper.parentElement.hidden === visibility[i]);
    if (layoutChanged) {
      setLayers([...viewButtons.children].filter(control =>
        visibility[viewControls.indexOf(control)] && !paneFor(control).hidden).map(paneFor));
    }
    const before = layoutChanged ? measurePapers() : [];
    before.forEach((position, i) => {
      if (position.rect.width && !visibility[i]) animateDeparture(papers[i], position);
    });
    examplePane.hidden = !file;
    guidePane.hidden = !guideVisible;
    // Keep the Chapter 15 paper size even when its preview is never requested.
    if (!guideVisible) viewer.style.setProperty('--sheet-ratio', wiring ? 1026 / 1450 : 0.79);
    circuitPane.hidden = !showCircuit;
    sweepPane.hidden = !sweep;
    schematicPane.hidden = !showSchematic;
    periodPane.hidden = !showPeriod;
    simulatorPane.hidden = !showSimulator;
    practicePane.hidden = !showPractice;
    espPane.hidden = !showEsp;
    document.body.classList.toggle('practice-only', showPractice && visibility.filter(Boolean).length === 1);
    window.picoPeriod.setSheet(showPeriod, wiring?.label);
    window.picoSimulator.setSheet(showSimulator, wiring?.label);
    if (showCircuit) showCircuitFigure();
    if (showSchematic) {
      const image = get('schematic-image');
      const path = timerAsset('assets/circuits/' + wiring.schematic);
      if (image.getAttribute('src') !== path) image.src = path;
    }
    const visibleCount = visibility.filter(Boolean).length;
    viewer.style.setProperty('--visible-panes', visibleCount);
    viewer.classList.toggle('split', visibleCount > 1);
    fitNavigation();
    viewControls.forEach((control, i) => {
      control.querySelector('.view-grip').disabled = !visibility[i] || visibleCount === 1;
      control.firstElementChild.setAttribute('aria-pressed', String(visibility[i]));
      control.firstElementChild.setAttribute('aria-disabled', String(visibility[i] && visibleCount === 1));
    });
    material.hidden = !file || examples.length < 2;
    // Hiding Code during a transfer leaves its progress and result intact.
    if (file || espControl.hidden || !get('sketch-tools').hasAttribute('data-esp32')) displayExample(file);
    displaySweep(sweep);
    const imagePath = !espControl.hidden ? base + 'p' + page + '.webp?v=s3-screen-1'
      : timerAsset(base + (wiring?.preview ?? 'p' + page + '.webp'));
    const kit = isKitLesson();
    const manual = manuals[track.value];
    sheet.hidden = kit;
    get('kit-info').hidden = !kit || !!manual;
    get('kit-topic').textContent = labels[chapter];
    get('guide-prev').closest('footer').hidden = kit && !manual;
    setFrame('kit-manual', kit && manual && guideVisible ? manual + '#page=' + page + '&view=Fit&toolbar=0' : '');
    if (guideVisible && !kit && sheet.getAttribute('src') !== imagePath) sheet.src = imagePath;
    if (guideVisible) {
      sheet.alt = cameraOnly() ? 'ESP32-S3 USB camera guide' : labels[chapter] + (wiring ? ', ' + wiring.label + ' wiring' : '') + ', guide page ' + page;
      // Keep the source open to the same lesson while reading its guide.
      const first = (hasOtherSheet || !espControl.hidden) && chapter ? data.starts[chapter - 1] : 1;
      const last = hasOtherSheet && chapter < data.starts.length ? data.starts[chapter] - 1 : data.pages;
      guidePrevious.disabled = page <= first;
      guideNext.disabled = cameraOnly() || page >= last;
    }
    if (layoutChanged) animatePapers(before);
  }
  function showPage(number, newLesson = false) {
    guideDirection = number < page ? -1 : 1;
    let nextChapter = data.starts.filter(start => start <= number).length;
    // Keep saved guide page numbers and skip retired lessons in either direction.
    if (labels[nextChapter] === null) {
      if (!newLesson && guideDirection < 0) {
        number = data.starts[nextChapter - 1] - 1;
        nextChapter--;
      } else {
        number = data.starts[nextChapter];
        nextChapter++;
      }
    }
    // Keep an active firmware transfer attached to its own Code sheet.
    if (!espControl.hidden && nextChapter !== chapter && get('build-result').matches('[data-upload][data-state="busy"]')) {
      lesson.value = String(chapter);
      return;
    }
    page = number;
    const camera = track.value === 'arduino' && (nextChapter === 18 || nextChapter === 19);
    if (newLesson || nextChapter !== chapter) {
      const key = !camera ? courseLayout : nextChapter === 18 ? cameraLayout : cameraLayout + ':iphone';
      if (layoutKey !== key) restoreLayout(camera, key);
      if (!camera && !espControl.hidden) window.dispatchEvent(new Event('esp-leave'));
      espControl.hidden = espProgram.hidden = get('esp-actions').hidden = !camera;
      if (camera) {
        const program = nextChapter === 18 ? 'camera' : 'iphone';
        const changed = espProgram.dataset.program !== program;
        espProgram.dataset.program = program;
        espProgram.dataset.chapter = String(nextChapter);
        get('esp-project').textContent = 'Project ' + nextChapter + ' / ESP32-S3-CAM N16R8 + OV5640';
        if (changed) window.dispatchEvent(new Event('esp-program-change'));
      }
      practiceControl.hidden = !camera || cameraOnly();
      if (cameraOnly() && openSheets.has(practiceControl)) openSheets.add(espControl);
      document.body.classList.toggle('esp32-lesson', camera);
      chapter = nextChapter;
      lesson.value = String(chapter);
      for (const button of nav.children) button.setAttribute('aria-current', String(button.value === lesson.value));
      get('title').textContent = labels[chapter];
      get('kicker').textContent = track.selectedOptions[0].text + (chapter ? ' / Project ' : ' / Getting started');
      if (chapter) {
        const number = document.createElement('span');
        number.id = 'chapter-number';
        number.textContent = String(chapter).padStart(2, '0');
        get('kicker').append(number);
      }
      updateRunningChapter();
      showWiring();
      chapterFiles = (data.examples[chapter] || []).filter(file => camera
        ? file.program === espProgram.dataset.program : !file.wiring || file.wiring === wiringId);
      sweepExample = chapterFiles.find(file => file.file === 'Project_7_SG90_Sweep.ino');
      sweepControl.hidden = !sweepExample;
      originalName.hidden = !sweepExample;
      examples = chapterFiles.filter(file => file !== sweepExample);
      material.replaceChildren(...examples.map((file, i) => new Option(file.name, String(i))));
      // The LCD project also includes a driver module. Open the runnable script first.
      const mainFile = examples.findIndex(file => file.name === 'LCD1602_Show_Temperature.py');
      material.selectedIndex = Math.max(0, mainFile);
      exampleControl.hidden = examples.length === 0;
      exampleButton.textContent = track.value === 'piper' ? 'Blocks' : 'Code';
      examplePane.querySelector('.expand-sheet').setAttribute('aria-label', 'Enlarge ' + exampleButton.textContent + ' sheet');
      exampleGrip.setAttribute('aria-label', 'Move ' + exampleButton.textContent.toLowerCase() + ' pane');
    }
    get('downloads').replaceChildren();
    get('files-title').textContent = camera ? 'Course files · ESP32-S3-CAM' : wiring ? 'Course files · ' + wiring.label : 'Course files';
    if (camera) {
      const kit = 'Project_' + chapter + '_Kit.zip';
      download('Project ' + chapter + ' kit (ZIP)', 'esp32/' + kit, kit);
    }
    const supplement = wiring?.guide ?? data.guides?.[chapter];
    if (supplement) download('Open chapter guide (PDF)', supplement);
    else if (manuals[track.value]) {
      const link = document.createElement('a');
      link.href = manuals[track.value] + '#page=' + page;
      link.textContent = 'Open kit manual (PDF)'; link.target = '_blank'; link.rel = 'noopener';
      get('downloads').append(link);
    }
    if (wiring) {
      download('Schematic · ' + wiring.label, '../circuits/' + wiring.schematic);
      if (wiringId === 'r2') {
        download('Perfboard placement', '../circuits/project-15-r2-top.svg');
        download('Perfboard solder-side wiring', '../circuits/project-15-r2-bottom.svg');
        download('Perfboard build pack (ZIP)', '../circuits/Pico-Drawer-Perfboard-Build-Pack.zip', 'Pico-Drawer-Perfboard-Build-Pack.zip');
      }
    }
    const files = camera ? chapterFiles : [...chapterFiles, ...data.resources];
    for (const f of files) download(f.name, f.file, wiring ? f.file : f.name);
    if (cameraOnly()) download('uvc_video.c (webcam driver)', 'esp32/uvc_video.c', 'uvc_video.c');
    if (camera) download('N16R8 + OV5640 board (PNG)', '../circuits/ESP32-S3-USB.png', 'ESP32-S3-USB.png');
    if (camera && !cameraOnly()) download('camera_mouse.py', 'esp32/camera_mouse.py', 'camera_mouse.py');
    for (const file of data.firmware?.[chapter] || []) {
      if (wiring && !chapterFiles.some(f => f.file.replace(/\.ino$/, '.uf2') === file)) continue;
      download(wiring ? 'Download ' + wiring.label + ' firmware (UF2)' : 'Download starter sketch (UF2)', file, file);
    }
    render();
    try {
      localStorage.setItem(readingPositionKey, JSON.stringify({ track: track.value, page }));
    } catch { /* Reading still works when browser storage is unavailable. */ }
  }
  function selectLesson(i) { showPage(i ? data.starts[i - 1] : 1, true); }
  function showTrack(savedPage) {
    data = window.picoCatalog[track.value];
    base = 'assets/' + track.value + '/';
    labels = ['Introduction & setup', ...(track.value === 'piper' ? piper : names)];
    if (track.value === 'arduino') labels.push('Servo angle on the LCD', null, 'Timer phone lock', 'Power the Pico from a battery', 'Run a DC gearmotor', 'ESP32-S3 USB camera', 'iPhone mouse & keyboard');
    nav.replaceChildren(); lesson.replaceChildren();
    labels.forEach((name,i) => {
      if (name === null) return;
      const number = String(i).padStart(2,'0');
      const button = document.createElement('button'), prefix = document.createElement('span');
      button.value = String(i);
      prefix.textContent = i ? number : '•';
      button.append(prefix,name); button.onclick = () => selectLesson(i);
      nav.append(button); lesson.add(new Option((i ? number + ' · ' : '') + name,String(i)));
    });
    if (Number.isInteger(savedPage) && savedPage >= 1 && savedPage <= data.pages) showPage(savedPage, true);
    else selectLesson(track.value === 'arduino' ? 15 : 1);
  }
  // Opening one tool must not replace the rest of the user's workspace.
  function showCameraSheet(control) {
    if (espControl.hidden) return;
    if (!openSheets.has(control)) {
      if (!guidePane.hidden) openSheets.add(guideControl);
      openSheets.add(control);
      render();
    }
    if (!focusView.open) paneFor(control).scrollIntoView({block:'nearest', inline:'nearest'});
  }
  window.addEventListener('esp-open', () => showCameraSheet(espControl));
  window.addEventListener('esp-show-code', () => showCameraSheet(exampleControl));
  get('files').onclick = () => {
    if (!espControl.hidden) {
      // Keep saved edits downloadable, including earlier Python companion drafts.
      const downloads = get('downloads');
      downloads.querySelectorAll('[data-draft]').forEach(link => link.remove());
      const drafts = [chapterFiles[0]];
      if (!cameraOnly()) drafts.push({file:'esp32/camera_mouse.py', name:'camera_mouse.py'});
      for (const file of drafts) {
        let draft;
        if (file === chapterFiles[0] && !examplePane.hidden) {
          const value = get('source-editor').value;
          if (value !== file.code.replace(/\r\n?/g, '\n')) draft = value;
        } else {
          try { draft = localStorage.getItem('pico-course:draft:arduino/' + file.file) ?? undefined; } catch {}
        }
        if (draft === undefined) continue;
        const link = document.createElement('a');
        link.dataset.draft = '';
        link.textContent = 'Download edits to ' + file.name;
        link.download = file.name;
        link.href = 'data:text/plain;charset=utf-8,' + encodeURIComponent(draft);
        downloads.append(link);
      }
    }
    get('files-panel').showModal();
  };
  guidePrevious.onclick = () => showPage(page - 1);
  guideNext.onclick = () => showPage(page + 1);
  for (const control of viewControls) {
    const toggle = control.firstElementChild;
    toggle.onclick = () => {
      if (toggle.getAttribute('aria-disabled') === 'true') return;
      if (openSheets.has(control)) openSheets.delete(control);
      else openSheets.add(control);
      saveLayout();
      render();
      if ((wiring || !practiceControl.hidden) && openSheets.has(control)) {
        paneFor(control).scrollIntoView({block: 'nearest', inline: 'nearest'});
      }
    };
  }
  for (const source of viewControls) {
    const grip = source.querySelector('.view-grip');
    let drag;
    const visibleControls = () => [...viewButtons.children].filter(control => !paneFor(control).hidden);
    function nextControl() {
      const visible = visibleControls();
      return visible[(visible.indexOf(source) + 1) % visible.length];
    }
    function targetAt(event) {
      const hit = document.elementFromPoint(event.clientX, event.clientY);
      return visibleControls().find(control => control !== source &&
        (control.contains(hit) || paneFor(control).contains(hit)));
    }
    function highlight(target) {
      for (const control of viewControls) {
        control.classList.toggle('drop-target', control === target);
        paneFor(control).classList.toggle('drop-target', control === target);
      }
    }
    function clearDrag() {
      drag = undefined;
      source.classList.remove('dragging');
      highlight();
    }
    function returnToSlot() {
      const offset = source.style.translate;
      source.style.removeProperty('translate');
      if (offset && !reducedMotion.matches) source.animate([{ translate: offset }, { translate: 'none' }], slide);
    }
    grip.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
      grip.setPointerCapture(event.pointerId);
    });
    grip.addEventListener('pointermove', event => {
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.slot) {
        if (Math.hypot(dx, dy) <= 6) return;
        const start = source.getBoundingClientRect();
        for (const animation of source.getAnimations()) animation.cancel();
        drag.slot = source.getBoundingClientRect();
        drag.startX = start.left - drag.slot.left;
        drag.startY = start.top - drag.slot.top;
        source.classList.add('dragging');
      }
      const { left, top, right, bottom } = drag.slot;
      const x = Math.max(-left, Math.min(innerWidth - right, drag.startX + dx));
      const y = Math.max(-top, Math.min(innerHeight - bottom, drag.startY + dy));
      source.style.translate = `${x}px ${y}px`;
      highlight(targetAt(event));
    });
    grip.addEventListener('pointerup', event => {
      if (!drag || drag.id !== event.pointerId) return;
      const target = drag.slot ? targetAt(event) :
        grip.contains(document.elementFromPoint(event.clientX, event.clientY)) && nextControl();
      clearDrag();
      if (target) moveView(source, target, true);
      else returnToSlot();
    });
    grip.addEventListener('lostpointercapture', event => {
      if (drag?.id !== event.pointerId) return;
      clearDrag();
      returnToSlot();
    });
    grip.addEventListener('click', event => { if (event.detail === 0) moveView(source, nextControl()); });
    source.addEventListener('keydown', event => {
      if (grip.disabled || !['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const visible = visibleControls();
      const step = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
      moveView(source, visible[visible.indexOf(source) + step]);
    });
  }
  material.onchange = render;
  track.onchange = () => {
    if (!espControl.hidden && get('build-result').matches('[data-upload][data-state="busy"]')) track.value = 'arduino';
    else showTrack();
  };
  lesson.onchange = () => selectLesson(Number(lesson.value));
  restoreLayout();
  let savedPage;
  try {
    const saved = JSON.parse(localStorage.getItem(readingPositionKey));
    if (saved && [...track.options].some(option => option.value === saved.track)) {
      track.value = saved.track;
      savedPage = saved.page;
    }
  } catch { /* Use the starting lesson when no saved position can be read. */ }
  const url = new URL(location.href);
  const timeLink = url.searchParams.get('settings') === 'time';
  let project = url.searchParams.get('project') ?? (timeLink ? '15' : null);
  // Preserve older iPhone and practice links after separating the lessons.
  if (project === '18' && (url.searchParams.get('program') === 'iphone' ||
      url.searchParams.get('sheet')?.split(',').includes('practice'))) project = '19';
  if (project && /^[1-9]\d*$/.test(project) && window.picoCatalog.arduino.starts[Number(project) - 1]) {
    track.value = 'arduino';
    savedPage = window.picoCatalog.arduino.starts[Number(project) - 1];
    const previousBoard = url.searchParams.get('board');
    const requestedWiring = url.searchParams.get('wiring') ?? (previousBoard === 'carrier' ? 'original' : previousBoard);
    if (project === '15' && Object.hasOwn(wiringProfiles, requestedWiring)) {
      wiringId = requestedWiring;
      try { localStorage.setItem(wiringKey, wiringId); } catch {}
      url.searchParams.delete('wiring');
    }
    if (project === '15') url.searchParams.delete('board');
    if (['16', '17'].includes(project) && url.searchParams.get('sheet') === 'motor') {
      savedPage = window.picoCatalog.arduino.starts[16];
      openSheets.clear();
      openSheets.add(circuitControl);
      openSheets.add(exampleControl);
      url.searchParams.delete('sheet');
    } else if (project === '18' || project === '19') {
      url.searchParams.delete('program');
      url.searchParams.delete('board');
      const names = (url.searchParams.get('sheet') || '').split(',');
      cameraRequest = names.every(name => Object.hasOwn(cameraViews, name))
        ? names.map(name => cameraViews[name])
        : defaultCameraViews();
      url.searchParams.delete('sheet');
    } else if (url.searchParams.get('sheet') === 'circuit') {
      openSheets.clear();
      openSheets.add(circuitControl);
      url.searchParams.delete('sheet');
    } else if (project === '15') {
      const byName = { pdf: guideControl, code: exampleControl, test: exampleControl, circuit: circuitControl,
        schematic: schematicControl, pcb: schematicControl, '3d-pcb': schematicControl,
        simulator: simulatorControl, sim: simulatorControl,
        controller: periodControl, period: periodControl, time: periodControl };
      const names = timeLink ? ['period'] : (url.searchParams.get('sheet') || '').split(',');
      if (names.every(name => Object.hasOwn(byName, name))) {
        openSheets.clear();
        for (const name of names) openSheets.add(byName[name]);
        url.searchParams.delete('sheet');
        if (timeLink) url.searchParams.delete('settings');
      }
    }
    url.searchParams.delete('project');
    history.replaceState(null, '', url);
  }
  showTrack(savedPage);
})();
