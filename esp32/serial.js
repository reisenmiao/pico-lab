// Both Chapter 18 sketches send ASCII lines except for the exact number
// of raw bytes following a JPEG header. The caller owns the port chooser.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const hello = /^CAM18 1 (READY|WAIT|CAMERA)$/;
export const BAUD_RATE = 460800;

// The S3's built-in USB Serial/JTAG interface is wired to the OTG socket.
// The same interface is available in ROM download mode and in our sketch.
export function isNativePort(info) {
  return info?.usbVendorId === 0x303a && info.usbProductId === 0x1001;
}

// The webcam's optional CDC port carries JPEGs. It cannot program flash.
export function isCameraPort(info) {
  return info?.usbVendorId === 0x303a && info.usbProductId === 0x0002;
}

function reconnect(message) {
  return Object.assign(new Error(message), { reconnect: true });
}

class Timeout extends Error {}
class BoardError extends Error {}

async function within(operation, ms) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Timeout()), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

export class CameraSerial {
  sensorModel = '';
  #port;
  #opening;
  #closing;
  #reader;
  #writer;
  #reading;
  #chunk = new Uint8Array();
  #identified = false;
  #busy = false;
  #failed = false;
  #log;
  #legacy = false;

  constructor(port, log = () => {}) {
    this.#port = port;
    this.#log = log;
  }

