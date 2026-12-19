// Pico Lab 18 | USB camera only | UVC 1.1 | ESP32-S3-CAM N16R8 + OV5640 | Arduino ESP32 2.0.17
// ESP32S3 Dev Module, 16 MB flash, QIO 80 MHz, 16M Flash (3MB APP/9.9MB FATFS),
// OPI PSRAM, USB-OTG (TinyUSB), USB CDC On Boot disabled, Core Debug Level None.
// Use OTG below RST. For upload send CAM18 BOOT over CDC, or hold BOOT and tap RST.
// The same OTG cable also carries VGA JPEGs directly to the Controller.
// The OV5640 still receives power in standby. Unplug unusually hot hardware.
// Camera wiring and UVC design: https://github.com/LK-Hour/Webcam-ESP32
// Keep uvc_video.c from the Chapter 18 kit beside this sketch for Arduino IDE.
// https://github.com/hathach/tinyusb/tree/0.16.0/examples/device/video_capture
#include <Arduino.h>
#include <USB.h>
#include <esp32-hal-tinyusb.h>
#include <tusb.h>
#include <device/usbd_pvt.h>
#include <esp_camera.h>
#include <atomic>

#if !defined(CONFIG_IDF_TARGET_ESP32S3) || !CFG_TUD_VIDEO || !CFG_TUD_CDC
#error "Select ESP32S3 Dev Module with TinyUSB video and CDC support."
#elif ARDUINO_USB_MODE || ARDUINO_USB_ON_BOOT
#error "Select USB-OTG (TinyUSB) and disable USB CDC, MSC and DFU on boot."
#elif !defined(BOARD_HAS_PSRAM) || !defined(CONFIG_SPIRAM_MODE_OCT)
#error "Select OPI PSRAM for the N16R8 module."
#endif

constexpr uint8_t cameraClockPin = 15;
constexpr uint32_t fps = 24;
constexpr uint32_t frameInterval = 10000000 / fps;  // UVC units of 100 ns.
constexpr uint32_t framePeriodUs = (1000000 + fps / 2) / fps;
// One full-speed bulk packet per UVC payload.
constexpr uint16_t packetSize = 64;
// The host allocates a VGA frame. On the board we copy only compressed JPEGs.
constexpr uint32_t hostFrameBytes = 640 * 480 * 2;
constexpr uint32_t maxJpeg = 60 * 1024;
extern "C" uint16_t webcam_packet_size(void);
extern "C" char webcam_requests[], webcam_status[];

// Arduino reserves endpoints 5 IN, 3 OUT and 4 IN for the CDC interface.
// Use TinyUSB directly so that opening the port never resets the camera.
uint16_t describeSerial(uint8_t* dst, uint8_t* itf) {
  if (*itf != 0) return 0;
  const uint8_t descriptor[] = { TUD_CDC_DESCRIPTOR(0, 0, 0x85, 64, 0x03, 0x84, 64) };
  memcpy(dst, descriptor, sizeof descriptor);
  *itf += 2;
  return sizeof descriptor;
}

