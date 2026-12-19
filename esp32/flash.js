import { ESPLoader, Transport, ESPRESSIF_VID } from './vendor/esptool-js-0.7.1.js';
import { isNativePort } from './serial.js?v=s3-screen-1';

function usbDisconnected() {
  return new Error('USB Serial/JTAG disconnected. Wait for the port to return, then reconnect and retry Upload.');
}

// ESP32-S3-CAM N16R8 boots at 0x0000. Write each image separately to
// leave the NVS partition between them alone.
const startupImages = [
  {
    file: 's3/bootloader.bin', address: 0x0000,
    sha256: '2a71d69b471e20c2bac7fb469f3c6a807b3ebee780e348e5889db0da849ca363',
    md5: '56375b35ec88d866bcaf826644b86231'
  },
  {
    file: 's3/partitions.bin', address: 0x8000,
    sha256: 'ace02503447d0f470692e65fa76002f2d77a92dc81cd3813d8aa66718d716da9',
    md5: 'ba686c6c6fdf2b963448683d5bbd8380'
  },
  {
    file: 's3/boot_app0.bin', address: 0xe000,
    sha256: 'f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0',
    md5: 'e6327541e2dc394ca2c3b3280ac0f39f'
  }
];
const bundledApp = {
  file: 's3/camera-mouse.bin', address: 0x10000,
  sha256: '3df29d874cb6fe90cfa1033e421f50a9dea015384008bd9d405758de24bc28d4',
  md5: 'de505b5cf4ae8aaec79714603e444bff'
};
const cameraApp = {
  file: 's3/camera-only.bin', address: 0x10000,
  sha256: '81f42788692e82203e2d525e82a6d656dce50b4072389574262c5b94c6bd8124',
  md5: '5cc565677151f4d3b5fcf69c916d986c'
};
const appPartitionSize = 3 * 1024 * 1024;

/** @typedef {{app: string, md5: string, sha256: string, log?: string}} CompiledApp */
function compiledImage(result) {
  const { app, md5, sha256 } = result ?? {};
  if (typeof app !== 'string' || typeof md5 !== 'string' || !/^[0-9a-f]{32}$/.test(md5) ||
      typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error('Invalid local build result. Compile the sketch again.');
  }
  // Bound the allocation before decoding the base64 response.
  if (app.length > 4 * Math.ceil(appPartitionSize / 3)) {
    throw new Error('The compiled sketch exceeds the 3 MiB application partition.');
  }
  let binary;
  try {
    binary = atob(app);
    if (btoa(binary) !== app) throw new Error();
  } catch {
    throw new Error('Invalid base64 in the local build result. Compile the sketch again.');
  }
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < data.length; i++) data[i] = binary.charCodeAt(i);
  // The bootloader has the same S3 chip ID. Require the application
  // descriptor from the local ESP32-S3 compiler as well.
  const header = new DataView(data.buffer);
  if (data.length < 64 || data.length % 16 || data[0] !== 0xe9 ||
      header.getUint16(12, true) !== 9 || header.getUint32(32, true) !== 0xabcd5432) {
    throw new Error('Expected a compiled ESP32-S3 application image. Check the build target.');
  }
  return { file: 'compiled sketch', address: bundledApp.address, data, md5, sha256 };
}

