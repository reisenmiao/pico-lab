// USB HID keyboard usage IDs follow physical keys. The iPhone's hardware
// keyboard layout must match the layout used here.
function makeLayout(german) {
  const keys = new Map([['\n', [0, 40]], ['\t', [0, 43]], [' ', [0, 44]]]);
  function row(start, plain, shifted) {
    for (let i = 0; i < plain.length; i++) {
      keys.set(plain[i], [0, start + i]);
      keys.set(shifted[i], [2, start + i]); // Left Shift
    }
  }
  const letters = german ? 'abcdefghijklmnopqrstuvwxzy' : 'abcdefghijklmnopqrstuvwxyz';
  row(4, letters, letters.toUpperCase());
  row(30, '1234567890', german ? '!"§$%&/()=' : '!@#$%^&*()');
  if (german) {
    // Omit dead keys, AltGr/Option chords and the ISO keys at 50 and 100.
    row(45, 'ß', '?');
    row(47, 'ü+', 'Ü*');
    row(51, 'öä', 'ÖÄ');
    row(54, ',.-', ';:_');
  } else {
    row(45, '-=[]\\', '_+{}|');
    row(51, ";'`,./", ':"~<>?');
  }
  return keys;
}

const us = makeLayout(false);
const de = makeLayout(true);

/** Validate the entire string before the controller sends the first key.
 * @param {string} text
 * @param {'us' | 'de'} [layout]
 * @returns {Array<[number, number]>} Pairs of modifier and usage.
 */
export function encodeText(text, layout = 'us') {
  if (typeof text !== 'string') throw new TypeError('Expected keyboard text.');
  if (layout !== 'us' && layout !== 'de') throw new RangeError('Choose a US or German keyboard layout.');
  const keys = layout === 'de' ? de : us;
  const input = layout === 'de' ? text.normalize('NFC') : text;
  return Array.from(input.replace(/\r\n?/g, '\n'), character => {
    const key = keys.get(character);
    if (!key) throw new RangeError('This text contains a character unavailable on the selected keyboard layout.');
    return [...key];
  });
}