// UVC 1.1 uses protocol zero on both interfaces and 34-byte stream controls.
// The core's standard VC and VS macros hardcode the UVC 1.5 protocol.
// Bulk has a single alternate setting. COMMIT starts capture.
constexpr uint8_t streamEP = 0x83;
constexpr uint8_t frameDescriptorBytes = 26 + 4;  // One discrete frame interval.
const uint8_t webcamDescriptor[] = {
  TUD_VIDEO_DESC_IAD(2, 2, 0),
  9, TUSB_DESC_INTERFACE, 2, 0, 0, TUSB_CLASS_VIDEO, VIDEO_SUBCLASS_CONTROL, 0, 0,
  TUD_VIDEO_DESC_CS_VC(0x0110,
    TUD_VIDEO_DESC_CAMERA_TERM_LEN + TUD_VIDEO_DESC_OUTPUT_TERM_LEN, 27000000, 3),
  TUD_VIDEO_DESC_CAMERA_TERM(1, 0, 0, 0, 0, 0, 0),
  TUD_VIDEO_DESC_OUTPUT_TERM(2, VIDEO_TT_STREAMING, 0, 1, 0),
  9, TUSB_DESC_INTERFACE, 3, 0, 1, TUSB_CLASS_VIDEO, VIDEO_SUBCLASS_STREAMING, 0, 0,
  TUD_VIDEO_DESC_CS_VS_INPUT(1, TUD_VIDEO_DESC_CS_VS_FMT_MJPEG_LEN +
    frameDescriptorBytes + TUD_VIDEO_DESC_CS_VS_COLOR_MATCHING_LEN,
    streamEP, 0, 2, 0, 0, 0, 0),
  TUD_VIDEO_DESC_CS_VS_FMT_MJPEG(1, 1, 0, 1, 0, 0, 0, 0),
  frameDescriptorBytes, TUSB_DESC_CS_INTERFACE, VIDEO_CS_ITF_VS_FRAME_MJPEG, 1, 0,
  U16_TO_U8S_LE(640), U16_TO_U8S_LE(480),
  U32_TO_U8S_LE(8 * hostFrameBytes), U32_TO_U8S_LE(8 * hostFrameBytes * fps),
  U32_TO_U8S_LE(hostFrameBytes), U32_TO_U8S_LE(frameInterval),
  1, U32_TO_U8S_LE(frameInterval),
  TUD_VIDEO_DESC_CS_VS_COLOR_MATCHING(VIDEO_COLOR_PRIMARIES_BT709,
    VIDEO_COLOR_XFER_CH_BT709, VIDEO_COLOR_COEF_SMPTE170M),
  TUD_VIDEO_DESC_EP_BULK(streamEP, packetSize, 0)
};

uint16_t describeWebcam(uint8_t* dst, uint8_t* itf) {
  if (*itf != 2 || tinyusb_get_free_in_endpoint() != (streamEP & 0x0F)) return 0;
  memcpy(dst, webcamDescriptor, sizeof(webcamDescriptor));
  *itf += 2;
  return sizeof(webcamDescriptor);
}

bool cameraReady = false, cameraFault = false, usbStarted = false;
uint32_t nextFrameUs = 0;
bool framePaced = false;
std::atomic<uint32_t> lastGoodMs(0);
uint8_t warmup = 0;

bool startCamera() {
  if (!psramFound()) return false;
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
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
  c.frame_size = FRAMESIZE_VGA;
  c.jpeg_quality = 12;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  c.fb_count = 2;
  c.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  if (esp_camera_init(&c) != ESP_OK) return false;
  sensor_t* sensor = esp_camera_sensor_get();
  cameraReady = true;
  if (!sensor || sensor->id.PID != OV5640_PID) return false;
  warmup = 3;
  framePaced = false;
  lastGoodMs = millis();
  return true;
}

// Keep auto exposure, white balance and the camera clock running throughout
// the stream. At stop, put the OV5640 into standby and release both buffers.
// A new stream gets a clean sensor and DMA initialization.
void stopCamera() {
  if (cameraReady) {
    sensor_t* sensor = esp_camera_sensor_get();
    if (sensor && sensor->id.PID == OV5640_PID &&
        (!sensor->set_reg || sensor->set_reg(sensor, 0x3008, 0x40, 0x40) != 0)) cameraFault = true;
    if (esp_camera_deinit() != ESP_OK) cameraFault = true;
    cameraReady = false;
  }
  pinMatrixOutDetach(cameraClockPin, false, false);
  pinMode(cameraClockPin, OUTPUT);
  digitalWrite(cameraClockPin, LOW);
}

bool streaming() {
  return tud_ready() && tud_video_n_streaming(0, 0);
}

// Copy the selected JPEG into a separate USB buffer. The camera can reuse
// both PSRAM buffers while TinyUSB sends the previous frame packet by packet.
uint8_t* usbImage = nullptr;
size_t imageBytes = 0;
std::atomic<bool> queued(false), sending(false);
std::atomic<uint32_t> session(0);
uint32_t frameSession = 0;
std::atomic<bool> stalled(false);

void tud_video_frame_xfer_complete_cb(uint_fast8_t, uint_fast8_t) {
  lastGoodMs = millis();
  // A bulk host can resume reading the pending frame without a new COMMIT.
  stalled = false;
  sending = false;
}

