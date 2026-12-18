# Pico Lab 18 · ESP32-CAM iPhone mouse

Use the OV2640 to photograph your own iPhone screen. A vision model suggests a point in the photo. The desktop app lets you move the iPhone pointer, check the result, then send a single left click. You can practise offline first.

[Course chapter](https://reisenmiao.github.io/pico-lab/?project=18) · [Practice targets for iPhone](https://reisenmiao.github.io/pico-lab/?project=18&sheet=practice)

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

## Connect the camera and iPhone

Use an AI-Thinker ESP32-CAM with PSRAM and OV2640, an ESP32-CAM-MB USB programmer, a data cable, a stable camera mount and a computer. The MB board supplies power and serial data. The camera board pairs directly with the phone over Bluetooth Low Energy. Leave the Pico and battery disconnected.

1. With USB unplugged, match the pin labels on both boards and seat the ESP32-CAM on the programmer. See the included circuit diagram. Connect the programmer to the computer.
2. Follow [Espressif's Arduino IDE setup](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html). In Boards Manager install **esp32 by Espressif Systems 2.0.17**. The sketch uses this version's bundled BLE and camera libraries. Select **AI Thinker ESP32-CAM**, the programmer's COM port and **Core Debug Level → None**. The board profile enables PSRAM.
3. Open `Project_18_Camera_Mouse/Project_18_Camera_Mouse.ino` and use **Upload** in Arduino IDE. Press RST if it stays in upload mode. Close Serial Monitor. Keep the USB cable attached.
4. Close the demo. From the extracted folder run `py camera_mouse.py`. Select the same COM port and **Connect**. Opening the port can restart the board.
5. On the unlocked iPhone, turn on Bluetooth and go to **Settings → Accessibility → Touch → AssistiveTouch**. Enable AssistiveTouch. Keep **Dwell Control** off to prevent clicks while hovering. Choose **Devices → Bluetooth Devices → Pico Lab Mouse**. See [Apple's pointer setup](https://support.apple.com/en-us/111775).
6. Open [Practice](https://reisenmiao.github.io/pico-lab/?project=18&sheet=practice) on your iPhone. Move the floating AssistiveTouch menu clear of the targets.

## Find a button with the OpenAI API

1. Mount the camera directly above the iPhone. Keep the lens parallel to the display and reduce glare. Choose **Capture**. Use **Rotate** until the screen is upright. Drag across the display from just inside its upper left corner to its lower right. **Full frame** clears the crop and calibration.
2. If the pointer is hidden, nudge it with an arrow. Mark its centre in the photo. Choose **Measure** and mark the new position. The app divides the observed horizontal travel by 36 mouse counts. This estimates movement on both axes. Keep the camera and phone still.
3. Describe one visible control, for example “The gold Star button”. Choose **Review and send to OpenAI**. Supply an [OpenAI API key](https://platform.openai.com/api-keys) when prompted. Check the crop and description before approving the request. Live requests need internet access and may incur API charges.
4. Check the suggested pink target. If correct, choose **Move to target**. Check the pointer on the actual iPhone. Use the arrows for small corrections. **Click once** asks you to confirm the click. Verify **Last hit** on the phone.
5. For a new target, mark the current pointer in the latest photo and repeat from step 3. If the screen has changed, take a fresh photo first.

The computer sends the approved crop and description over HTTPS to the [OpenAI Responses API](https://developers.openai.com/api/docs/guides/images-vision). It uses `gpt-5.4-mini` by default. To change it, set `OPENAI_MODEL` to a model that supports both image input and [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs). The response contains a match flag and coordinates in the range 0–1000. The model has no device tools.

The key is used on the computer to authenticate with OpenAI. Enter it for one request or use the `OPENAI_API_KEY` environment variable. Keep it out of the sketch, browser and shared files. The app keeps photos in memory and requests `store: false`. Hide notifications and avoid sensitive information, logins, purchases and payments.

## If something goes wrong

- **No COM port or no reply** — Check the USB data cable and programmer driver. Close Serial Monitor and other serial apps. Reset the board, then reconnect.
- **No camera image** — Disconnect USB before checking the ribbon latch. Confirm the AI Thinker board selection and a PSRAM-equipped module.
- **Waiting for iPhone** — Check pairing, then choose Capture again. If needed, forget the device on the iPhone, reset the board and pair again.
- **Pointer overshoots** — Adjust [Tracking Sensitivity](https://support.apple.com/guide/iphone/assistivetouch-iph96b21954/ios). Recalibrate away from the screen edges. Relative motion can vary with speed. Always verify on the phone.
- **No match** — Improve focus and lighting, crop again and use a unique button label. Do not send a click based on an uncertain target.
- **Stop** — Choose Disconnect or unplug USB. Turn off AssistiveTouch if you no longer need it.
