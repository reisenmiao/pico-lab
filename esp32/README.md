# Chapter 18 upload assets

Choose the board that matches the module and camera wiring. Both builds
use an OV2640. The bootloader cannot identify the camera pinout.

| Board | USB connection | Uploader argument | Image directory |
| --- | --- | --- | --- |
| ESP32-S3-CAM N16R8 with ESP32-S3-EYE camera pinout | USB-C marked **TTL** (CH340, UART0). Leave OTG unplugged. | `'s3'` | `firmware/s3/` |
| AI Thinker ESP32-CAM with PSRAM | ESP32-CAM-MB programmer | `'ai-thinker'` | `firmware/` |

`flash(port, progress, board)` takes a selected, closed Web Serial port.
Omitting the board argument keeps the original AI Thinker behavior.
The uploader checks all four precompiled files before opening the port and
releases it after the transfer so the controller can reconnect at 460800 baud.
Edits to the sketch require a rebuild.

The uploader checks the chip and its security settings before loading a
RAM stub. It stops on flash encryption, secure boot or S3 secure download
mode. For the [S3 N16R8](https://documentation.espressif.com/esp32-s3-wroom-1_wroom-1u_datasheet_en.pdf)
it checks the [ROM chip ID](https://docs.espressif.com/projects/esptool/en/latest/esp32s3/advanced-topics/serial-protocol.html),
the [8 MB embedded PSRAM code](https://github.com/espressif/esptool/blob/master/esptool/targets/esp32s3.py)
and 16 MB of flash. The original ESP32 needs two cores, Bluetooth and at
least 4 MB of flash. Both sketches check PSRAM and camera initialization
at startup. Use Capture after reconnecting to verify the camera works.

The upload replaces the bootloader, partition table, OTA selection data and
application. Back up anything needed on the board first. The uploader does
not request a whole-chip erase. If automatic reset fails, hold BOOT (IO0),
tap RST, then release BOOT while the uploader waits. Press RST with BOOT
released if the camera does not start after verification.

## Rebuild

Use Espressif's [Arduino-ESP32 2.0.17](https://github.com/espressif/arduino-esp32/tree/2.0.17).
Place each sketch in its own directory named after the file without the
`.ino` extension. Compile the target you need.

### ESP32-S3-CAM N16R8

[S3 source](../assets/arduino/esp32/Project_18_S3_Camera_Mouse.ino)
SHA-256 `5bb6555e6bd9afa5c147a2ecedbca197c494b6d548c7775290700819f4945c73`.
Select ESP32S3 Dev Module, 16 MB flash, QIO at 80 MHz, OPI PSRAM and the
16 MB partition scheme with a 3 MB application and 9.9 MB FATFS.
Disable USB CDC On Boot to keep serial communication on the TTL port.

```sh
arduino-cli compile --fqbn esp32:esp32:esp32s3:FlashSize=16M,FlashMode=qio,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB,CDCOnBoot=default,UploadMode=default,DebugLevel=none --build-path out-s3 Project_18_S3_Camera_Mouse
```

### AI Thinker ESP32-CAM

[AI Thinker source](../assets/arduino/esp32/Project_18_Camera_Mouse.ino)
SHA-256 `05ac71cb6741a699e9b587f62ad8a65e01b9524609cbfd55ef4b27d1720ab62b`.
Use the default AI Thinker ESP32-CAM settings, including the Huge APP
partition scheme and PSRAM.

```sh
arduino-cli compile --fqbn esp32:esp32:esp32cam --build-path out Project_18_Camera_Mouse
```

### Update the bundled images

The bundled builds used a staging sketch named `sketch.ino` and GCC's
`-ffile-prefix-map` for C and C++ to omit local build paths. Timestamps
and build paths can change the binary digest between builds.

Copy the files to the image directory for the chosen board. Use the
corresponding build directory (`out-s3` or `out`) for the compiled images.

| S3 offset | AI Thinker offset | File | Source |
| --- | --- | --- | --- |
| 0x0000 | 0x1000 | bootloader.bin | `*.ino.bootloader.bin` |
| 0x8000 | 0x8000 | partitions.bin | `*.ino.partitions.bin` |
| 0xe000 | 0xe000 | boot_app0.bin | Arduino-ESP32 `tools/partitions/boot_app0.bin` |
| 0x10000 | 0x10000 | camera-mouse.bin | `*.ino.bin` |

Keep the four files separate. After rebuilding, update the SHA-256
and MD5 values for each changed file in `flash.js` and the source digest
above. The browser uses SHA-256 to validate downloads and compares the
ESP32 stub's MD5 response against each expected image after writing.
Run `node --test pico-course/esp32/flash.test.mjs` from the repository root
to test both image sets with simulated serial ports. A physical board is
still needed to verify USB reset, camera wiring and Bluetooth pairing.

## Third-party software

* [esptool-js 0.7.1](https://www.npmjs.com/package/esptool-js/v/0.7.1)
  by Espressif Systems. `vendor/esptool-js-0.7.1.js` is the package's
  unmodified `bundle.js`, SHA-256
  `d6a4b0b7c9b747a7370cfa976164a962f56332d5faa7c3b45cdb95a2a8b1d456`.
  See [Apache 2.0](vendor/Apache-2.0.txt) and the bundled
  [pako and atob-lite notices](vendor/Dependencies.txt).
* The firmware links the unmodified Arduino-ESP32 core under
  [LGPL 2.1 or later](vendor/LGPL-2.1.txt). The source sketch and build
  settings above allow rebuilding with a modified core.
  [ESP32 BLE Arduino](https://github.com/espressif/arduino-esp32/tree/2.0.17/libraries/BLE),
  [ESP32 camera](https://github.com/espressif/esp32-camera) and
  [ESP-IDF](https://github.com/espressif/esp-idf/tree/v4.4.7) are
  included with the Espressif board package. See their source trees for
  individual component licenses.
