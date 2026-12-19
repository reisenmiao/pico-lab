# Pico Lab 18 · USB camera

Use your **diymore ESP32-S3-CAM N16R8** with an **OV5640** as a USB webcam. The [Chapter 18 Controller](https://reisenmiao.github.io/pico-lab/?project=18&sheet=controller) also crops a phone display from live video. Processing stays in your browser. The camera needs one cable and no Wi-Fi, Bluetooth or AI service.

The kit `Project_18_Kit.zip` includes the quick guide `Project_18_Camera_Only.pdf`, the board photo `ESP32-S3-USB.png` and the Arduino source folder `Project_18_S3_Camera_Only`.

If the camera or board becomes unusually hot, unplug it if safe and stop using it. Have it inspected or replaced before reconnecting. Never power a suspect board to try a firmware update.

## Connect and install

1. Face the lens toward you with both sockets at the bottom. Connect a USB-C data cable to **OTG on the left, below RST**. Leave TTL empty. See the [Circuit sheet](https://reisenmiao.github.io/pico-lab/?project=18&sheet=circuit).
2. If **Pico Lab OV5640** is already available in camera apps, try **Live video** first. To install or update the firmware, back up your board, close webcam apps and release the serial port.
3. Open [Controller and Code](https://reisenmiao.github.io/pico-lab/?project=18&sheet=controller,code) in desktop Chrome or Edge. Hold **BOOT**, tap **RST**, then release **BOOT**. Choose **Connect ESP32** and select **Espressif USB JTAG/serial**.
4. Choose **Upload** to replace the board program immediately with the bundled camera firmware. Keep USB connected until verification finishes. On **Code**, the progress bar appears above Terminal. Choose **Previous** or **Next** to read the log, or **Last** to follow it.

## View the camera

After reset the board provides two video connections on the same OTG cable. Use one at a time.

* **Webcam** — Choose **Live video** or **Capture**, allow camera access and select **Pico Lab OV5640** if prompted. You can also select this webcam in a desktop camera app.
* **Direct USB** — Choose **Connect ESP32**, select the board’s **USB Serial Device** and start **Live video**. Choose **Disconnect** to return to the webcam.

Both use 640 × 480 JPEG frames and target 24 fps. The live badge shows the measured rate, which depends on the scene, lighting and USB host. **Pause** stops the preview. **Capture** keeps one frame and stops video.

## Read a phone screen

1. Keep the display lit and fit all four edges in the frame. Use a dark background and keep the lens parallel to the screen.
2. **Auto crop** starts on. It looks for a bright phone display, straightens its edges and uses the notch to find the top. If the screen is sideways or upside down, use **Rotate**. **Unmirror** starts on for the mirrored camera view. Switch it off if the text reads backwards.
3. If the display is too dark, partly hidden or surrounded by glare, reposition the camera. Turn **Auto crop** off to see the full frame. The browser applies these corrections locally, so other webcam apps still receive the original video.
4. Check the preview and choose **Save JPEG** to download the corrected view. The cropped image dimensions depend on how much of the frame the phone occupies.

## Focus the camera

Remove any protective film. In **Live video**, choose **Focus** for a 2x magnified centre view. This is a local visual aid. It compares contrast around edges in the middle of the image. Keep the same small text in the centre and the lighting steady. Move the camera closer or farther away to find the clearest position. A higher score usually means sharper edges. Compare with **Best** only while viewing the same scene. Confirm with **Capture**.

**Focus** magnifies the image and measures sharpness. It does not drive the lens. Tap **Focus** again to exit.

## Troubleshoot video

* **No image** — Close other camera apps. Check OTG and try the other video connection. Disconnect power before checking the ribbon latch.
* **Black or stalled webcam** — The browser holds the last good picture during brief blackouts and stops after three seconds of solid black or eight seconds without frames. Check lighting, clear the lens and restart **Live video**.
* **Missing upload port** — Pause video and choose **Disconnect**. Hold **BOOT**, tap **RST**, release **BOOT** and select **Espressif USB JTAG/serial**. The serial video port cannot write firmware.

While streaming, the sensor runs continuously. When requests stop the firmware puts the sensor into standby and stops its clock. Standby still supplies power to the camera.

## Build the camera sketch

Extract the kit and keep `uvc_video.c` beside `Project_18_S3_Camera_Only.ino` inside the sketch folder. In Arduino IDE use **ESP32S3 Dev Module** with Arduino-ESP32 2.0.17, 16 MB flash, QIO 80 MHz, 16M Flash (3MB APP/9.9MB FATFS), OPI PSRAM, **USB-OTG (TinyUSB)** and **USB CDC On Boot** disabled.

On the local course server, **Run** builds and uploads the sketch on **Code**. On GitHub Pages, use Arduino IDE for edited sketches.

### Camera code examples

* [Espressif's camera driver](https://github.com/espressif/esp32-camera#examples) shows how to take a JPEG and release its frame buffer.
* [CameraWebServer for Arduino-ESP32 2.0.17](https://github.com/espressif/arduino-esp32/blob/2.0.17/libraries/ESP32/examples/Camera/CameraWebServer/CameraWebServer.ino) demonstrates camera setup and Wi-Fi streaming. Compare the [ESP32-S3-EYE pin map](https://github.com/espressif/arduino-esp32/blob/2.0.17/libraries/ESP32/examples/Camera/CameraWebServer/camera_pins.h#L257-L275) with the sketch.
* [Webcam-ESP32](https://github.com/LK-Hour/Webcam-ESP32/blob/main/main/usb_webcam_main.c) supplies the [N16R8 camera pin map and streaming settings](https://github.com/LK-Hour/Webcam-ESP32/blob/main/sdkconfig.defaults) used here. The companion driver adapts [TinyUSB 0.16.0](https://github.com/hathach/tinyusb/blob/0.16.0/src/class/video/video_device.c) under its MIT license.
