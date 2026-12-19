// Pico Lab 19 | iPhone controls | ESP32-S3-CAM N16R8 + OV5640 | Arduino ESP32 2.0.17
// ESP32S3 Dev Module, 16 MB flash, QIO 80 MHz, 16M Flash (3MB APP/9.9MB FATFS),
// OPI PSRAM, Hardware CDC and JTAG, USB CDC On Boot enabled, Core Debug Level None.
// Connect the left USB-C port marked OTG. One BLE device provides mouse and keyboard.
// FRAME and SHOT leave XCLK off for at least one second between images.
// The sensor still has power. Stop using hardware that gets unusually hot.
// Only the desktop helper talks to the vision API. No API key goes on this board.
#include <Arduino.h>

#if !defined(CONFIG_IDF_TARGET_ESP32S3)
#error "Select ESP32S3 Dev Module for the dual USB-C ESP32-S3-CAM."
#elif !ARDUINO_USB_MODE || !ARDUINO_USB_CDC_ON_BOOT
#error "Select Hardware CDC and JTAG and enable USB CDC On Boot for the OTG port."
#elif !defined(BOARD_HAS_PSRAM) || !defined(CONFIG_SPIRAM_MODE_OCT)
#error "Select OPI PSRAM for the N16R8 module."
#endif

#include <esp_camera.h>
#include <esp_log.h>
#include <hal/usb_serial_jtag_ll.h>
#include <BLEDevice.h>
#include <BLEHIDDevice.h>
#include <BLE2902.h>
#include <BLESecurity.h>

const char mouseName[] = "Pico Lab Mouse";
BLECharacteristic* mouseInput;
BLE2902* subscription;
BLECharacteristic* keyboardInput;
BLE2902* keyboardSubscription;
volatile bool connected = false, advertiseAgain = false;
constexpr uint8_t cameraClockPin = 15;  // XCLK on the ESP32-S3-EYE pin map.
constexpr uint32_t cameraRestMs = 1000;
bool cameraReady = false, cameraFault = false;
uint32_t cameraStoppedMs = 0;

// HID report 1 contains three button bits, five padding bits and two signed
// relative axes. The BLE report reference carries the ID outside the payload.
uint8_t reportMap[] = {
  0x05, 0x01, 0x09, 0x02, 0xA1, 0x01, 0x85, 0x01,  // Mouse
  0x09, 0x01, 0xA1, 0x00,                          // Pointer
  0x05, 0x09, 0x19, 0x01, 0x29, 0x03,              // Buttons 1 to 3
  0x15, 0x00, 0x25, 0x01, 0x95, 0x03, 0x75, 0x01, 0x81, 0x02,
  0x95, 0x01, 0x75, 0x05, 0x81, 0x03,              // Padding
  0x05, 0x01, 0x09, 0x30, 0x09, 0x31,              // X and Y
  0x15, 0x81, 0x25, 0x7F, 0x75, 0x08, 0x95, 0x02, 0x81, 0x06,
  0xC0, 0xC0,

  // Report 2 uses the standard eight-byte keyboard layout and one LED output byte.
  0x05, 0x01, 0x09, 0x06, 0xA1, 0x01, 0x85, 0x02,  // Keyboard
  0x05, 0x07, 0x19, 0xE0, 0x29, 0xE7,              // Eight modifier bits
  0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95, 0x08, 0x81, 0x02,
  0x75, 0x08, 0x95, 0x01, 0x81, 0x01,              // Reserved byte
  0x05, 0x08, 0x19, 0x01, 0x29, 0x05,              // Keyboard LEDs
  0x75, 0x01, 0x95, 0x05, 0x91, 0x02,
  0x75, 0x03, 0x95, 0x01, 0x91, 0x01,
  0x05, 0x07, 0x19, 0x00, 0x29, 0x65,              // Six key slots
  0x15, 0x00, 0x25, 0x65, 0x75, 0x08, 0x95, 0x06, 0x81, 0x00,
  0xC0
};

class PhoneConnection : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { connected = true; }
  void onDisconnect(BLEServer*) override {
    connected = false;
    subscription->setNotifications(false);
    keyboardSubscription->setNotifications(false);
    advertiseAgain = true;
  }
};

// Arduino ESP32 2.0.17 calls onStatus inside notify(). This confirms that
// the BLE stack accepted a report. Check the actual pointer on the phone.
class ReportStatus : public BLECharacteristicCallbacks {
public:
  bool queued = false;
  void onStatus(BLECharacteristic*, Status status, uint32_t) override {
    queued = status == SUCCESS_NOTIFY;
  }
};
ReportStatus delivery, keyboardDelivery;

