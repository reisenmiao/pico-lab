// Pico Lab 18 | ESP32-S3-CAM N16R8 + OV2640 | Arduino ESP32 2.0.17
// ESP32S3 Dev Module, 16 MB flash, QIO 80 MHz, 16M Flash (3MB APP/9.9MB FATFS),
// OPI PSRAM, USB CDC On Boot disabled, Core Debug Level None.
// Use the TTL USB-C port (CH340, UART0). One BLE device provides mouse and keyboard.
// Only the desktop helper talks to the vision API. No API key goes on this board.
#include <Arduino.h>

#if !defined(CONFIG_IDF_TARGET_ESP32S3)
#error "Select ESP32S3 Dev Module for the dual USB-C ESP32-S3-CAM."
#elif ARDUINO_USB_CDC_ON_BOOT
#error "Disable USB CDC On Boot to use Serial on the TTL port."
#elif !defined(BOARD_HAS_PSRAM) || !defined(CONFIG_SPIRAM_MODE_OCT)
#error "Select OPI PSRAM for the N16R8 module."
#endif

#include <esp_camera.h>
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
bool cameraReady = false;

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
  // CAMERA_MODEL_ESP32S3_EYE pinout. OV2640 Y2 through Y9 map to D0 through D7.
  c.pin_pwdn = -1;
  c.pin_reset = -1;
  c.pin_xclk = 15;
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
  c.fb_count = 1;
  c.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  return esp_camera_init(&c) == ESP_OK;
}

// FRAME and SHOT each return one JPEG. The host chooses when to request another.
void sendPhoto(bool preview) {
  if (!cameraReady) {
    Serial.print("ERR Check OV2640 ribbon and PSRAM\n");
    return;
  }
  static framesize_t activeSize = FRAMESIZE_XGA;
  const framesize_t requested = preview ? FRAMESIZE_QVGA : FRAMESIZE_XGA;
  // Hold the only buffer while switching modes so it cannot be refilled
  // during the change. Keep the smaller 320 x 240 mode between previews.
  camera_fb_t* frame = esp_camera_fb_get();
  if (frame && requested != activeSize) {
    sensor_t* sensor = esp_camera_sensor_get();
    if (!sensor || sensor->set_framesize(sensor, requested) != 0 ||
        sensor->set_quality(sensor, preview ? 20 : 10) != 0) {
      activeSize = FRAMESIZE_INVALID;  // Retry both settings on the next request.
      esp_camera_fb_return(frame);
      Serial.print("ERR Camera mode change failed\n");
      return;
    }
    activeSize = requested;
    esp_camera_fb_return(frame);
    frame = esp_camera_fb_get();
  }
  // Discard the queued frame or the first frame after changing sensor settings.
  if (frame) {
    esp_camera_fb_return(frame);
    frame = esp_camera_fb_get();
  }
  if (!frame) {
    Serial.print("ERR Capture failed\n");
    return;
  }
  Serial.printf("JPEG %u\n", (unsigned)frame->len);
  Serial.write(frame->buf, frame->len);  // Exact byte count, no trailing newline
  esp_camera_fb_return(frame);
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
  if (!mouseReady()) return false;
  uint8_t bytes[] = {buttons, (uint8_t)x, (uint8_t)y};
  mouseInput->setValue(bytes, sizeof(bytes));
  delivery.queued = false;
  mouseInput->notify();
  delay(20);
  return delivery.queued && mouseReady();
}

bool moveMouse(int x, int y) {
  while (x || y) {
    const int dx = constrain(x, -6, 6), dy = constrain(y, -6, 6);
    if (!reportMouse(0, dx, dy)) return false;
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
    Serial.print(mouseReady() ? "CAM18 1 READY\n" : "CAM18 1 WAIT\n");
    return;
  }
  if (!strcmp(line, "KBD")) {
    Serial.print(keyboardReady() ? "KBD READY\n" : "KBD WAIT\n");
    return;
  }
  if (!strncmp(line, "KEY ", 4)) {
    const char* p = line + 4;
    uint8_t modifier, usage;
    if (!keyNumber(p, modifier) || *p++ != ' ' || !keyNumber(p, usage) || *p ||
        !(modifier == 0 || modifier == 2 || modifier == 8 || modifier == 10) ||
        !((usage >= 4 && usage <= 56 && usage != 50) || (usage >= 79 && usage <= 82))) {
      Serial.print("ERR Invalid key\n");
      return;
    }
    Serial.print(tapKey(modifier, usage) ? "OK\n" : "ERR Check keyboard pairing and input\n");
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
  } else if (!strcmp(line, "CLICK")) {
    // A movement never clicks. The user must request each press separately.
    bool pressed = reportMouse(1, 0, 0);
    bool released = reportMouse(0, 0, 0);
    if (!released && mouseReady()) released = reportMouse(0, 0, 0);
    ok = pressed && released;
  } else {
    Serial.print("ERR Bad command\n");
    return;
  }
  Serial.print(ok ? "OK\n" : "ERR Check mouse pairing and pointer\n");
}

void setup() {
  Serial.begin(460800);  // UART0, RX GPIO44 and TX GPIO43 on the ESP32S3 Dev Module
  cameraReady = startCamera();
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
  while (Serial.available()) {
    int c = Serial.read();
    if (c == '\n') {
      if (used && line[used - 1] == '\r') --used;
      line[used] = '\0';
      if (invalid) Serial.print("ERR Bad command\n");
      else command(line);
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
