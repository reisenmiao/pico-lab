// LCD1602 for the Chapter 15 simulator. Each row runs from bit 4 (left) to bit 0.
(() => {
  // Printable ASCII, with an eighth row for descenders and the underline cursor.
  const font = {
    ' ': [0, 0, 0, 0, 0, 0, 0],
    '!': [4, 4, 4, 4, 4, 0, 4],
    '"': [10, 10, 10, 0, 0, 0, 0],
    '#': [10, 10, 31, 10, 31, 10, 10],
    '$': [4, 15, 20, 14, 5, 30, 4],
    '%': [24, 25, 2, 4, 8, 19, 3],
    '&': [12, 18, 20, 8, 21, 18, 13],
    "'": [12, 4, 8, 0, 0, 0, 0],
    '(': [2, 4, 8, 8, 8, 4, 2],
    ')': [8, 4, 2, 2, 2, 4, 8],
    '*': [0, 4, 21, 14, 21, 4, 0],
    '+': [0, 4, 4, 31, 4, 4, 0],
    ',': [0, 0, 0, 0, 12, 4, 8],
    '-': [0, 0, 0, 31, 0, 0, 0],
    '.': [0, 0, 0, 0, 0, 12, 12],
    '/': [0, 1, 2, 4, 8, 16, 0],
    '0': [14, 17, 19, 21, 25, 17, 14],
    '1': [4, 12, 4, 4, 4, 4, 14],
    '2': [14, 17, 1, 2, 4, 8, 31],
    '3': [31, 2, 4, 2, 1, 17, 14],
    '4': [2, 6, 10, 18, 31, 2, 2],
    '5': [31, 16, 30, 1, 1, 17, 14],
    '6': [6, 8, 16, 30, 17, 17, 14],
    '7': [31, 1, 2, 4, 8, 8, 8],
    '8': [14, 17, 17, 14, 17, 17, 14],
    '9': [14, 17, 17, 15, 1, 2, 12],
    ':': [0, 12, 12, 0, 12, 12, 0],
    ';': [0, 12, 12, 0, 12, 4, 8],
    '<': [2, 4, 8, 16, 8, 4, 2],
    '=': [0, 0, 31, 0, 31, 0, 0],
    '>': [8, 4, 2, 1, 2, 4, 8],
    '?': [14, 17, 1, 2, 4, 0, 4],
    '@': [14, 17, 1, 13, 21, 21, 14],
    A: [14, 17, 17, 17, 31, 17, 17],
    B: [30, 17, 17, 30, 17, 17, 30],
    C: [14, 17, 16, 16, 16, 17, 14],
    D: [28, 18, 17, 17, 17, 18, 28],
    E: [31, 16, 16, 30, 16, 16, 31],
    F: [31, 16, 16, 30, 16, 16, 16],
    G: [14, 17, 16, 23, 17, 17, 15],
    H: [17, 17, 17, 31, 17, 17, 17],
    I: [14, 4, 4, 4, 4, 4, 14],
    J: [7, 2, 2, 2, 2, 18, 12],
    K: [17, 18, 20, 24, 20, 18, 17],
    L: [16, 16, 16, 16, 16, 16, 31],
    M: [17, 27, 21, 21, 17, 17, 17],
    N: [17, 17, 25, 21, 19, 17, 17],
    O: [14, 17, 17, 17, 17, 17, 14],
    P: [30, 17, 17, 30, 16, 16, 16],
    Q: [14, 17, 17, 17, 21, 18, 13],
    R: [30, 17, 17, 30, 20, 18, 17],
    S: [15, 16, 16, 14, 1, 1, 30],
    T: [31, 4, 4, 4, 4, 4, 4],
    U: [17, 17, 17, 17, 17, 17, 14],
    V: [17, 17, 17, 17, 17, 10, 4],
    W: [17, 17, 17, 21, 21, 21, 10],
    X: [17, 17, 10, 4, 10, 17, 17],
    Y: [17, 17, 17, 10, 4, 4, 4],
    Z: [31, 1, 2, 4, 8, 16, 31],
    '[': [14, 8, 8, 8, 8, 8, 14],
    '\\': [0, 16, 8, 4, 2, 1, 0],
    ']': [14, 2, 2, 2, 2, 2, 14],
    '^': [4, 10, 17, 0, 0, 0, 0],
    '_': [0, 0, 0, 0, 0, 0, 31],
    '\x60': [8, 4, 2, 0, 0, 0, 0],
    a: [0, 0, 14, 1, 15, 17, 15],
    b: [16, 16, 22, 25, 17, 17, 30],
    c: [0, 0, 14, 16, 16, 17, 14],
    d: [1, 1, 13, 19, 17, 17, 15],
    e: [0, 0, 14, 17, 31, 16, 14],
    f: [6, 9, 8, 28, 8, 8, 8],
    g: [0, 0, 15, 17, 17, 15, 1, 14],
    h: [16, 16, 22, 25, 17, 17, 17],
    i: [4, 0, 12, 4, 4, 4, 14],
    j: [2, 0, 6, 2, 2, 2, 18, 12],
    k: [16, 16, 18, 20, 24, 20, 18],
    l: [12, 4, 4, 4, 4, 4, 14],
    m: [0, 0, 26, 21, 21, 21, 21],
    n: [0, 0, 22, 25, 17, 17, 17],
    o: [0, 0, 14, 17, 17, 17, 14],
    p: [0, 0, 30, 17, 17, 30, 16, 16],
    q: [0, 0, 13, 19, 17, 15, 1, 1],
    r: [0, 0, 22, 25, 16, 16, 16],
    s: [0, 0, 14, 16, 14, 1, 30],
    t: [8, 8, 28, 8, 8, 9, 6],
    u: [0, 0, 17, 17, 17, 19, 13],
    v: [0, 0, 17, 17, 17, 10, 4],
    w: [0, 0, 17, 17, 21, 21, 10],
    x: [0, 0, 17, 10, 4, 10, 17],
    y: [0, 0, 17, 17, 17, 15, 1, 14],
    z: [0, 0, 31, 2, 4, 8, 31],
    '{': [2, 4, 4, 8, 4, 4, 2],
    '|': [4, 4, 4, 4, 4, 4, 4],
    '}': [8, 4, 4, 2, 4, 4, 8],
    '~': [0, 0, 8, 21, 2, 0, 0]
  };

  const displays = new WeakMap();
  window.drawPicoLCD = (canvas, rows, glyphs, cursor, screenOn) => {
    let display = displays.get(canvas);
    if (!display || canvas.width !== 1600 || canvas.height !== 340) {
      canvas.width = 1600;
      canvas.height = 340;
      display = { masks: new Uint8Array(32 * 8) };
      displays.set(canvas, display);
    }

    // One bit per character. Check the actual pixels because the sketch can
    // animate a CGRAM slot in place. A backlight change repaints all cells.
    const full = display.on !== screenOn;
    let changed = full ? -1 : 0;
    display.on = screenOn;
    const { masks } = display;
    if (screenOn) {
      for (let cell = 0; cell < 32; cell++) {
        const code = rows[cell];
        const char = font[String.fromCharCode(code)] || font['?'];
        for (let y = 0; y < 8; y++) {
          const index = cell * 8 + y;
          let bits = code < 16 ? glyphs[(code & 7) * 8 + y] & 31 : char[y] || 0;
          if (cell === cursor && y === 7) bits = 31;
          if (masks[index] !== bits) changed |= 1 << cell;
          masks[index] = bits;
        }
      }
    }
    if (!changed) return;

    const ctx = canvas.getContext('2d', { alpha: false });
    const glass = ctx.createLinearGradient(0, 0, 0, canvas.height);
    glass.addColorStop(0, screenOn ? '#99b657' : '#303b32');
    glass.addColorStop(0.13, screenOn ? '#bfdc76' : '#425044');
    glass.addColorStop(0.55, screenOn ? '#d2ea89' : '#4a5749');
    glass.addColorStop(1, screenOn ? '#abc65f' : '#354136');
    if (full) {
      ctx.fillStyle = glass;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    // One unused column between cells and two unused rows between lines.
    const inactive = screenOn ? 'rgba(57,85,21,.075)' : 'rgba(12,24,17,.06)';
    for (let cell = 0; cell < 32; cell++) {
      if (!(changed & (1 << cell))) continue;
      const left = 41 + (cell % 16) * 96;
      const top = 27 + Math.floor(cell / 16) * 160;
      if (!full) {
        ctx.fillStyle = glass;
        ctx.fillRect(left, top, 5 * 16, 8 * 16);
      }
      for (let y = 0; y < 8; y++) {
        const bits = screenOn ? masks[cell * 8 + y] : 0;
        for (let x = 0; x < 5; x++) {
          ctx.fillStyle = bits & (16 >> x) ? '#223419' : inactive;
          ctx.fillRect(left + 16 * x, top + 16 * y, 14, 14);
        }
      }
    }
  };
})();