void startMouse() {
  BLEDevice::init(mouseName);
  BLEDevice::setEncryptionLevel(ESP_BLE_SEC_ENCRYPT);
  BLESecurity security;
  security.setAuthenticationMode(ESP_LE_AUTH_REQ_SC_BOND);
  security.setCapability(ESP_IO_CAP_NONE);
  security.setInitEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);
  security.setRespEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);

  BLEServer* server = BLEDevice::createServer();
  BLEHIDDevice* hid = new BLEHIDDevice(server);
  mouseInput = hid->inputReport(1);
  uint8_t neutral[3] = {};
  mouseInput->setValue(neutral, sizeof(neutral));
  mouseInput->setCallbacks(&delivery);
  subscription = static_cast<BLE2902*>(mouseInput->getDescriptorByUUID(BLEUUID((uint16_t)0x2902)));
  // HID reports share UUID 0x2A4D. Keep each characteristic and its own CCCD.
  keyboardInput = hid->inputReport(2);
  uint8_t noKeys[8] = {};
  keyboardInput->setValue(noKeys, sizeof(noKeys));
  keyboardInput->setCallbacks(&keyboardDelivery);
  keyboardSubscription = static_cast<BLE2902*>(keyboardInput->getDescriptorByUUID(BLEUUID((uint16_t)0x2902)));
  uint8_t leds = 0;
  hid->outputReport(2)->setValue(&leds, 1);
  server->setCallbacks(new PhoneConnection());
  hid->manufacturer()->setValue("Pico Lab");  // Create the optional characteristic first.
  hid->pnp(0x01, 0xE502, 0x1200, 0x0002);
  hid->hidInfo(0, 0x02);
  hid->reportMap(reportMap, sizeof(reportMap));
  hid->startServices();
  hid->setBatteryLevel(100);  // USB powered

  BLEAdvertisementData data;
  data.setFlags(0x06);
  data.setAppearance(0x03C2);  // Keep the mouse appearance for AssistiveTouch.
  data.setCompleteServices(BLEUUID((uint16_t)0x1812));
  data.setName(mouseName);
  BLEDevice::getAdvertising()->setScanResponse(false);
  BLEDevice::getAdvertising()->setAdvertisementData(data);
  BLEDevice::startAdvertising();
}

bool startCamera() {
  if (!psramFound()) return false;
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
  // CAMERA_MODEL_ESP32S3_EYE pinout. Camera Y2 through Y9 map to D0 through D7.
  c.pin_pwdn = -1;
  c.pin_reset = -1;
  c.pin_xclk = cameraClockPin;
  c.pin_sccb_sda = 4;
  c.pin_sccb_scl = 5;
  c.pin_d0 = 11; c.pin_d1 = 9;  c.pin_d2 = 8;  c.pin_d3 = 10;
  c.pin_d4 = 12; c.pin_d5 = 18; c.pin_d6 = 17; c.pin_d7 = 16;
  c.pin_vsync = 6;
  c.pin_href = 7;
  c.pin_pclk = 13;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_JPEG;
  c.frame_size = FRAMESIZE_XGA;  // 1024 x 768
  c.jpeg_quality = 10;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  // Hold the only buffer until XCLK is off so the driver cannot start
  // another capture while the PC is receiving the current JPEG.
  c.fb_count = 1;
  c.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  if (esp_camera_init(&c) != ESP_OK) return false;
  sensor_t* sensor = esp_camera_sensor_get();
  if (!sensor || sensor->id.PID != OV5640_PID) {
    esp_camera_deinit();
    return false;
  }
  return true;
}

// Change only OV5640 SYSTEM_CTRL0 bit 6 (software sleep), never bit 7 (reset).
// SCCB needs the camera clock running on both sides of the sleep interval.
bool setCameraSleep(bool asleep) {
  sensor_t* sensor = esp_camera_sensor_get();
  if (!sensor || sensor->id.PID != OV5640_PID || !sensor->set_reg ||
      sensor->set_reg(sensor, 0x3008, 0x40, asleep ? 0x40 : 0) != 0) {
    cameraFault = true;  // Keep the clock low and reject further captures.
    return false;
  }
  if (!asleep) delay(10);
  return true;
}

