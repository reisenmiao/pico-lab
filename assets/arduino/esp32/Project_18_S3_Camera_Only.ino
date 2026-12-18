// Pico Lab 18 | USB camera only | ESP32-S3-CAM N16R8 + OV5640 | Arduino ESP32 2.0.17
// ESP32S3 Dev Module, 16 MB flash, QIO 80 MHz, 16M Flash (3MB APP/9.9MB FATFS),
// OPI PSRAM, Hardware CDC and JTAG, USB CDC On Boot enabled, Core Debug Level None.
// Connect the left USB-C port marked OTG. Leave the right TTL port empty.
// FRAME and SHOT leave XCLK off for at least one second between images.
// The sensor still has power. Stop using hardware that gets unusually hot.
// HELLO identifies the board. Only FRAME and SHOT request images.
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

constexpr uint8_t cameraClockPin = 15;  // XCLK on the ESP32-S3-EYE pin map.
constexpr uint32_t cameraRestMs = 1000;
bool cameraReady = false, cameraFault = false;
bool ov5640 = false;
uint32_t cameraStoppedMs = 0;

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
  if (!sensor) return false;
  ov5640 = sensor->id.PID == OV5640_PID;
  return true;
}

// The driver probes the fitted module. Only the OV5640 uses this register
// here. Change just SYSTEM_CTRL0 bit 6 (software sleep), never bit 7 (reset).
// SCCB needs the camera clock running on both sides of the sleep interval.
bool setCameraSleep(bool asleep) {
  if (!ov5640) return true;
  sensor_t* sensor = esp_camera_sensor_get();
  if (!sensor || !sensor->set_reg ||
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
    reply("ERR Camera unavailable. Disconnect and check the module and PSRAM.\n");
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
      snprintf(header, sizeof(header), "JPEG %u%s\n", (unsigned)frame->len, ov5640 ? " OV5640" : "");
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

void command(const char* line) {
  if (!strcmp(line, "HELLO")) {
    reply("CAM18 1 CAMERA\n");
  } else if (!strcmp(line, "FRAME")) {
    sendPhoto(true);
  } else if (!strcmp(line, "SHOT")) {
    sendPhoto(false);
  } else {
    reply("ERR Bad command\n");
  }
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
}

void loop() {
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
