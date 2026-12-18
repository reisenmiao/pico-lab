import { ESPLoader, Transport } from './vendor/esptool-js-0.7.1.js';

// Arduino-ESP32 2.0.17, esp32:esp32:esp32cam. Keep the four images separate
// so the programmer leaves the NVS partition between them alone.
const images = [
  {
    file: 'bootloader.bin', address: 0x1000,
    sha256: '3d97b71a61331ebaddef2a74e090c35299650f395f1387f85130010e84e46563',
    md5: '4d4b907dab7ad3753592d3aa0b9c17cf'
  },
  {
    file: 'partitions.bin', address: 0x8000,
    sha256: 'aaae2888c5a6a348004b5b436f47abb25ae32e72d9003902955a998eda723edd',
    md5: '70007348574201233bc0cb17155e9d12'
  },
  {
    file: 'boot_app0.bin', address: 0xe000,
    sha256: 'f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0',
    md5: 'e6327541e2dc394ca2c3b3280ac0f39f'
  },
  {
    file: 'camera-mouse.bin', address: 0x10000,
    sha256: '56fb5f12bec24414a8b1b99debb868717bb015a68ee7045cfa33d62f9e30ea7b',
    md5: '9d1f587ad4189853f8e8f67484aebfc3'
  }
];

async function loadImage({ file, sha256 }) {
  const url = new URL(`./firmware/${file}?v=${sha256.slice(0, 12)}`, import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${file} (HTTP ${response.status}).`);
  const data = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== sha256) {
    throw new Error(`The integrity check failed for ${file}. Reload the page before uploading.`);
  }
  return data;
}

class CameraTransport extends Transport {
  // Both streams can become null on a USB error while the port still
  // needs closing. Keep track of opens, including the baud-rate change.
  async connect(...args) {
    await super.connect(...args);
    this.opened = true;
  }

  async disconnect() {
    if (!this.opened) return;
    await super.disconnect();
    this.opened = false;
  }

  // In esptool-js 0.7.1 a rejected write otherwise leaves the writer locked
  // and disconnect() waits indefinitely. Preserve the stock SLIP encoding.
  async write(data) {
    const writer = this.device.writable?.getWriter();
    if (!writer) throw new Error('ESP32 disconnected.');
    try {
      await writer.write(this.slipWriter(data));
    } finally {
      writer.releaseLock();
    }
  }
}

async function identify(loader, progress) {
  progress(4, 'Connecting to the ESP32 bootloader…');
  try {
    await loader.detectChip('default_reset', 3);
  } catch (error) {
    const resetFailed = loader.transport.opened && ['NotSupportedError', 'NetworkError'].includes(error.name);
    if (error.message !== 'Failed to connect with the device' && !resetFailed) throw error;
    await loader.transport.disconnect();
    progress(5, 'Hold BOOT (IO0), tap RST, then release BOOT.');
    try {
      await loader.detectChip('no_reset', 18);
    } catch (error) {
      if (error.message !== 'Failed to connect with the device') throw error;
      throw new Error('No bootloader reply. Hold BOOT (IO0), tap RST, release BOOT and try Upload again.');
    }
  }

  // USB identifies the programmer. Verify the chip itself before loading
  // even a RAM stub. The camera pinout still needs the user's confirmation.
  const { chip } = loader;
  if (chip?.CHIP_NAME !== 'ESP32') {
    throw new Error(`Expected an AI Thinker ESP32-CAM. Detected ${chip?.CHIP_NAME || 'an unknown chip'}.`);
  }
  const config = await chip.readEfuse(loader, 3);
  if (config & 3) throw new Error('Use a dual-core ESP32-CAM with Bluetooth enabled.');
  // ESP32 FLASH_CRYPT_CNT and ABS_DONE_0/1. This course image is unsigned
  // and unencrypted. Skip boards provisioned for either security feature.
  const crypt = await chip.readEfuse(loader, 0);
  const boot = await chip.readEfuse(loader, 6);
  if ((crypt & (0x7f << 20)) || (boot & 0x30)) {
    throw new Error('This board has flash encryption or secure boot settings. Upload stopped.');
  }
}

/** Upload the bundled sketch using a selected, closed Web Serial port.
 * The caller can reopen the same port for CAM18 when this resolves. */
export async function flash(port, progress = () => {}) {
  if (port.readable || port.writable) throw new Error('Close the serial connection before uploading.');
  progress(0, 'Checking the Chapter 18 firmware…');
  const binaries = await Promise.all(images.map(loadImage));
  const total = binaries.reduce((sum, data) => sum + data.length, 0);
  const transport = new CameraTransport(port);
  const loader = new ESPLoader({
    transport, baudrate: 460800, serialOptions: { bufferSize: 65536 },
    terminal: { clean() {}, write() {}, writeLine() {} }
  });
  let reset = false;
  try {
    await identify(loader, progress);
    progress(7, 'Preparing the ESP32 and checking flash capacity…');
    await loader.runStub();
    await loader.changeBaud();
    const size = await loader.detectFlashSize();
    if (!size || loader.flashSizeBytes(size) < 4 * 1024 * 1024) {
      throw new Error('Could not confirm at least 4 MB of flash. Check the ESP32-CAM board and USB power.');
    }

    let completed = 0;
    for (const [i, { file, address, md5 }] of images.entries()) {
      const data = binaries[i];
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
        throw new Error(`ESP32 verification failed for ${file}. Check the USB connection and retry Upload.`);
      }
    }
    progress(99, 'Restarting the ESP32-CAM…');
    try {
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
