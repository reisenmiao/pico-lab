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
The schedule survives a restart. Set the clock again after restarting.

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
