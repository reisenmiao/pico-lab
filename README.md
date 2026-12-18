# pico-lab

[Open the timer sketch](https://reisenmiao.github.io/pico-lab/?project=15&sheet=code).
Choose Original or R2 to match the wiring. In the Arduino Code sheet, use
**Compile** and then **Download UF2** for an original Raspberry Pi Pico or Pico H.
Compilation runs in a Web Worker. The first build fetches about 23 MB of tools.

The browser accepts one Arduino sketch at a time. It includes the RP2040 core,
Wire, Servo, LittleFS, Adafruit NeoPixel and a PCF8574 LCD driver implementing
the LiquidCrystal_I2C calls used by this course. Add explicit forward
declarations for complex helpers. The flash layout reserves 64 KiB for
LittleFS and 4 KiB for EEPROM.

## Chapter 15 schematic and schedule

[Open Schematic and Pico Controller together](https://reisenmiao.github.io/pico-lab/?project=15&sheet=schematic,controller).
Double-click a sheet to enlarge it. Double-click again or press Esc to restore the layout.
Choose Original or R2 to see the matching Pico pins. Open Circuit for the
breadboard view. For R2, Course files also contains the perfboard maps and build pack.

Install the matching Original or R2 firmware once, then connect the unlocked Pico
by USB. In desktop Chrome or Edge, open [Pico Controller](https://reisenmiao.github.io/pico-lab/?project=15&sheet=controller)
and choose **Read Pico**. Use computer time or set a weekday and time manually.
Choose one to eight daily unlock times and select **Apply to Pico**. The Pico
switches to Period and waits for B4. Press B4 to lock until the next listed time.

### Daily lock reminders in Period

The default reminders are **09:00, 11:00, 16:00 and 19:00**. The default
unlock times are **08:00, 10:00, 15:00 and 17:00**. **Read Pico** loads
your saved times. **Restore defaults** resets both lists in the editor.
Choose **Apply to Pico** to save them on the device.

Choose **+ Add reminder** or **+ Add time** to add an entry or reveal
the × buttons for that list. Select **Done** to hide them. An unused
new field disappears. At eight entries, use **Edit** to remove a time.
On narrow sheets, the range button shows the other entries.
Remove every reminder and apply again to disable reminders.

The Period LCD shows the current time in 24-hour format on the top row.
**In** shows when to put your phone away. **Out** shows when the drawer
will open if you press B4 now. The two schedules advance independently.
In Pico Controller, **+1** means tomorrow. A dash means no reminder is active.

When Period is open, the LCD shows **Lock phone now** and blinks once
per second for 30 seconds. Press B4 to start the five-second locking
countdown, or B1, B2 or B3 to dismiss. The reminder alone leaves the
latch open. Reminders are skipped during a countdown or an active lock,
in other programs, and while the clock needs confirmation after a restart.

### Clock recovery

The clock continues across unlocks. The Pico saves it when you set the time,
lock, extend the countdown, unlock and every five minutes while locked.
The daily schedule is saved separately.

After a restart, **?** on the LCD marks an approximate clock. It resumes
from the last save and cannot include time spent without power. In Period,
press B4 to review the weekday and time. Use B1 to select a field and B2/B3
to adjust it. Press B4 to confirm, or use **Apply to Pico** to resync.
The next B4 press starts a lock.

## Chapter 15 simulator

[Open Pico Controller and Simulator together](https://reisenmiao.github.io/pico-lab/?project=15&sheet=controller,simulator).
The simulator runs the bundled sketch in your browser with a virtual LCD,
buttons, clock and flash storage. It never writes to the physical Pico.
The simulator uses the supplied program, independent of changes in Code.

1. In Pico Controller choose a clock, a reminder and daily unlock times.
   In Simulator click **Use controller settings**, then **To reminder**
   to see the alert. Press B4 and **+5 s** to lock.
2. Click **To unlock** to advance to the scheduled release. The clock
   continues and the LCD shows the following daily time.
3. Use **Restart** to test clock recovery from virtual flash. **Clear
   simulation** starts the current wiring profile from scratch. Reloading
   the page clears both profiles.

Run `node simulator/check.mjs` to test the simulator. After changing the
sketch, rebuild `simulator/lock.wasm` with `python simulator/build.py`
and Zig 0.13.0 on PATH. The test checks that Original and R2 continue to
share program logic.

## Chapter 18 · ESP32-S3-CAM iPhone mouse and keyboard

[Open the chapter](https://reisenmiao.github.io/pico-lab/?project=18) or
[download the kit](assets/arduino/esp32/Project_18_Kit.zip).
Face the lens of the [ESP32-S3-CAM N16R8](https://reisenmiao.github.io/pico-lab/?project=18&sheet=circuit)
toward you with USB at the bottom. Connect **OTG on the left below RST**
to your computer with one USB-C data cable. Leave TTL empty. In desktop Chrome or Edge, open
[Controller](https://reisenmiao.github.io/pico-lab/?project=18&sheet=controller)
and choose **Connect ESP32**. Select **Espressif USB JTAG/serial**.
If the port is missing, hold BOOT, tap RST and release BOOT, then reconnect.
**Upload** installs the [bundled firmware](esp32/README.md). Keep the
same cable in OTG after verification and reconnect if prompted. Look for
**OTG ready**. The right TTL socket is available for recovery uploads.
The check mark in **Code** verifies these firmware files on GitHub Pages.
Use Arduino IDE with ESP32 core 2.0.17 to upload your own edits.

The current firmware runs the OV2640 only for requested captures and stops
its clock before sending each JPEG. Pausing leaves the sensor powered.
If the camera or board gets unusually hot, disconnect it safely and have
it inspected or replaced before further use.

Start **Live video** to position the camera before pairing. Choose **Pause**
to aim or **Capture** for a full-resolution still. Pair Pico Lab Mouse in
iPhone AssistiveTouch and open the [Practice sheet](https://reisenmiao.github.io/pico-lab/?project=18&sheet=practice).
**Focus** magnifies the centre and shows a sharpness score. Adjust camera
distance while looking at the same text. Exit Focus, rotate the live video
upright, then drag across the screen to crop it.
Mark the iPhone pointer, choose **Measure** and mark its new position.
Tap the video to move and click immediately. If the pointer drifts, use
**Mark pointer again**. The Live badge shows measured fps for
320 x 240 previews over native USB. For optional AI targeting,
run [the vision helper](assets/arduino/esp32/README.md) on your
computer. The API key stays out of the web page.

**Keyboard** uses the same Bluetooth device. Upload the updated firmware
once. If necessary, forget Pico Lab Mouse on the iPhone and pair it again.
Select a text field on the phone, match the US or German layout, then
choose **Send text**. Use **Stop** to interrupt a transfer.

Run `node --test esp32/aim.test.mjs esp32/flash.test.mjs esp32/serial.test.mjs esp32/keyboard.test.mjs`
to test the flasher, key mapping and controller protocol with simulated USB devices.

## Checking the compiler

Run `node compiler/check.mjs` with Node 24 to compile an edited sketch, check
diagnostics and validate the UF2 blocks for both Chapter 15 layouts.
For browser testing, serve the repository root over localhost or HTTPS.

## Rebuilding the compiler assets

1. Extract the npm package `microbit-clang-wasm@21.11.0-alpha.1` and run
   `python compiler/pack.py llvm package/gen` to copy its JS wrapper and pack
   the LLVM WebAssembly modules.
2. Follow the README in [PICO-SOURCES.zip](compiler/PICO-SOURCES.zip) to build
   the Arduino-Pico 6.4.0 runtime. Run `python compiler/pack.py pico build`
   with the directory containing `flags.json` and `sysroot`.
3. Update the SHA-256 values in `compiler/driver.js` with the hashes printed by
   the packer. Run the checks and redistribute the corresponding sources and
   notices with any changes.

See the [compiler licenses](compiler/COMPILER-NOTICES.txt) and
[Pico runtime licenses](compiler/PICO-NOTICES.txt).
