# Pico Lab 18 · ESP32-S3-CAM with OV5640

Choose a program next to the Chapter 18 title. **Camera only** turns the board into a USB webcam. **iPhone controls** uses a serial camera with a Bluetooth mouse and keyboard, practice targets and optional AI assistance. Switching tabs changes the selected sketch. **Upload** immediately replaces the board program with the selected bundled firmware. **Run** uses the sketch on **Code**.

[Course chapter](https://reisenmiao.github.io/pico-lab/?project=18) · [Practice targets for iPhone](https://reisenmiao.github.io/pico-lab/?project=18&sheet=practice)

If the camera or board becomes unusually hot, unplug it if safe and stop using it. Have it inspected or replaced before reconnecting. Never power a suspect board to try a firmware update.

## Camera only

Open [Camera only](https://reisenmiao.github.io/pico-lab/?project=18&program=camera&sheet=controller,code) in desktop Chrome or Edge. On a working diymore ESP32-S3-CAM N16R8, use one USB-C data cable in the left **OTG** port below RST. Choose **Connect ESP32**, select **Espressif USB JTAG/serial**, then choose **Upload**. The progress bar sits between the sketch and Terminal. Use **Previous** and **Next** to read the log, or **Last** to follow new output.

After reset, the programmer gives way to **Pico Lab OV5640** and a **USB Serial Device** on the same OTG cable. Close other camera apps and choose one video connection.

* **Webcam** — Click **Live video** or **Capture** and choose **Pico Lab OV5640** if prompted. If the browser initially opens another camera before showing device names, the Controller releases it without displaying or saving that image. You can also use a desktop webcam app.
* **Direct USB** — Choose **Connect ESP32**, select the board’s **USB Serial Device**, then choose **Live video** or **Capture**. Choose **Disconnect** to return to the webcam. Video stays on your computer in both modes.

Live video targets 640 × 480 MJPEG at 15 fps. The badge shows the measured rate. **Capture** keeps one frame and stops video. **Rotate**, **Focus** and **Save JPEG** work locally. The controller holds the last good picture during brief blackouts and stops after three seconds of solid black. Check the lens and lighting. For a stalled stream, close other camera apps and start Live video again.

The sensor runs continuously while a host streams video. When the stream closes, the firmware requests OV5640 standby and stops its clock. The module still receives power. This cannot protect against a hardware fault.

To upload again, pause video, hold **BOOT**, tap **RST**, release **BOOT** and choose **Connect ESP32**. This returns the OTG socket to programming mode. To build in Arduino IDE, extract the kit and keep `uvc_video.c` beside `Project_18_S3_Camera_Only.ino`. Use ESP32S3 Dev Module, Arduino-ESP32 2.0.17, 16 MB flash, QIO 80 MHz, 16M Flash (3MB APP/9.9MB FATFS), OPI PSRAM, USB-OTG (TinyUSB) and USB CDC On Boot disabled.

### Camera code examples

* [Espressif's camera driver](https://github.com/espressif/esp32-camera#examples) shows how to take a JPEG and release its frame buffer.
* [CameraWebServer for Arduino-ESP32 2.0.17](https://github.com/espressif/arduino-esp32/blob/2.0.17/libraries/ESP32/examples/Camera/CameraWebServer/CameraWebServer.ino) demonstrates camera setup and Wi-Fi streaming. Compare the [ESP32-S3-EYE pin map](https://github.com/espressif/arduino-esp32/blob/2.0.17/libraries/ESP32/examples/Camera/CameraWebServer/camera_pins.h#L257-L275) with the sketch.
* [Webcam-ESP32](https://github.com/LK-Hour/Webcam-ESP32/blob/main/main/usb_webcam_main.c) supplies the [N16R8 camera pin map and streaming settings](https://github.com/LK-Hour/Webcam-ESP32/blob/main/sdkconfig.defaults) used here. The companion driver adapts [TinyUSB 0.16.0](https://github.com/hathach/tinyusb/blob/0.16.0/src/class/video/video_device.c) under its MIT license.

## iPhone controls

1. Face the lens of your **ESP32-S3-CAM N16R8** toward you, with both ports at the bottom. Plug a single USB-C data cable into **OTG on the left, below RST**. Leave TTL empty. See `ESP32-S3-USB.png` or the [Circuit sheet](https://reisenmiao.github.io/pico-lab/?project=18&sheet=circuit). These sketches use the ESP32-S3-EYE camera pin assignment.
2. Close Serial Monitor and any other app using the port. Open [Controller](https://reisenmiao.github.io/pico-lab/?project=18&sheet=controller) on desktop Chrome or Edge. Choose **Connect ESP32** and select **Espressif USB JTAG/serial**. If the port is missing, hold BOOT, tap RST and release BOOT. Connect again.
3. Back up any existing work on the board. Choose **Upload** and follow the progress and verification log after the sketch on **Code**. Other sheets stay open. The browser writes and verifies the bundled Chapter 18 firmware, including the bootloader, partition table and application. Keep OTG connected through reset. If prompted, use **Connect ESP32** again. Once you see **OTG ready**, try **Live video**.
4. If asked to enter upload mode, hold BOOT (IO0), tap RST and release BOOT. After verification, press RST with BOOT released if needed and reconnect. If OTG upload fails, use the right TTL socket for the upload, then move the same cable back to OTG after verification.
5. On the iPhone, enable **Settings → Accessibility → Touch → AssistiveTouch**, leave **Dwell Control** off and pair **Devices → Bluetooth Devices → Pico Lab Mouse**. See [Apple's pointer guide](https://support.apple.com/en-us/111775). Open the Practice targets on the phone.
6. Start **Live video**, point the camera straight at the screen and use **Rotate** until it looks upright. Drag across the display to crop. Mark the grey iPhone pointer, choose **Measure**, then mark where the pointer moved. Nudge with an arrow if the pointer is hidden. Each tap on the cropped live video now moves the mouse and clicks once. **Click once** also works immediately at the current pointer.
7. Use **Disconnect** to release USB. Next time, use **Connect ESP32** to resume. Browser control requires the computer and USB connection. Python is optional for manual control.

## Focus the camera

Remove any protective film. In **Live video**, choose **Focus** for a 2x magnified centre view. This is a local visual aid. It compares contrast around edges in the middle of the image. Keep the same small text in the centre and the lighting steady. Move the camera closer or farther away to find the clearest position. A higher score usually means sharper edges. Compare with **Best** only while viewing the same scene. Confirm with **Capture**.

**Focus** magnifies the image and measures sharpness. It does not drive the lens. Tap **Focus** again to exit. If the camera moved while using iPhone controls, reset the crop with **Full frame** and measure again.

## Use the iPhone keyboard

1. **Upload** the keyboard firmware once. The existing Bluetooth name, **Pico Lab Mouse**, covers both inputs. If the keyboard stays unavailable after upgrading, forget Pico Lab Mouse in the iPhone Bluetooth settings and pair it again.
2. Select a text field in Notes on the phone, either by touch or with the calibrated mouse. Choose **Keyboard** on the Controller. Match the US or German [hardware keyboard layout](https://support.apple.com/guide/iphone/add-or-change-keyboards-iph73b71eb/ios).
3. Type or paste up to 240 characters. Choose **Send text** or press Ctrl+Enter. **Stop** finishes the current key and leaves the rest in the box. The arrow keys, Escape, Tab, Space, Backspace and Enter buttons work immediately. Return to **Mouse** to adjust the pointer.
4. The US layout supports printable ASCII, tabs and line breaks. The German layout supports common punctuation, QWERTZ and German letters including umlauts. Some Option or AltGr symbols, dead keys, emoji and other scripts are unavailable. The entire text is checked before the first key goes out.

The Controller sends key events over USB to the board. It keeps key data out of its serial console and sends no text to the AI helper. The optional desktop Python app provides mouse controls only.

## Click in the video

The camera uses a relative Bluetooth mouse. The cyan ring estimates the pointer position. If the real pointer drifts, choose **Mark pointer again** and tap the actual pointer. Repeat **Measure** if needed. After moving the phone or camera, choose **Full frame** and repeat step 6. Use **Pause** or **Capture** to mark a target without clicking it. For a still image, mark the pointer, measure if needed, select a target and choose **Move to target**. **Click once** sends a separate click.

## Live video and the Code sheet

**Swipe up** in **Controller → Mouse** works without video. On the awake
Lock Screen, use the arrows to line up the pointer with the centre of
the bottom bar. Choose **Swipe up** to pause the preview and drag upward
once from the bottom. If iOS ignores the drag, swipe on the phone.
Enter your passcode directly on the iPhone. The button requires the
updated Chapter 18 firmware.

**Live video** previews the camera over USB even before iPhone pairing. The updated firmware sends 320 x 240 frames over native USB. The Live badge shows measured frame rate and size. Open **USB & iPhone setup** while streaming for JPEG size, request time and throughput. With older TTL firmware, upload the update once and switch to OTG.

The controller skips an occasional damaged preview. Repeated errors pause video. If USB drops, it briefly tries the same OTG port and leaves video paused. Check the phone before sending more input. The controller never replays clicks or keystrokes.

Live preview runs at **1 fps maximum**. The current firmware starts the camera only on an image request. It uses one buffer, stops the sensor clock before sending each image and keeps the clock off for at least one second between images. The sensor still receives power. Earlier firmware can keep capturing while paused. A page refresh alone cannot change firmware on the board.

**Pause** freezes a frame for aiming. **Capture** pauses the stream and takes a 1024 x 768 photo. Video stays on the computer. Only a photo you review and approve can go to the optional AI helper.

In **Code**, use the pencil to edit and the check mark to verify. On GitHub Pages, verification checks the bundled firmware. Use Arduino IDE for changes. The local course server can build edited sketches with its installed toolchain. Run writes the selected sketch directly once the port is selected. Stop releases USB. Open the console to see serial activity.

## Optional AI for the web controller

Install Python 3.10+ with Tk. From the extracted kit folder, run

```powershell
py -m pip install -r requirements.txt
py vision_bridge.py
```

Provide the OpenAI API key in the terminal or set `OPENAI_API_KEY`. Paste **only the session code** into **Find a target with AI**. The helper uses this computer's loopback interface on port 8775 and accepts the published site and the local course on port 8774. Allow local network access in the browser if prompted. Leave the terminal open while using the helper. It works alongside the controller without opening the USB port.

After measuring, describe a target and choose **Review photo**. Approving the request sends the displayed crop and description through the helper to OpenAI. API charges may apply. Check the proposed target before moving. Stop the helper with Ctrl+C to invalidate its session code. Run `py -B -m unittest -v test_camera_mouse test_vision_bridge` to test with synthetic data.

## Try the offline exercise

Extract the complete ZIP. Use [Python for Windows](https://www.python.org/downloads/windows/) 3.10 or later with Tk and the Python launcher. In PowerShell, open the folder containing this file and run

```powershell
py -m pip install -r requirements.txt
py camera_mouse.py --demo
```

1. Click the grey pointer in the photo. Choose **Measure** and mark its new position.
2. Keep the description **The gold Star button** and choose **Find in demo**. A pink ring marks Star.
3. Choose **Move to target**. Check the pointer, then choose **Click once**. The result should read **Hit Star**.
4. Mark the pointer again and try Moon, Leaf or Heart.

The demo uses known positions and a simulated mouse. It works offline without an API key or hardware. Run `py -B -m unittest -v test_camera_mouse` to check the protocol and targeting logic with synthetic images.

## Alternative setup with Arduino IDE and the desktop app

Choose **Disconnect** in the browser before using the port in Arduino IDE or the desktop app. Skip the Arduino upload if the browser already installed the bundled firmware.

Use a stable camera mount. USB supplies power and serial data. The camera board pairs directly with the phone over Bluetooth Low Energy. Leave the Pico and battery disconnected.

1. Connect USB as described above. Follow [Espressif's Arduino IDE setup](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html). Install **esp32 by Espressif Systems 2.0.17** in Boards Manager. Select your COM port and **Core Debug Level → None**.
2. Open `Project_18_S3_Camera_Mouse/Project_18_S3_Camera_Mouse.ino` and select **ESP32S3 Dev Module**. Choose 16 MB flash, QIO 80 MHz, 16M Flash (3MB APP/9.9MB FATFS), OPI PSRAM, **USB Mode** set to **Hardware CDC and JTAG**, **USB CDC On Boot** enabled and **Upload Mode** set to **UART0 / Hardware CDC**. The camera uses the ESP32-S3-EYE pin map.
3. Use **Upload** in Arduino IDE. Press RST if it stays in upload mode. Close Serial Monitor. Keep the USB cable attached.
4. Close the demo. From the extracted folder run `py camera_mouse.py`. Select the same COM port and **Connect**. Opening the port can restart the board.
5. On the unlocked iPhone, turn on Bluetooth and go to **Settings → Accessibility → Touch → AssistiveTouch**. Enable AssistiveTouch. Keep **Dwell Control** off to prevent clicks while hovering. Choose **Devices → Bluetooth Devices → Pico Lab Mouse**. See [Apple's pointer setup](https://support.apple.com/en-us/111775).
6. Open [Practice](https://reisenmiao.github.io/pico-lab/?project=18&sheet=practice) on your iPhone. Move the floating AssistiveTouch menu clear of the targets.

## Find a button with the desktop app and OpenAI API

1. Mount the camera directly above the iPhone. Keep the lens parallel to the display and reduce glare. Choose **Capture**. Use **Rotate** until the screen is upright. Drag across the display from just inside its upper left corner to its lower right. **Full frame** clears the crop and calibration.
2. If the pointer is hidden, nudge it with an arrow. Mark its centre in the photo. Choose **Measure** and mark the new position. The app divides the observed horizontal travel by 36 mouse counts. This estimates movement on both axes. Keep the camera and phone still.
3. Describe one visible control, for example “The gold Star button”. Choose **Review and send to OpenAI**. Supply an [OpenAI API key](https://platform.openai.com/api-keys) when prompted. Check the crop and description before approving the request. Live requests need internet access and may incur API charges.
4. Check the suggested pink target. If correct, choose **Move to target**. Check the pointer on the actual iPhone. Use the arrows for small corrections. **Click once** asks you to confirm the click. Verify **Last hit** on the phone.
5. For a new target, mark the current pointer in the latest photo and repeat from step 3. If the screen has changed, take a fresh photo first.

The computer sends the approved crop and description over HTTPS to the [OpenAI Responses API](https://developers.openai.com/api/docs/guides/images-vision). It uses `gpt-5.4-mini` by default. To change it, set `OPENAI_MODEL` to a model that supports both image input and [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs). The response contains a match flag and coordinates in the range 0–1000. The model has no device tools.

The key is used on the computer to authenticate with OpenAI. Enter it for one request or use the `OPENAI_API_KEY` environment variable. Keep it out of the sketch, browser and shared files. The app keeps photos in memory and requests `store: false`. Hide notifications and avoid sensitive information, logins, purchases and payments.

## If something goes wrong

- **No COM port or no reply** — Check the data cable and select the left OTG port. Close Serial Monitor and other serial apps. Reset the board, then reconnect.
- **No camera image** — Disconnect USB before checking the ribbon latch. Check the camera pin map and the OPI PSRAM setting for the ESP32-S3-CAM N16R8.
- **Waiting for iPhone** — Check pairing, then choose Capture again. If needed, forget the device on the iPhone, reset the board and pair again.
- **Pointer overshoots** — Adjust [Tracking Sensitivity](https://support.apple.com/guide/iphone/assistivetouch-iph96b21954/ios). Recalibrate away from the screen edges. Relative motion can vary with speed. Always verify on the phone.
- **No match** — Improve focus and lighting, crop again and use a unique button label. Do not send a click based on an uncertain target.
- **Stop** — Choose Disconnect or unplug USB. Turn off AssistiveTouch if you no longer need it.