// On this S3 the LCD_CAM peripheral supplies XCLK even with no USB reader.
// Detach it from the sensor and hold the pin low. There is no PWDN pin.
void stopCameraClock() {
  if (cameraReady && !cameraFault) setCameraSleep(true);
  pinMatrixOutDetach(cameraClockPin, false, false);
  pinMode(cameraClockPin, OUTPUT);
  digitalWrite(cameraClockPin, LOW);
  cameraStoppedMs = millis();
}

// A USB reset invalidates the current request. The core's passive SOF monitor
// can briefly report a missing host, so allow a few bus frames to recover.
bool usbPresent() {
  for (int retry = 0; retry <= 8; ++retry) {
    if (USB_SERIAL_JTAG.int_raw.usb_bus_reset_int_raw) return false;
    if (HWCDC::isPlugged()) return true;
    if (retry < 8) delay(1);
  }
  return false;
}

bool wakeCamera() {
  if (cameraFault) return false;
  if (!cameraReady) {
    // Allocate the driver and PSRAM buffers only on the first image request.
    cameraReady = startCamera();
    if (!cameraReady) {
      cameraFault = true;
      stopCameraClock();
      return false;
    }
  } else {
    // Include USB transfer time in the quiet interval. Even a client
    // requesting consecutive frames cannot keep the clock running.
    const uint32_t elapsed = millis() - cameraStoppedMs;
    if (elapsed < cameraRestMs) delay(cameraRestMs - elapsed);
    if (!usbPresent()) return false;
    pinMatrixOutAttach(cameraClockPin, CAM_CLK_IDX, false, false);
    delay(10);
    if (!setCameraSleep(false)) {
      stopCameraClock();
      return false;
    }
  }
  return true;
}

// One command at a time. Use the S3 USB Serial/JTAG FIFO directly to avoid
// the HWCDC 2.0.17 TX interrupt race and a second queue of stale JPEG bytes.
bool usbWrite(const uint8_t* data, size_t length) {
  constexpr size_t packet = USB_SERIAL_JTAG_PACKET_SZ_BYTES;
  const uint32_t started = millis();
  uint32_t lastProgress = started, lastYield = started;
  while (length) {
    const uint32_t now = millis();
    if (now - started >= 12000 || now - lastProgress >= 1500 || !usbPresent()) return false;
    // Finish each reply with a short packet, even for multiples of 64.
    // This lets the host complete a bulk read without waiting for more data.
    const size_t count = length > packet ? packet : length == packet ? packet - 1 : length;
    const size_t written = usb_serial_jtag_ll_write_txfifo(data, count);
    if (written) {
      usb_serial_jtag_ll_txfifo_flush();
      data += written;
      length -= written;
      lastProgress = now;
    }
    if (now - lastYield >= 4 || (!written && now - lastProgress >= 1)) {
      delay(1);
      lastYield = millis();
    } else if (!written) {
      delayMicroseconds(10);
    }
  }
  return true;
}

bool reply(const char* line) {
  return usbWrite((const uint8_t*)line, strlen(line));
}

// A queued buffer can still hold an old frame even when its width/height
// metadata already reflects the new sensor mode. Read the actual JPEG's SOF.
bool matchesPhoto(const camera_fb_t* frame, bool preview) {
  const uint8_t* data = frame->buf;
  const size_t len = frame->len;
  if (!data || len < 100 || len > 600000 || data[0] != 0xFF || data[1] != 0xD8 ||
      data[len - 2] != 0xFF || data[len - 1] != 0xD9) return false;
  size_t i = 2;
  while (i < len && data[i] == 0xFF) {
    while (i < len && data[i] == 0xFF) ++i;
    if (i + 3 > len) return false;
    const uint8_t marker = data[i++];
    const size_t size = (data[i] << 8) | data[i + 1];
    if (size < 2 || i + size > len || marker == 0xDA) return false;
    if (marker == 0xC0) {
      if (size < 8) return false;
      const int height = (data[i + 3] << 8) | data[i + 4];
      const int width = (data[i + 5] << 8) | data[i + 6];
      return preview ? width == 320 && height == 240 : width == 1024 && height == 768;
    }
    i += size;
  }
  return false;
}

