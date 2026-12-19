# Pico Lab chapters 18 and 19 · ESP32-S3-CAM N16R8

Both chapters target the **diymore ESP32-S3-CAM N16R8** with an **OV5640**
on ESP32-S3-EYE camera wiring. Check the module marking and pinout before
uploading. The bootloader cannot identify the camera wiring. Connect the
**left OTG socket below RST** with a single USB-C data cable, with the
lens facing you and both ports at the bottom. Leave the right TTL port empty.
See the [board photo](../assets/circuits/ESP32-S3-USB.png) included in both kits.
The S3 uses [USB Serial/JTAG](https://docs.espressif.com/projects/esp-idf/en/v4.4.7/esp32s3/api-guides/usb-serial-jtag-console.html)
for flashing and the iPhone controller. Camera only uses the same socket
for a UVC webcam and a direct USB serial video connection. The same cable powers
the board. If the camera or board overheats, stop using it. Have it inspected
or replaced before reconnecting it, even for an upload.

## Choose a chapter

| Chapter | Video | Controls | Files |
| --- | --- | --- | --- |
| [18 · USB camera](https://reisenmiao.github.io/pico-lab/?project=18&sheet=controller,code) | 640 × 480, target 24 fps via UVC or direct USB | Local preview, capture and JPEG download | [Guide](../assets/arduino/esp32/Camera-README.md) · [Kit](../assets/arduino/esp32/Project_18_Kit.zip) |
| [19 · iPhone controls](https://reisenmiao.github.io/pico-lab/?project=19&sheet=controller,code) | 320 × 240, up to 1 fps via USB, plus 1024 × 768 stills | Bluetooth mouse and keyboard, practice targets and optional AI | [Guide](../assets/arduino/esp32/README.md) · [Kit](../assets/arduino/esp32/Project_19_Kit.zip) |

Opening a chapter selects its sheets, source code and upload target.
**Upload** replaces the board's program immediately. Live video
stays paused on connection, on reload and when switching chapters.

## Phone screen detection

**Auto crop** starts on in Chapter 18 and is optional in Chapter 19.
Keep the lit screen visible against a darker background. The browser
detects the display edges on a small sample, locates the top from the notch
when visible and corrects perspective using the source frame. **Unmirror**
starts on with Auto crop. Switch it off for an already readable image.
Use **Rotate** to correct orientation. If detection fails, check lighting
and framing or turn off **Auto crop** to see the full view.

The browser handles these corrections locally. Other webcam apps still
receive the original frames. In Chapter 18, **Save JPEG** downloads the
corrected view at the displayed crop's pixel dimensions. In Chapter 19,
choose the framing before measuring the pointer. Recalibrate after changing
the view or moving the camera.

## Chapter 18 · USB camera

The **Pico Lab OV5640** webcam uses MJPEG over USB Video Class (UVC).
The direct connection sends JPEGs over USB serial. Both modes run
without BLE, Wi-Fi, phone controls or AI.

Choose **Live video** to use the webcam. If Windows cannot start the
webcam, close it in other apps and choose **Connect ESP32** in Chrome or
Edge. Select the board's **USB Serial Device** and choose **Live video**.
The same OTG cable carries both options. Use one at a time. **Disconnect**
returns to the webcam. To upload, hold BOOT, tap RST and release BOOT,
then select the Espressif USB JTAG/serial programmer.

The direct connection uses CDC interfaces 0 and 1. HELLO identifies the
program. FRAME and SHOT each request one 640 × 480 JPEG. With no further
requests, the camera enters standby after 750 ms. Opening the serial port
alone does not start capture. The webcam uses interfaces 2 and 3.

For a USB-only update from Camera only firmware 0x0123 or later, close
video and release the browser's port. Open the board's USB serial port at
115200 with DTR asserted. Send `HELLO` and check for `CAM18 1 CAMERA`.
Send `CAM18 BOOT` followed by a newline. After `OK BOOT`, release the port
and check that the USB JTAG/serial programmer appears. This command only changes boot
mode. Use **Connect ESP32** and **Upload** to write the selected firmware.
If USB has stopped responding, use the physical BOOT and RST buttons.

The [OV5640 example](https://github.com/LK-Hour/Webcam-ESP32) supplies the
[pin map and VGA profile](https://github.com/LK-Hour/Webcam-ESP32/blob/main/sdkconfig.defaults).
The stream targets 24 fps. Actual rates depend on the scene, USB host and
camera. The OV5640 runs continuously during streaming with two JPEG buffers
in PSRAM. A dedicated transfer buffer holds one JPEG up to 60 KiB so USB
and capture can overlap. Invalid or oversized frames are skipped.

The accompanying [uvc_video.c](../assets/arduino/esp32/uvc_video.c) adapts
[TinyUSB 0.16.0](https://github.com/hathach/tinyusb/blob/0.16.0/src/class/video/video_device.c)
under its MIT license. Camera only advertises a single UVC 1.1 mode,
640 × 480 MJPEG at 24 fps. PROBE and COMMIT use separate 34-byte controls
so querying the format keeps the active stream intact. The driver also
handles 26-byte and padded 48-byte requests. Unsupported camera controls
stall on the control endpoint. Each video payload fits into a single
64-byte full-speed bulk IN packet. Starting with firmware 0x0124, the driver
retires a pending video packet when Windows clears the pipe or recommits
the format. It flushes only the video FIFO and bounds the hardware waits
so the serial interface remains available. A pipe reset also resets the
data toggle. The USB diagnostic string records canceled packets (`c`)
and unsuccessful attempts to claim the endpoint (`b`).
The host commits a format to start the stream. If it stops requesting data,
the firmware puts the OV5640 in standby, releases the camera driver and
stops XCLK after two seconds without a completed frame. A blocked camera
call can delay this. USB suspend also requests standby.
Standby still supplies power and cannot protect against hardware faults.

In webcam mode **Live video** and **Capture** request browser camera permission. The
controller uses the named camera when device names are visible. If the
browser opens another camera before names become available, the controller
immediately releases it without displaying or saving its images. Capture
freezes a native frame. A short blackout retains the last valid picture.
After three seconds of solid black or eight seconds without frames, the
controller releases the webcam. Check the lens and lighting, close other
camera apps and restart Live video. The controller also releases the stream
on Pause, hiding the sheet, switching chapters or leaving the page.

## Reconnect on refresh for serial programs

The direct camera port is selected manually. For iPhone controls and
older serial firmware, after **Connect ESP32** identifies the board, refreshing the
same tab reopens USB automatically. The browser must still have permission
for exactly one attached port matching the previous USB vendor and product.
The controller checks for a camera reply before enabling controls. Live
video stays paused. **Disconnect**, **Stop** or leaving the chapter ends
the session. To select a different board, use **Connect ESP32** again.

A missed background status check gets one more HELLO. An isolated bad
preview frame is skipped. Two consecutive bad frames pause video. If a
transfer stalls or USB resets, the controller stops video, releases the
old reader and briefly checks the same native port. It never switches
ports, resumes video, or resends input or firmware on its own. Repeated
interruptions within 15 seconds leave USB disconnected.

## Check and upload

**Upload** starts writing the selected bundled program. **Run** uses the
sketch on **Code**. Both start directly once a port is selected. The
progress and status appear between dashed lines above Terminal, after the
sketch on the same pages. Use **Previous** and **Next**
to read the log, or **Last** to follow new output. Other sheets stay open.
Keep the board connected through verification.

`verifyFirmware(progress, undefined, 'camera')` checks the SHA-256 digest of each of the four
bundled files in `firmware/s3/` without accessing a serial port.
`flash(port, progress, 's3', undefined, 'camera')` checks the same files before opening the selected,
closed Web Serial port. It releases the port after the transfer. Only the
iPhone program reconnects over serial. Both functions report progress
through an optional `(percent, detail)` callback. The default program is `'iphone'`.

For an edited sketch, pass the local compiler's response to
`verifyFirmware(progress, app)` and `flash(port, progress, 's3', app)`.
The response from `/api/esp32/compile` contains the base64 application
in `app`, lowercase hexadecimal `sha256` and `md5` digests, and a build log.
The uploader checks the application header, S3 chip ID, application
descriptor, 3 MiB size limit and SHA-256 digest before opening the port.
Only the application at `0x10000` comes from this build. The three startup
images still come from `firmware/s3/`. An invalid build stops the upload.

The uploader checks the chip and its security settings before loading a
RAM stub. It stops on flash encryption, secure boot or S3 secure download
mode. For the [S3 N16R8](https://documentation.espressif.com/esp32-s3-wroom-1_wroom-1u_datasheet_en.pdf)
it checks the [ROM chip ID](https://docs.espressif.com/projects/esptool/en/latest/esp32s3/advanced-topics/serial-protocol.html),
the [8 MB embedded PSRAM code](https://github.com/espressif/esptool/blob/master/esptool/targets/esp32s3.py)
and 16 MB of flash before writing. The sketch initializes the camera and checks PSRAM on the first image
request. Connecting USB, pairing or using the keyboard leaves XCLK low.

The upload replaces the bootloader, partition table, OTA selection data and
application. Back up anything needed on the board first. The uploader does
not request a whole-chip erase. If automatic reset fails, hold BOOT (IO0),
tap RST, then release BOOT while the uploader waits. Press RST with BOOT
released if the camera does not start after verification.

Select Espressif USB JTAG/serial (`303a:1001`) for native upload.
After verification the programmer disappears. Camera only presents a
webcam and a separate USB serial video port (`303a:0002`). To upload
again, close camera apps, disconnect the serial port, hold BOOT,
tap RST, release BOOT and choose **Connect ESP32**.
For iPhone controls, reconnect with **Connect ESP32** if needed.
As a recovery option you can upload through the right TTL bridge, then move
the same cable to OTG and reconnect. The controller still supports older
TTL firmware at 460800 baud. Both paths verify all four flash regions.

## Chapter 19 · Bluetooth mouse and keyboard

The board advertises one Bluetooth device named **Pico Lab Mouse**. Pair
it in iPhone Bluetooth settings and enable AssistiveTouch for the pointer.
If the phone paired with a mouse-only version and the keyboard stays
unavailable after updating, forget Pico Lab Mouse in Bluetooth settings
and pair again so the phone can discover the new HID reports.

The mouse and keyboard have separate notification subscriptions. Arduino
ESP32 2.0.17 creates a report reference and a notification descriptor for
each input. Both inputs use the same characteristic UUID, so the sketch
retains each pointer from `inputReport()`. Report 1 carries three mouse
bytes. Report 2 carries eight keyboard bytes and has a one-byte LED output.
The report references carry the IDs outside the payloads.

### Serial commands for iPhone controls and earlier firmware

The protocol identifier stays `CAM18` for compatibility with existing
boards and clients. Select the program by its reply to `HELLO`.

Open the OTG port with Web Serial. The host sets 115200 as nominal line
coding. Hardware CDC transfers USB packets independently of that value.
Send one ASCII command per line, ending with
LF or CRLF. Read the complete reply before sending another command.

The sketch reads and writes the native USB Serial/JTAG FIFO directly.
It checks each write count, ends transfers with a short packet and gives
up after 1.5 seconds without progress or 12 seconds in total. Keep debug
output off and leave the Arduino Serial driver inactive on this port so
that only one component handles the binary stream.

| Command | Reply or action |
| --- | --- |
| `HELLO` | `CAM18 1 CAMERA` for older serial Camera only, or `CAM18 1 READY` or `CAM18 1 WAIT` for iPhone controls |
| `KBD` | `KBD READY` or `KBD WAIT` for the keyboard |
| `FRAME` | One 320 × 240 preview |
| `SHOT` | One 1024 × 768 photo |
| `MOVE dx dy` | Relative mouse motion, each axis from −1200 to 1200 |
| `CLICK` | One left click |
| `SWIPE_UP` | Move to the bottom at the current horizontal position and drag upward once |
| `KEY modifier usage` | One key press and release, including any modifiers |

**Swipe up** pauses the preview and clears the image before the gesture.
The controller checks mouse readiness and sends a single command. After
pressing, the sketch attempts to release the button even on interruption.
The iPhone decides whether to accept the gesture. Enter any passcode
directly on the phone.

Older serial Camera only accepts just `HELLO`, `FRAME` and `SHOT`. Each image reply starts
with `JPEG n` (or `JPEG n OV5640` when Camera only detects that sensor)
followed by LF and exactly `n` binary
bytes. There is no trailing newline. The [camera driver](https://github.com/espressif/esp32-camera#readme)
uses one JPEG buffer in PSRAM. After the first start, a size change or a
still request, the firmware discards two frames and checks the JPEG size.
It holds the buffer while it [detaches the sensor clock](https://github.com/espressif/esp32-camera/issues/869)
on GPIO15. It then sends the image over USB and releases the buffer.
The firmware keeps the camera clock low for at least one second between
captures. The browser also waits a second after each preview, including
skipped frames, pauses and previews during typing. Live video runs at
up to 1 fps. Capture and USB transfer time can reduce that rate.

Both programs check the driver's sensor ID on the first image request.
For the OV5640, they set [bit 6 of register 0x3008](https://github.com/espressif/esp32-camera/blob/master/sensors/private_include/ov5640_regs.h)
to request software sleep before stopping XCLK and clear it after restoring XCLK.
If the register operation fails, further captures are blocked until restart.
The sensor still receives power with XCLK low. This board has no camera
power-down pin in the selected wiring. There is no sensor temperature
reading or thermal shutdown in the sketch. If the camera or board gets
unusually hot, disconnect power if safe and stop using the hardware.
Arrange an inspection or replacement before connecting it again.

For `KEY`, use unsigned decimal numbers with single spaces and no leading
zeros. The modifier is 0 for none, 2 for left Shift, 8 for left GUI
(Command on iPhone), or 10 for both. Allowed HID usage IDs are 4–56
except 50, plus 79–82 for right, left, down and up. The phone's hardware
keyboard layout determines the character. Select a US layout to match
the course controls.

Mouse and keyboard actions return `OK` when the Bluetooth stack accepts
the reports. Check the effect on the phone. Failures return a line
beginning with `ERR `. The sketch retries only the neutral keyboard report
if needed, clears each command line and keeps no keystroke history.
Avoid automatically resending a key after an error.

## Rebuild the bundled firmware

Use Espressif's [Arduino-ESP32 2.0.17](https://github.com/espressif/arduino-esp32/tree/2.0.17).
For [Chapter 18](../assets/arduino/esp32/Project_18_S3_Camera_Only.ino), use
the folder `Project_18_S3_Camera_Only` with both the sketch and `uvc_video.c`
from the downloadable kit. Select USB-OTG (TinyUSB) and disable USB CDC On Boot.

```sh
arduino-cli compile --fqbn esp32:esp32:esp32s3:FlashSize=16M,FlashMode=qio,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB,USBMode=default,CDCOnBoot=default,UploadMode=default,DebugLevel=none --build-path out-uvc Project_18_S3_Camera_Only
```

For Chapter 19, place the [source sketch](../assets/arduino/esp32/Project_19_S3_Camera_Mouse.ino)
in a directory named `Project_19_S3_Camera_Mouse`.
Select ESP32S3 Dev Module, 16 MB flash, QIO at 80 MHz, OPI PSRAM and the
16 MB partition scheme with a 3 MB application and 9.9 MB FATFS.
Select Hardware CDC and JTAG, enable USB CDC On Boot and use the
UART0 / Hardware CDC upload mode.

```sh
arduino-cli compile --fqbn esp32:esp32:esp32s3:FlashSize=16M,FlashMode=qio,PSRAM=opi,PartitionScheme=app3M_fat9M_16MB,USBMode=hwcdc,CDCOnBoot=cdc,UploadMode=default,DebugLevel=none --build-path out-s3 Project_19_S3_Camera_Mouse
```

### Update the bundled images

The bundled build used a staging sketch named `sketch.ino` and GCC's
`-ffile-prefix-map` for C and C++ to omit local build paths. Timestamps
and build paths can change the binary digest between builds.
See [flash.js](flash.js) for the current firmware digests and offsets.

Copy the following files into `firmware/s3/`.

| Offset | File | Source |
| --- | --- | --- |
| 0x0000 | bootloader.bin | `out-s3/*.ino.bootloader.bin` |
| 0x8000 | partitions.bin | `out-s3/*.ino.partitions.bin` |
| 0xe000 | boot_app0.bin | Arduino-ESP32 `tools/partitions/boot_app0.bin` |
| 0x10000 | camera-only.bin (Chapter 18) | `out-uvc/*.ino.bin` |
| 0x10000 | camera-mouse.bin (Chapter 19) | `out-s3/*.ino.bin` |

Keep the four files separate. After rebuilding, update the SHA-256
and MD5 values for each changed file in `flash.js`. Include only the
selected chapter's application at 0x10000. The browser uses SHA-256 to validate downloads and compares the
ESP32-S3 stub's MD5 response against each expected image after writing.
Run `node --test pico-course/esp32/flash.test.mjs` from the repository root
to test bundled and locally compiled uploads with simulated ports. A physical board is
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