  async open() {
    if (this.#opening || this.#closing) throw new Error('Choose a new serial connection.');
    const info = this.#port.getInfo?.();
    const camera = isCameraPort(info);
    const native = isNativePort(info) || camera;
    // Web Serial requires line coding even for USB CDC. Only the TTL bridge
    // actually clocks bytes through a UART.
    this.#opening = this.#port.open({ baudRate: native ? 115200 : BAUD_RATE, bufferSize: 65536 });
    await this.#opening;
    try {
      if (this.#closing) throw reconnect('Connection closed.');
      if (camera) {
        // TinyUSB checks DTR before writing data to the host.
        await this.#port.setSignals({dataTerminalReady: true, requestToSend: false});
      } else if (!native) {
        // Some USB adapters assert the active-low reset and boot lines on open.
        try {
          await this.#port.setSignals?.({dataTerminalReady: false, requestToSend: false});
        } catch { /* Adapters without modem signals use the physical RST button. */ }
      }
      if (this.#closing) throw reconnect('Connection closed.');
      this.#reader = this.#port.readable.getReader();
      this.#writer = this.#port.writable.getWriter();
      // Some programmers reset the ESP32 on open. Ignore its boot log and
      // retry only HELLO. An unprogrammed board is still available for upload.
      for (let attempt = 1; attempt <= 5; attempt++) {
        const state = await this.#request('HELLO', attempt);
        if (state) return state;
      }
      return null;
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async status() {
    return this.#request('HELLO');
  }

  // Only an idle status poll may repeat a missed request. The strict
  // readiness check immediately before a click or move never retries.
  async pollStatus() {
    return this.#request('HELLO', 0, true);
  }

  // The keyboard and mouse have separate BLE subscriptions. The controller
  // checks KBD once before a sequence and waits for each key's own ACK.
  async keyboardStatus() {
    return this.#request('KBD');
  }

  async key(modifier, usage) {
    const allowed = Number.isInteger(usage) &&
      ((usage >= 4 && usage <= 56 && usage !== 50) || (usage >= 79 && usage <= 82));
    if (![0, 2, 8, 10].includes(modifier) || !allowed) {
      throw new RangeError('Unsupported keyboard key or modifier.');
    }
    await this.#request(`KEY ${modifier} ${usage}`);
  }

  async snapshot() {
    return this.#request('SHOT');
  }

  async preview() {
    if (!this.#legacy) {
      try { return await this.#request('FRAME'); }
      catch (error) {
        // The first Chapter 18 firmware only supports full-size stills.
        if (!(error instanceof BoardError && error.message === 'Bad command')) throw error;
        this.#legacy = true;
      }
    }
    return this.snapshot();
  }

  async move(dx, dy) {
    if (![dx, dy].every(n => Number.isInteger(n) && Math.abs(n) <= 1200)) {
      throw new RangeError('Use whole mouse counts from −1200 to 1200.');
    }
    await this.#mouse(`MOVE ${dx} ${dy}`);
  }

  async click() {
    await this.#mouse('CLICK');
  }

  async swipeUp() {
    try {
      await this.#mouse('SWIPE_UP');
    } catch (error) {
      if (error instanceof BoardError && error.message === 'Bad command') {
        throw new Error('Swipe up needs the latest Chapter 18 firmware. Use Upload only on a working board.');
      }
      throw error;
    }
  }

  async #mouse(command) {
    if (await this.status() !== 'READY') throw new Error('Pair Pico Lab Mouse in AssistiveTouch first.');
    await this.#request(command);
  }

  async #request(command, probe = 0, poll = false) {
    if (!this.#writer || this.#closing || this.#failed) throw reconnect('ESP32-CAM connection closed.');
    if (this.#busy) throw new Error('Wait for the current board command to finish.');
    if (command !== 'HELLO' && !this.#identified) throw new Error('Check the Chapter 18 upload first.');
    // Key codes reveal the typed text. Keep both directions private, even
    // when an older or unexpected sketch echoes a command in an error.
    const keyboard = command === 'KBD' || command.startsWith('KEY ');
    const log = command !== 'FRAME' && !keyboard;
    this.#busy = true;
    try {
      if (log) this.#log('> ' + command);
      await within(this.#writer.write(encoder.encode(command + '\n')), 2000);
      if (probe) {
        const state = await this.#probe(probe);
        this.#identified = !!state;
        return state;
      }
      // The longest MOVE takes 200 BLE reports at 20 ms per report.
      let line;
      try {
        line = await this.#line(performance.now() + (command === 'HELLO' ? 2000 : 8000));
      } catch (error) {
        if (!poll || !(error instanceof Timeout) || this.#closing) throw error;
        this.#log('> HELLO');
        await within(this.#writer.write(encoder.encode('HELLO\n')), 2000);
        const state = await this.#probe(2);
        if (state) return state;
        throw error;
      }
      if (log) this.#log('< ' + line);
      if (command === 'KBD' && line === 'ERR Bad command') return 'UNSUPPORTED';
      if (keyboard && (line === 'ERR' || line.startsWith('ERR '))) {
        throw new BoardError('Keyboard command failed. Check the keyboard connection on the iPhone.');
      }
      if (line.startsWith('ERR ')) {
        const error = new BoardError(line.slice(4));
        if (command === 'FRAME' && line === 'ERR Capture failed') error.frameError = true;
        throw error;
      }
      if (command === 'HELLO') {
        const state = hello.exec(line)?.[1];
        if (state) {
          this.#identified = true;
          return state;
        }
      } else if (command === 'KBD') {
        const state = /^KBD (READY|WAIT)$/.exec(line)?.[1];
        if (state) return state;
      } else if (command === 'SHOT' || command === 'FRAME') {
        return await this.#photo(line, command === 'FRAME');
      } else if (line === 'OK') return;
      throw reconnect('Unexpected board reply. USB session closed.');
    } catch (error) {
      if (error instanceof BoardError) throw error;
      // Delayed data could otherwise be mistaken for the next command's reply.
      this.#failed = true;
      if (error instanceof Timeout) throw reconnect('Serial timeout. USB session closed.');
      if (error?.reconnect && !keyboard) throw error;
      throw reconnect('USB communication failed.');
    } finally {
      this.#busy = false;
    }
  }

  async #probe(attempt) {
    let deadline = performance.now() + 850;
    let state = null;
    try {
      while (true) {
        const reply = hello.exec(await this.#line(deadline))?.[1];
        if (!reply) continue;
        this.#log('< CAM18 1 ' + reply);
        if (attempt === 1) return reply;
        // Several HELLOs can queue during reset. Drain their replies so
        // an old READY cannot satisfy the next mouse readiness check.
        if (!state) deadline = performance.now() + 80;
        state = reply;
      }
    } catch (error) {
      if (error instanceof Timeout) return state;
      throw error;
    }
  }

  async #fill(deadline) {
    while (!this.#chunk.length) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new Timeout();
      // A timeout does not cancel read(). Reuse it across boot probes so
      // their replies cannot disappear into abandoned reads.
      this.#reading ??= this.#reader.read();
      const { done, value } = await within(this.#reading, remaining);
      this.#reading = null;
      if (done || this.#closing) throw reconnect('Serial connection closed.');
      this.#chunk = value;
    }
  }

  async #line(deadline) {
    const bytes = new Uint8Array(128);
    let length = 0;
    while (true) {
      await this.#fill(deadline);
      const end = this.#chunk.indexOf(10);
      const part = end < 0 ? this.#chunk : this.#chunk.subarray(0, end);
      if (length + part.length <= bytes.length) bytes.set(part, length);
      length += part.length;
      this.#chunk = this.#chunk.subarray(end < 0 ? part.length : end + 1);
      if (end >= 0) {
        if (length > bytes.length) return '';
        return decoder.decode(bytes.subarray(0, length)).replace(/\r$/, '');
      }
    }
  }

  async #photo(header, preview) {
    // Camera only reports the driver's sensor ID after the first real capture.
    // A USB connection alone cannot identify the module on the ribbon.
    const fields = /^JPEG ([0-9]{1,6})(?: (OV5640))?$/.exec(header);
    const size = Number(fields?.[1]);
    const info = this.#port.getInfo?.();
    const camera = isCameraPort(info);
    if (!(size >= 100 && size <= (camera ? 60 * 1024 : 600000)) || (camera && !fields[2])) {
      throw reconnect('Invalid image header. USB session closed.');
    }
    const bytes = new Uint8Array(size);
    // Keep the full TTL budget for large stills, but notice a stalled OTG
    // preview after two seconds without a single byte of progress.
    const deadline = performance.now() + 16000;
    const watchProgress = camera || (preview && isNativePort(info));
    for (let offset = 0; offset < size;) {
      await this.#fill(watchProgress ? Math.min(deadline, performance.now() + 2000) : deadline);
      const part = this.#chunk.subarray(0, size - offset);
      bytes.set(part, offset);
      offset += part.length;
      this.#chunk = this.#chunk.subarray(part.length);
    }
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[size - 2] !== 0xff || bytes[size - 1] !== 0xd9) {
      // We consumed the complete, length-delimited reply. Only the image
      // is unusable. A missing byte or invalid length still fails closed.
      if (preview) throw Object.assign(new BoardError('Damaged preview image.'), {frameError:true});
      throw reconnect('Damaged JPEG. USB session closed.');
    }
    this.sensorModel = fields[2] || '';
    return new Blob([bytes], { type: 'image/jpeg' });
  }

  close() {
    return this.#closing ??= this.#release();
  }

  async #release() {
    if (!this.#opening) return;
    try { await this.#opening; } catch { return; } // Never close another app's port.
    try { await this.#reader?.cancel(); } catch { /* Already disconnected. */ }
    this.#reader?.releaseLock();
    this.#writer?.releaseLock();
    try { await this.#port.close(); } catch { /* USB may have been unplugged. */ }
  }
}