// FRAME and SHOT each return one JPEG. The host chooses when to request another.
void sendPhoto(bool preview) {
  if (!usbPresent()) return;
  const bool coldStart = !cameraReady;
  if (!wakeCamera()) {
    reply("ERR Camera unavailable. Disconnect and check the OV5640 and OPI PSRAM.\n");
    return;
  }
  static framesize_t activeSize = FRAMESIZE_XGA;
  const framesize_t requested = preview ? FRAMESIZE_QVGA : FRAMESIZE_XGA;
  const bool switching = requested != activeSize;
  if (switching) {
    sensor_t* sensor = esp_camera_sensor_get();
    if (!sensor || sensor->set_framesize(sensor, requested) != 0 ||
        sensor->set_quality(sensor, preview ? 20 : 10) != 0) {
      activeSize = FRAMESIZE_INVALID;  // Retry both settings on the next request.
      stopCameraClock();
      reply("ERR Camera mode change failed\n");
      return;
    }
    activeSize = requested;
  }
  // Allow exposure and size changes to settle. Between previews the only
  // buffer was held until XCLK stopped, so there is no queued old JPEG.
  const int discard = coldStart || switching || !preview ? 2 : 0;
  for (int attempt = 0; attempt < discard + 4; ++attempt) {
    if (!usbPresent()) break;
    camera_fb_t* frame = esp_camera_fb_get();
    if (!frame) break;
    if (attempt >= discard && matchesPhoto(frame, preview)) {
      stopCameraClock();
      if (cameraFault) {
        esp_camera_fb_return(frame);
        reply("ERR Camera sleep failed. Disconnect the board.\n");
        return;
      }
      char header[24];
      snprintf(header, sizeof(header), "JPEG %u\n", (unsigned)frame->len);
      // Never append an error message to an interrupted binary reply.
      if (reply(header)) usbWrite(frame->buf, frame->len);
      esp_camera_fb_return(frame);
      return;
    }
    esp_camera_fb_return(frame);
  }
  stopCameraClock();
  reply("ERR Capture failed\n");
}

bool mouseReady() {
  return connected && subscription->getNotifications();
}

bool keyboardReady() {
  return connected && keyboardSubscription->getNotifications();
}

bool reportKeyboard(uint8_t modifier, uint8_t usage) {
  // Always update the readable value, including a release during disconnect.
  uint8_t bytes[8] = {modifier, 0, usage};
  keyboardInput->setValue(bytes, sizeof(bytes));
  if (!keyboardReady()) return false;
  keyboardDelivery.queued = false;
  keyboardInput->notify();
  delay(20);
  return keyboardDelivery.queued && keyboardReady();
}

bool tapKey(uint8_t modifier, uint8_t usage) {
  if (!keyboardReady()) return false;
  // The serial loop cannot start another command between press and release.
  // Never replay a press, even if its delivery status is uncertain.
  const bool pressed = reportKeyboard(modifier, usage);
  bool released = reportKeyboard(0, 0);
  for (int retry = 0; !released && keyboardReady() && retry < 2; ++retry) {
    released = reportKeyboard(0, 0);
  }
  return pressed && released;
}

// Each field is a canonical, unsigned, one- or two-digit decimal number.
bool keyNumber(const char*& p, uint8_t& value) {
  if (*p < '0' || *p > '9') return false;
  value = *p++ - '0';
  if (value && *p >= '0' && *p <= '9') value = 10 * value + (*p++ - '0');
  return true;
}

bool reportMouse(uint8_t buttons, int x, int y) {
  uint8_t bytes[] = {buttons, (uint8_t)x, (uint8_t)y};
  mouseInput->setValue(bytes, sizeof(bytes));
  if (!mouseReady()) return false;
  delivery.queued = false;
  mouseInput->notify();
  delay(20);
  return delivery.queued && mouseReady();
}

bool releaseMouse() {
  // Always clear the readable button state, even after losing USB or BLE.
  bool released = reportMouse(0, 0, 0);
  if (!released && mouseReady()) released = reportMouse(0, 0, 0);
  return released;
}

bool swipeUp() {
  // Relative pointer only. Keep the user's horizontal position and move
  // to the bottom edge before pressing. The camera is never requested.
  if (!mouseReady()) return false;
  for (int step = 0; step < 20; ++step) {
    if (!usbPresent() || !reportMouse(0, 0, 100)) return false;
  }
  if (!usbPresent()) return false;
  bool ok = reportMouse(1, 0, 0);
  for (int step = 0; ok && step < 18; ++step) {
    ok = usbPresent() && reportMouse(1, 0, -20);
  }
  // Never repeat a press or drag on error. Only the release may retry.
  const bool released = releaseMouse();
  return ok && released;
}

