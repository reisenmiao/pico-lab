# Chapter 18 upload assets

`flash.js` takes a selected, closed Web Serial port and a progress callback.
It checks all four local files before opening the port. It releases the
port after the transfer so the controller can reconnect at 460800 baud.
The uploader uses the bundled, precompiled sketch. Edits to the sketch
require a rebuild.

Use the AI Thinker ESP32-CAM with PSRAM and an OV2640. USB identifies the
serial adapter. The bootloader can confirm an original ESP32 with two cores,
Bluetooth and enough flash. It cannot confirm the camera wiring or PSRAM.
The sketch checks the camera and PSRAM when it starts.

The upload replaces the bootloader, partition table, OTA selection data and
application. Back up anything needed on the board first. The uploader does
not request a whole-chip erase. If automatic reset fails, hold BOOT (IO0),
tap RST, then release BOOT while the uploader waits. Press RST with BOOT
released if the camera does not start after verification.

## Rebuild

The [source sketch](../assets/arduino/esp32/Project_18_Camera_Mouse.ino)
has SHA-256 `05ac71cb6741a699e9b587f62ad8a65e01b9524609cbfd55ef4b27d1720ab62b`.
Use Espressif's [Arduino-ESP32 2.0.17](https://github.com/espressif/arduino-esp32/tree/2.0.17)
with the default AI Thinker ESP32-CAM settings, including the Huge APP
partition scheme and PSRAM. For example, copy the sketch into a directory
named `Project_18_Camera_Mouse` and run

```sh
arduino-cli compile --fqbn esp32:esp32:esp32cam --build-path out Project_18_Camera_Mouse
```

The bundled build used a staging sketch named `sketch.ino` and GCC's
`-ffile-prefix-map` for C and C++ to omit local build paths. Timestamps
and build paths can change the binary digest between builds.

| Offset | File in firmware/ | Source |
| --- | --- | --- |
| 0x1000 | bootloader.bin | out/*.ino.bootloader.bin |
| 0x8000 | partitions.bin | out/*.ino.partitions.bin |
| 0xe000 | boot_app0.bin | Arduino-ESP32 tools/partitions/boot_app0.bin |
| 0x10000 | camera-mouse.bin | out/*.ino.bin |

Keep the four files separate. After rebuilding, update the SHA-256
and MD5 values for each changed file in `flash.js` and the source digest
above. The browser uses SHA-256 to validate downloads and compares the
ESP32 stub's MD5 response against each expected image after writing.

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
