// Pico Lab 18 | USB camera only | ESP32-S3-CAM N16R8 + OV5640 | Arduino ESP32 2.0.17
// ESP32S3 Dev Module, 16 MB flash, QIO 80 MHz, 16M Flash (3MB APP/9.9MB FATFS),
// OPI PSRAM, USB-OTG (TinyUSB), USB CDC On Boot disabled, Core Debug Level None.
// Use OTG below RST. For the next upload hold BOOT, tap RST and release BOOT.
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

#if !defined(CONFIG_IDF_TARGET_ESP32S3) || !CFG_TUD_VIDEO
#error "Select ESP32S3 Dev Module with TinyUSB video support."
#elif ARDUINO_USB_MODE || ARDUINO_USB_ON_BOOT
#error "Select USB-OTG (TinyUSB) and disable USB CDC, MSC and DFU on boot."
#elif !defined(BOARD_HAS_PSRAM) || !defined(CONFIG_SPIRAM_MODE_OCT)
#error "Select OPI PSRAM for the N16R8 module."
#endif

constexpr uint8_t cameraClockPin = 15;
constexpr uint32_t fps = 15;
constexpr uint32_t frameInterval = 10000000 / fps;  // UVC units of 100 ns.
// Full-speed bulk splits each UVC payload across 64-byte USB packets.
constexpr uint16_t payloadSize = 960;  // Must match uvc_video.c.
constexpr uint16_t packetSize = 64;
constexpr uint32_t maxJpeg = 60 * 1024;
extern "C" uint16_t webcam_packet_size(void);

// UVC 1.5: control interface 0, OV5640 input 1, streaming output 2.
// Bulk has a single alternate setting. COMMIT starts capture.
constexpr uint8_t streamEP = 0x81;
const uint8_t webcamDescriptor[] = {
  TUD_VIDEO_DESC_IAD(0, 2, 0),
  TUD_VIDEO_DESC_STD_VC(0, 0, 0),
  TUD_VIDEO_DESC_CS_VC(0x0150,
    TUD_VIDEO_DESC_CAMERA_TERM_LEN + TUD_VIDEO_DESC_OUTPUT_TERM_LEN, 27000000, 1),
  TUD_VIDEO_DESC_CAMERA_TERM(1, 0, 0, 0, 0, 0, 0),
  TUD_VIDEO_DESC_OUTPUT_TERM(2, VIDEO_TT_STREAMING, 0, 1, 0),
  TUD_VIDEO_DESC_STD_VS(1, 0, 1, 0),
  TUD_VIDEO_DESC_CS_VS_INPUT(1, TUD_VIDEO_DESC_CS_VS_FMT_MJPEG_LEN +
    TUD_VIDEO_DESC_CS_VS_FRM_MJPEG_CONT_LEN + TUD_VIDEO_DESC_CS_VS_COLOR_MATCHING_LEN,
    streamEP, 0, 2, 0, 0, 0, 0),
  TUD_VIDEO_DESC_CS_VS_FMT_MJPEG(1, 1, 0, 1, 0, 0, 0, 0),
  TUD_VIDEO_DESC_CS_VS_FRM_MJPEG_CONT(1, 0, 640, 480, 8 * 1024, 8 * maxJpeg * fps,
    maxJpeg, frameInterval, frameInterval, frameInterval, frameInterval),
  TUD_VIDEO_DESC_CS_VS_COLOR_MATCHING(VIDEO_COLOR_PRIMARIES_BT709,
    VIDEO_COLOR_XFER_CH_BT709, VIDEO_COLOR_COEF_SMPTE170M),
  TUD_VIDEO_DESC_EP_BULK(streamEP, packetSize, 0)
};

uint16_t describeWebcam(uint8_t* dst, uint8_t* itf) {
  if (*itf != 0 || tinyusb_get_free_in_endpoint() != (streamEP & 0x0F)) return 0;
  memcpy(dst, webcamDescriptor, sizeof(webcamDescriptor));
  *itf += 2;
  return sizeof(webcamDescriptor);
}

bool cameraReady = false, cameraFault = false, usbStarted = false;
uint32_t lastSentMs = 0;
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

void setup() {
  stopCamera();
  if (!psramFound() || webcam_packet_size() != payloadSize) return;
  usbImage = (uint8_t*)ps_malloc(maxJpeg);
  if (!usbImage) return;
  // Use the Arduino TinyUSB product ID, separate from the ROM programmer.
  USB.PID(0x0002);
  USB.productName("Pico Lab OV5640");
  USB.manufacturerName("Pico Lab");
  USB.serialNumber("__MAC__");
  USB.usbAttributes(0);
  if (tinyusb_enable_interface(USB_INTERFACE_CUSTOM, sizeof(webcamDescriptor), describeWebcam) == ESP_OK)
    usbStarted = USB.begin();
}

void loop() {
  delay(2);
  if (!usbStarted || cameraFault) return;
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
  if (!warmup && millis() - lastSentMs < 1000 / fps) return;
  camera_fb_t* frame = esp_camera_fb_get();
  if (!frame) {
    stopCamera();
    stalled = true;
    return;
  }
  const size_t n = frame->len;
  const uint8_t* p = frame->buf;
  bool valid = streaming() && current == session && frame->format == PIXFORMAT_JPEG &&
               p && n >= 100 && n <= maxJpeg && p[0] == 0xff && p[1] == 0xd8 &&
               p[n-2] == 0xff && p[n-1] == 0xd9;
  if (warmup) {
    --warmup;
    valid = false;
  }
  if (valid) memcpy(usbImage, p, n);
  esp_camera_fb_return(frame);
  if (!valid) return;
  imageBytes = n;
  lastSentMs = millis();
  queued = true;
  usbd_defer_func(sendFrame, nullptr, false);
}