bool moveMouse(int x, int y) {
  while (x || y) {
    const int dx = constrain(x, -6, 6), dy = constrain(y, -6, 6);
    if (!usbPresent() || !reportMouse(0, dx, dy)) return false;
    x -= dx;
    y -= dy;
  }
  return mouseReady();
}

bool parseAxis(const char*& p, int& value) {
  bool negative = *p == '-';
  if (negative) ++p;
  if (*p < '0' || *p > '9') return false;
  int n = 0;
  while (*p >= '0' && *p <= '9') {
    n = 10 * n + (*p++ - '0');
    if (n > 1200) return false;
  }
  value = negative ? -n : n;
  return true;
}

void command(const char* line) {
  if (!strcmp(line, "HELLO")) {
    // Keep the CAM18 wire identifier for existing web and desktop clients.
    reply(mouseReady() ? "CAM18 1 READY\n" : "CAM18 1 WAIT\n");
    return;
  }
  if (!strcmp(line, "KBD")) {
    reply(keyboardReady() ? "KBD READY\n" : "KBD WAIT\n");
    return;
  }
  if (!strncmp(line, "KEY ", 4)) {
    const char* p = line + 4;
    uint8_t modifier, usage;
    if (!keyNumber(p, modifier) || *p++ != ' ' || !keyNumber(p, usage) || *p ||
        !(modifier == 0 || modifier == 2 || modifier == 8 || modifier == 10) ||
        !((usage >= 4 && usage <= 56 && usage != 50) || (usage >= 79 && usage <= 82))) {
      reply("ERR Invalid key\n");
      return;
    }
    reply(tapKey(modifier, usage) ? "OK\n" : "ERR Check keyboard pairing and input\n");
    return;
  }
  if (!strcmp(line, "SHOT")) {
    sendPhoto(false);
    return;
  }
  if (!strcmp(line, "FRAME")) {
    sendPhoto(true);
    return;
  }
  bool ok;
  int x, y;
  const char* p = line + 5;
  if (!strncmp(line, "MOVE ", 5) && parseAxis(p, x) && *p++ == ' ' && parseAxis(p, y) && !*p) {
    ok = moveMouse(x, y);
  } else if (!strcmp(line, "SWIPE_UP")) {
    ok = swipeUp();
  } else if (!strcmp(line, "CLICK")) {
    // A movement never clicks. The user must request each press separately.
    bool pressed = reportMouse(1, 0, 0);
    bool released = releaseMouse();
    ok = pressed && released;
  } else {
    reply("ERR Bad command\n");
    return;
  }
  reply(ok ? "OK\n" : "ERR Check mouse pairing and pointer\n");
}

void setup() {
  stopCameraClock();
  // This sketch owns both directions on the native port. Do not start
  // Serial.begin() or print debug logs into the binary image stream.
  esp_log_level_set("*", ESP_LOG_NONE);
  usb_serial_jtag_ll_enable_bus_clock(true);
  // Keep the S3's internal PHY on USB Serial/JTAG, as in HWCDC::begin().
  USB_SERIAL_JTAG.conf0.phy_sel = 0;
  USB_SERIAL_JTAG.conf0.pad_pull_override = 0;
  USB_SERIAL_JTAG.conf0.dp_pullup = 1;
  USB_SERIAL_JTAG.conf0.usb_pad_enable = 1;
  usb_serial_jtag_ll_disable_intr_mask(USB_SERIAL_JTAG_LL_INTR_MASK);
  startMouse();
}

void loop() {
  if (advertiseAgain) {
    advertiseAgain = false;
    BLEDevice::startAdvertising();
  }
  // Reject the whole line on overflow or binary input, including a bad prefix.
  static char line[32];
  static unsigned used = 0;
  static bool invalid = false;
  if (USB_SERIAL_JTAG.int_raw.usb_bus_reset_int_raw) {
    usb_serial_jtag_ll_clr_intsts_mask(USB_SERIAL_JTAG_INTR_BUS_RESET);
    used = 0;
    invalid = false;
  }
  uint8_t c;
  while (usb_serial_jtag_ll_read_rxfifo(&c, 1) == 1) {
    if (c == '\n') {
      if (used && line[used - 1] == '\r') --used;
      line[used] = '\0';
      if (invalid) reply("ERR Bad command\n");
      else if (usbPresent()) command(line);
      memset(line, 0, sizeof(line));
      used = 0;
      invalid = false;
    } else if (used >= sizeof(line) - 1 || (c != '\r' && (c < 32 || c > 126))) {
      invalid = true;
    } else {
      line[used++] = (char)c;
    }
  }
  delay(2);
}