extern "C" void webcam_dropped(void) {
  sending = false;
}

// A host resuming a timed-out transfer can reset the pipe in place.
// The canceled frame can no longer wake the camera on completion.
extern "C" void webcam_pipe_reset(void) {
  stalled = false;
  sending = false;
}

// USB reset and renegotiation cancel an in-flight frame.
extern "C" void webcam_closed(void) {
  ++session;
  sending = false;
}

int tud_video_commit_cb(uint_fast8_t, uint_fast8_t, video_probe_and_commit_control_t const*) {
  webcam_closed();
  return VIDEO_ERROR_NONE;
}

// Serialize submission with USB configuration changes on the TinyUSB task.
void sendFrame(void*) {
  const uint32_t lastSuccess = lastGoodMs.load();
  sending = streaming() && session == frameSession && millis() - lastSuccess <= 2000 &&
            tud_video_n_frame_xfer(0, 0, usbImage, imageBytes);
  queued = false;
}

// Direct USB camera mode. Send one JPEG per request and never wait
// indefinitely for a browser that has stopped reading.
bool sendBytes(const uint8_t *p, size_t count) {
  const uint32_t start = millis();
  uint32_t last = start;
  while (count) {
    if (!tud_cdc_connected() || millis() - last > 350 || millis() - start > 1500) {
      tud_cdc_write_clear();
      return false;
    }
    size_t sent = tud_cdc_write(p, count);
    if (sent) {
      p += sent;
      count -= sent;
      last = millis();
    } else {
      tud_cdc_write_flush();
      delayMicroseconds(80);
    }
  }
  tud_cdc_write_flush();
  return true;
}

bool reply(const char *text) {
  return sendBytes((const uint8_t *)text, strlen(text));
}

bool validJpeg(const camera_fb_t *frame) {
  const size_t n = frame->len;
  const uint8_t *p = frame->buf;
  return frame->format == PIXFORMAT_JPEG && p && n >= 100 && n <= maxJpeg &&
         p[0] == 0xff && p[1] == 0xd8 && p[n-2] == 0xff && p[n-1] == 0xd9;
}

bool directActive = false;
uint32_t lastRequest = 0;

void directFrame() {
  if (streaming() && !stalled) {
    reply("ERR Close the webcam stream first\n");
    return;
  }
  if (cameraFault || (!cameraReady && !startCamera())) {
    stopCamera();
    cameraFault = true;
    reply("ERR Check OV5640 and PSRAM\n");
    return;
  }
  directActive = true;
  lastRequest = millis();
  for (int attempt = 0; attempt < 7 && tud_cdc_connected(); ++attempt) {
    camera_fb_t *frame = esp_camera_fb_get();
    if (!frame) break;
    bool use = !warmup && validJpeg(frame);
    if (warmup) --warmup;
    if (use) {
      char header[28];
      snprintf(header, sizeof header, "JPEG %u OV5640\n", (unsigned)frame->len);
      bool ok = reply(header) && sendBytes(frame->buf, frame->len);
      esp_camera_fb_return(frame);
      if (!ok) {
        stopCamera();
        directActive = false;
      }
      return;
    }
    esp_camera_fb_return(frame);
  }
  stopCamera();
  directActive = false;
  reply("ERR Capture failed\n");
}

void pollSerial() {
  static char line[12];
  static size_t used = 0;
  if (!tud_cdc_connected()) {
    used = 0;
    return;
  }
  for (int i = 0; i < 32 && tud_cdc_available(); ++i) {
    int c = tud_cdc_read_char();
    if (c < 0) break;
    if (c == '\n') {
      if (used && used < sizeof line && line[used - 1] == '\r') --used;
      if (used < sizeof line) line[used] = 0;
      if (used >= sizeof line) reply("ERR Bad command\n");
      else if (!strcmp(line, "HELLO")) reply("CAM18 1 CAMERA\n");
      else if (!strcmp(line, "FRAME") || !strcmp(line, "SHOT")) directFrame();
      else if (!strcmp(line, "CAM18 BOOT")) {
        // Explicit local USB request only. No reset on DTR or baud changes.
        stopCamera();
        directActive = false;
        reply("OK BOOT\n");
        delay(100);
        // The 2.0.17 core switches USB peripherals without first detaching
        // the webcam. Let Windows remove the composite device cleanly.
        tud_disconnect();
        delay(400);
        usb_persist_restart(RESTART_BOOTLOADER);
        // A successful restart never returns. Restore USB if the core
        // could not register its shutdown handler.
        tud_connect();
      }
      else reply("ERR Bad command\n");
      used = 0;
      return;
    }
    if ((c < 32 && c != '\r') || c > 126) used = sizeof line;
    else if (used < sizeof line) line[used++] = (char)c;
  }
}