async function loadImage({ file, address, sha256, md5, data }) {
  if (!data) {
    const url = new URL(`./firmware/${file}?v=${sha256.slice(0, 12)}`, import.meta.url);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${file} (HTTP ${response.status}).`);
    data = new Uint8Array(await response.arrayBuffer());
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== sha256) {
    throw new Error(`The integrity check failed for ${file}. Check the firmware again before uploading.`);
  }
  return { file, address, md5, data };
}

async function loadFirmware(progress, app, program) {
  if (program !== 'camera' && program !== 'iphone') throw new Error('Unknown ESP32-S3 program.');
  progress(0, `Checking the Chapter ${program === 'camera' ? 18 : 19} firmware for ESP32-S3-CAM N16R8 + OV5640…`);
  const bundled = program === 'camera' ? cameraApp : bundledApp;
  const application = app === undefined ? bundled : compiledImage(app);
  return Promise.all([...startupImages, application].map(loadImage));
}

/** Check all four images without selecting or opening a serial port.
 * @param {(percent: number, detail: string) => void} [progress]
 * @param {CompiledApp} [app] Optional replacement application from the local compiler.
 * @param {'iphone'|'camera'} [program] Bundled application to check.
 * @returns {Promise<void>}
 */
export async function verifyFirmware(progress = () => {}, app, program = 'iphone') {
  await loadFirmware(progress, app, program);
  progress(100, 'All four ESP32-S3 firmware files passed SHA-256 checks.');
}

class CameraTransport extends Transport {
  constructor(port) {
    super(port);
    this.native = isNativePort(port.getInfo());
  }

  get detached() {
    return this.device.connected === false || (this.opened && (!this.device.readable || !this.device.writable));
  }

  // Both streams can become null on a USB error while the port still
  // needs closing. Keep track of opens, including the baud-rate change.
  async connect(...args) {
    if (this.native && (this.detached || !isNativePort(this.device.getInfo()))) throw usbDisconnected();
    await super.connect(...args);
    this.opened = true;
  }

  async disconnect() {
    if (!this.opened) return;
    try {
      await super.disconnect();
    } catch (error) {
      // USB reset can remove the port before close() completes. Do not
      // mask a transfer error or discard a completed readback verification.
      if (!this.native || !this.detached || !['NetworkError', 'InvalidStateError'].includes(error.name)) throw error;
    } finally {
      this.opened = false;
    }
  }

  // In esptool-js 0.7.1 a rejected write otherwise leaves the writer locked
  // and disconnect() waits indefinitely. Preserve the stock SLIP encoding.
  async write(data) {
    if (this.native && this.detached) throw usbDisconnected();
    const writer = this.device.writable?.getWriter();
    if (!writer) throw new Error('ESP32-S3 disconnected.');
    try {
      await writer.write(this.slipWriter(data));
    } finally {
      writer.releaseLock();
    }
  }
}

async function identify(loader, progress) {
  const { transport } = loader;
  progress(4, 'Connecting to the ESP32-S3 bootloader…');
  try {
    await loader.detectChip(transport.native ? 'usb_reset' : 'default_reset', 3);
  } catch (error) {
    const resetFailed = transport.opened && ['NotSupportedError', 'NetworkError'].includes(error.name);
    const dropped = transport.native && (transport.detached || (resetFailed && error.name === 'NetworkError'));
    if (error.message !== 'Failed to connect with the device' && !resetFailed && !dropped) throw error;
    await transport.disconnect();
    if (dropped) {
      // Reopen only the selected object and repeat identification from
      // scratch. Never guess which of several USB devices came back.
      progress(5, 'Waiting for the selected USB Serial/JTAG port to return…');
      for (let attempt = 0; attempt < 12; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 250));
        if (transport.device.connected !== false) break;
      }
    } else {
      progress(5, 'Hold BOOT (IO0), tap RST, then release BOOT.');
    }
    try {
      await loader.detectChip('no_reset', dropped ? 3 : 18);
    } catch (error) {
      if (transport.native && (transport.detached || error.name === 'NetworkError')) throw usbDisconnected();
      if (error.message !== 'Failed to connect with the device') throw error;
      throw new Error('No bootloader reply. Hold BOOT (IO0), tap RST, release BOOT and try Upload again.');
    }
  }

  // USB identifies the programmer. Verify the chip itself before loading
  // even a RAM stub. The camera pinout still needs the user's confirmation.
  const { chip } = loader;
  if (chip?.CHIP_NAME !== 'ESP32-S3') {
    throw new Error(`Expected an ESP32-S3-CAM N16R8. Detected ${chip?.CHIP_NAME || 'an unknown chip'}.`);
  }
  // Require a complete S3 ROM response, even if chip detection had to
  // fall back to a magic register. Never use ESP32 eFuse addresses here.
  const { chipId, flashCryptCnt, parsedFlags } = await loader.getSecurityInfo();
  if (chipId !== 9) throw new Error('Could not confirm the ESP32-S3 chip ID. Upload stopped.');
  if (flashCryptCnt !== 0 || parsedFlags.SECURE_BOOT_EN || parsedFlags.SECURE_DOWNLOAD_ENABLE) {
    throw new Error('This board has flash encryption, secure boot or secure download settings. Upload stopped.');
  }
  // esptool-js reads only the low two capacity bits (BLOCK1 word 4).
  // Newer S3 packages also use bit 19 of word 5. R8 is code 001.
  const psram = await chip.getPsramCap(loader);
  const word5 = await loader.readReg(chip.EFUSE_BLOCK1_ADDR + 5 * 4);
  if (psram !== 1 || (word5 & (1 << 19))) {
    throw new Error('Expected the N16R8 model with 8 MB of embedded PSRAM. Check the module marking.');
  }
  // esptool-js 0.7.1 inherits the original ESP32 revision probe on S3.
  // S3 uses one stub for all revisions. Skip the invalid register reads
  // on this loader only, leaving the shared ROM definition untouched.
  loader.chip = Object.assign(Object.create(chip), { getChipRevision: undefined });
}

// USB Serial/JTAG reset can leave both S3 watchdogs running. Match the
// temporary RTC settings in Espressif's ESP32S3ROM.disable_watchdogs().
// https://github.com/espressif/esptool/blob/master/esptool/targets/esp32s3.py
async function prepareNative(loader) {
  if (loader.syncStubDetected) return;
  const rtc = 0x60008000;
  async function configure(protect, key, register, value) {
    await loader.writeReg(rtc + protect, key);
    try {
      await loader.writeReg(rtc + register, value);
    } finally {
      await loader.writeReg(rtc + protect, 0);
    }
  }
  await configure(0xb0, 0x50d83aa1, 0x98, 0); // RTC watchdog
  const swd = await loader.readReg(rtc + 0xb4);
  await configure(0xb8, 0x8f1d312a, 0xb4, swd | 0x80000000); // Super watchdog auto-feed
}

/** Upload the sketch using a selected, closed Web Serial port.
 * The application uses native USB. A reset can re-enumerate that port.
 * @param {SerialPort} port
 * @param {(percent: number, detail: string) => void} [progress]
 * @param {'s3'} [board] Reject stale clients targeting a different board.
 * @param {CompiledApp} [app] Optional replacement application from the local compiler.
 * @param {'iphone'|'camera'} [program] Bundled application to install.
 */
export async function flash(port, progress = () => {}, board = 's3', app, program = 'iphone') {
  if (board !== 's3') throw new Error('These chapters support only the ESP32-S3-CAM N16R8 with OV5640.');
  if (port.readable || port.writable) throw new Error('Close the serial connection before uploading.');
  const info = port.getInfo();
  if (info.usbVendorId === 0x2e8a) throw new Error('Pico selected. Select the ESP32-S3-CAM instead.');
  if (info.usbVendorId === ESPRESSIF_VID && !isNativePort(info)) {
    throw new Error('Select ESP32-S3 USB Serial/JTAG (303a:1001) or use the TTL port to upload.');
  }
  const transport = new CameraTransport(port);
  const images = await loadFirmware(progress, app, program);
  const total = images.reduce((sum, { data }) => sum + data.length, 0);
  const loader = new ESPLoader({
    transport, baudrate: transport.native ? 115200 : 460800, serialOptions: { bufferSize: 65536 },
    terminal: { clean() {}, write() {}, writeLine() {} }
  });
  let reset = false;
  try {
    await identify(loader, progress);
    progress(7, 'Preparing the ESP32-S3 and checking flash capacity…');
    if (transport.native) await prepareNative(loader);
    // Serial/JTAG supports the normal stub and 16 KiB compressed blocks.
    // Only UART benefits from a baud change and the associated port reopen.
    await loader.runStub();
    if (!loader.IS_STUB) throw new Error('Could not start the ESP32-S3 flash loader. Upload stopped.');
    if (!transport.native) await loader.changeBaud();
    const size = await loader.detectFlashSize();
    if (size !== '16MB') {
      throw new Error('Could not confirm 16 MB of flash. Check the ESP32-S3-CAM N16R8 marking and USB power.');
    }

    let completed = 0;
    for (const { file, address, md5, data } of images) {
      await loader.writeFlash({
        fileArray: [{ address, data }],
        flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep',
        eraseAll: false, compress: true,
        reportProgress(_, sent, length) {
          const bytes = completed + data.length * (sent / length);
          progress(10 + Math.floor(87 * bytes / total), `Writing ${file}…`);
        }
      });
      completed += data.length;
      progress(10 + Math.floor(87 * completed / total), `Verifying ${file}…`);
      // The stub returns MD5 over the bytes actually written to flash.
      if (await loader.flashMd5sum(address, data.length) !== md5) {
        throw new Error(`ESP32-S3 verification failed for ${file}. Check the USB connection and retry Upload.`);
      }
    }
    progress(99, 'Restarting the ESP32-S3-CAM…');
    try {
      // Clear only FORCE_DOWNLOAD_BOOT so the S3 starts the new sketch.
      if (transport.native) await loader.writeReg(0x6000812c, 0, 1);
      // The 0.7.1 hard-reset strategy releases RTS after 100 ms. Assert it
      // first, with DTR deasserted so GPIO0 is high for normal boot.
      await transport.setDTR(false);
      await transport.setRTS(true);
      await loader.after('hard_reset', false);
      reset = true;
    } catch {
      // Some programmers have only a physical reset button.
    }
  } finally {
    await transport.disconnect();
  }
  progress(100, reset ? 'Upload verified. Press RST if needed.' : 'Upload verified. Press RST to start the camera.');
}