void setup() {
  stopCamera();
  if (!psramFound() || webcam_packet_size() != packetSize) return;
  usbImage = (uint8_t*)ps_malloc(maxJpeg);
  if (!usbImage) return;
  // Use the Arduino TinyUSB product ID, separate from the ROM programmer.
  USB.PID(0x0002);
  USB.firmwareVersion(0x0125);
  USB.productName("Pico Lab OV5640");
  USB.manufacturerName("Pico Lab");
  // Give this composite configuration a distinct Windows device instance.
  char serial[24];
  snprintf(serial, sizeof serial, "CAM-%012llX", (unsigned long long)ESP.getEfuseMac());
  USB.serialNumber(serial);
  USB.usbAttributes(0);
  // Diagnostic USB strings list control requests and frame counters only.
  tinyusb_add_string_descriptor(webcam_requests);
  tinyusb_add_string_descriptor(webcam_status);
  if (tinyusb_enable_interface(USB_INTERFACE_CDC, TUD_CDC_DESC_LEN, describeSerial) == ESP_OK &&
      tinyusb_enable_interface(USB_INTERFACE_CUSTOM, sizeof(webcamDescriptor), describeWebcam) == ESP_OK)
    usbStarted = USB.begin();
}

void loop() {
  delay(2);
  if (!usbStarted) return;
  pollSerial();
  if (cameraFault) return;
  if (directActive) {
    if (tud_cdc_connected() && millis() - lastRequest < 750 && (!streaming() || stalled)) return;
    stopCamera();
    directActive = false;
  }
  const uint32_t current = session;
  if (!streaming() || current != frameSession) {
    if (cameraReady) stopCamera();
    stalled = false;
    if (!queued) frameSession = current;
    return;
  }
  if (stalled) return;
  const uint32_t lastSuccess = lastGoodMs.load();
  if (cameraReady && millis() - lastSuccess > 2000) {
    // A stalled host cannot keep the sensor running. Leave the USB buffer
    // untouched until the transfer completes or the host closes the pipe.
    stalled = true;
    // A transfer can complete while the main loop checks the deadline.
    if (lastGoodMs.load() != lastSuccess) stalled = false;
    stopCamera();
    return;
  }
  if (queued || sending) return;
  if (!cameraReady && !startCamera()) {
    stopCamera();
    cameraFault = true;
    return;
  }
  // Keep the cadence independent of capture time and the 2 ms loop delay.
  // Unsigned elapsed time handles micros() wrapping during a stream.
  const uint32_t nowUs = micros();
  if (framePaced && int32_t(nowUs - nextFrameUs) < 0) return;
  camera_fb_t* frame = esp_camera_fb_get();
  if (!frame) {
    stopCamera();
    stalled = true;
    return;
  }
  const size_t n = frame->len;
  const uint8_t* p = frame->buf;
  bool valid = streaming() && current == session && validJpeg(frame);
  if (warmup) {
    --warmup;
    valid = false;
  }
  if (valid) memcpy(usbImage, p, n);
  esp_camera_fb_return(frame);
  if (!valid) return;
  imageBytes = n;
  // Skip missed deadlines after a slow transfer instead of sending a burst.
  if (!framePaced || nowUs - nextFrameUs >= framePeriodUs) nextFrameUs = nowUs;
  nextFrameUs += framePeriodUs;
  framePaced = true;
  queued = true;
  usbd_defer_func(sendFrame, nullptr, false);
}
