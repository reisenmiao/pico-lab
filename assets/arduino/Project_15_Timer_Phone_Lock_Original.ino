#include <Arduino.h>
#include <Servo.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <LittleFS.h>
#include <pico/time.h>
#include <hardware/watchdog.h>
#include <hardware/sync.h>
#include <algorithm>

// Original breadboard and carrier. Arduino-Pico 6.4.0, default USB, 64 KiB LittleFS.
// B1 tap selects a field. Double-tap when open to cycle Normal / Set time / Period.
// Hold B1 for 2 s when open to toggle Test. Watch the T fill in or fade away.
// B2 adds. B3 subtracts when open and sleeps the LCD when locked. Tap any key to wake.
// B4 saves the clock or starts a lock. Test only: three B4 taps release a lock.
// Period shows now, In (phone reminder) and Out (next unlock if started now).
// When the reminder blinks, B1-B3 dismiss it and B4 starts a Period lock.
const int keys[] = {2, 3, 4, 5};
const int lcdSda = 0, lcdScl = 1, servoPin = 16;
const int unlockedUs = 750, lockedUs = 1650;
Servo latch;
LiquidCrystal_I2C lcd(0x27, 16, 2);

// The Arduino core starts USB before setup(). Keep its interrupts pending until
// setup shuts down the device stack. No 1200-baud reset or picotool requests
// while locked. The physical BOOTSEL button and power switch still work.
#if defined(USE_TINYUSB) || defined(NO_USB) || defined(__FREERTOS)
#error Select the default Arduino-Pico USB stack without FreeRTOS.
#endif
#if __has_include(<tusb.h>)
#include <tusb.h>
#else
// The browser build links TinyUSB through the Pico SDK runtime.
extern "C" bool tud_deinit(uint8_t port);
extern "C" bool tusb_rhport_init(uint8_t port, const void* defaults);
#endif
// Single-core sketch only. Never delay or start a second core in this hook.
uint32_t startupIrqs;
void initVariant() {
  startupIrqs = save_and_disable_interrupts();
}
bool usbData(bool enabled) {
  uint32_t saved = save_and_disable_interrupts();
  bool ok = enabled ? tusb_rhport_init(0, nullptr) : tud_deinit(0);
  restore_interrupts(saved);
  return ok;
}

enum Phase { OPEN, CONFIRM, LOCKED, FAULT };
enum Program { NORMAL_TIMER, SET_CLOCK, PERIOD };
enum Button { NONE, KEY_MENU, KEY_PLUS, KEY_MINUS, KEY_START, TOGGLE_TEST, WAKE, CANCEL };
Phase phase = OPEN;
Program program = NORMAL_TIMER;
bool testMode = false, screenOn = true;
const uint32_t maxMinutes = 365 * 24 * 60;
const int steps[] = {1, 60, 1440};
int minutes = 1, field = 0;
uint64_t deadlineMs, confirmEnd, nextSave;
uint64_t noticeUntil;
const char* notice = "";
int startPresses = 0;
uint64_t lastStart = 0;
const uint32_t doubleMs = 400, holdMs = 2000;
bool pendingTap = false;
uint64_t firstTap;
int held = NONE, highlight = NONE;
uint64_t pressedAt, highlightUntil;

uint64_t nowMs() { return time_us_64() / 1000; }
uint32_t secondsLeft(uint64_t now) {
  return now >= deadlineMs ? 0 : (deadlineMs - now + 999) / 1000;
}

// A monotonic software clock with a weekday, independent of the Normal timer.
// Restore a checkpoint after reboot. Elapsed time without power is unknown.
const char* days[] = {"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"};
// Both daily schedules use minutes after midnight, in ascending order.
const int maxSlots = 8;
uint16_t slots[maxSlots] = {480, 600, 900, 1020};
int slotCount = 4;
uint16_t reminders[maxSlots] = {540, 660, 960, 1140};
int reminderCount = 4;
const uint32_t reminderDuration = 30000;
uint64_t nextReminderMs = 0, reminderUntil = 0;
bool lcdLit = true;
bool clockSet = false, clockRecovered = false, clockEdited = false;
uint64_t clockEpoch;
int baseMinute, baseSecond, editDay, editHour, editMinute;
uint64_t clockMs(uint64_t now) {
  return (baseMinute * 60 + baseSecond) * 1000ULL + (now - clockEpoch);
}
int minuteOfWeek(uint64_t now) {
  return clockMs(now) / 60000 % (7 * 1440);
}
uint64_t nextDaily(uint64_t now, const uint16_t* times, int count) {
  uint64_t sinceMidnight = clockMs(now) % 86400000ULL;
  for (int i = 0; i < count; ++i) {
    uint64_t target = times[i] * 60000ULL;
    if (target > sinceMidnight) return now + target - sinceMidnight;
  }
  return now + 86400000ULL - sinceMidnight + times[0] * 60000ULL;
}
uint64_t nextSlot(uint64_t now) {
  return nextDaily(now, slots, slotCount);
}
void armReminders(uint64_t now, bool settingClock) {
  reminderUntil = nextReminderMs = 0;
  if (!clockSet || clockRecovered || program != PERIOD || !reminderCount) return;
  nextReminderMs = nextDaily(now, reminders, reminderCount);
  // A manually set clock can start on the exact reminder boundary.
  if (settingClock && clockMs(now) % 60000 == 0) {
    for (int i = 0; i < reminderCount; ++i) {
      if (reminders[i] == minuteOfWeek(now) % 1440) reminderUntil = now + reminderDuration;
    }
  }
}
void loadClockFields(uint64_t now) {
  int m = clockSet ? minuteOfWeek(now) : 0;
  editDay = m / 1440;
  editHour = (m / 60) % 24;
  editMinute = m % 60;
}
void enterProgram(int next, uint64_t now) {
  program = (Program)next;
  armReminders(now, false);
  field = 0;
  pendingTap = false;
  noticeUntil = 0;
  if (program == SET_CLOCK) {
    clockEdited = false;
    loadClockFields(now);
  }
}
void changeField(int delta) {
  if (program == NORMAL_TIMER) {
    minutes = std::clamp(minutes + delta * steps[field], 1, (int)maxMinutes);
  } else if (program == SET_CLOCK) {
    clockEdited = true;
    int* values[] = {&editDay, &editHour, &editMinute};
    const int count[] = {7, 24, 60};
    int& v = *values[field];
    v = (v + delta + count[field]) % count[field];
  }
}

// Never format a nonblank partition. The original 8-byte record remains valid.
extern uint8_t _FS_start, _FS_end;
bool openStorage() {
  LittleFS.setConfig(LittleFSConfig(false));
  if (LittleFS.begin()) return true;
  if (&_FS_start == &_FS_end) return false;
  for (uintptr_t p = (uintptr_t)&_FS_start; p < (uintptr_t)&_FS_end; ++p) {
    if (*(const uint8_t*)p != 0xff) return false;
  }
  return LittleFS.format() && LittleFS.begin();
}
const uint32_t testFlag = 1UL << 31, periodFlag = 1UL << 30;
struct Record { uint32_t value, inverse; };
const char* recordPath = "/phone-timer";
bool restoreSeconds(uint32_t &seconds) {
  if (!LittleFS.exists(recordPath)) return true;
  File f = LittleFS.open(recordPath, "r");
  Record r;
  if (!f || (f.size() != sizeof(r) && f.size() != 2 * sizeof(r))) return false;
  if (f.read((uint8_t*)&r, sizeof(r)) != sizeof(r)) return false;
  uint32_t duration = r.value & ~(testFlag | periodFlag);
  if (r.inverse != ~r.value || duration > maxMinutes * 60U) return false;
  if ((r.value & periodFlag) && duration > 86400) return false;
  seconds = duration;
  testMode = seconds && (r.value & testFlag);
  program = seconds && (r.value & periodFlag) ? PERIOD : NORMAL_TIMER;
  // Older saves contain only the timer. A damaged clock must not cancel a lock.
  if (f.size() == 2 * sizeof(r) && f.read((uint8_t*)&r, sizeof(r)) == sizeof(r)) {
    uint32_t t = r.value & ~periodFlag;
    if (r.inverse == ~r.value && t < 604800) {
      baseMinute = t / 60;
      baseSecond = t % 60;
      clockEpoch = nowMs();
      clockRecovered = clockSet = true;
      if (!seconds && (r.value & periodFlag)) program = PERIOD;
    }
  }
  return true;
}
bool saveSeconds(uint32_t seconds) {
  uint32_t value = seconds;
  if (seconds && testMode) value |= testFlag;
  if (seconds && program == PERIOD) value |= periodFlag;
  Record r = {value, ~value};
  const char* temp = "/phone-timer.tmp";
  File f = LittleFS.open(temp, "w");
  if (!f || f.write((const uint8_t*)&r, sizeof(r)) != sizeof(r)) return false;
  if (clockSet) {
    uint32_t t = clockMs(nowMs()) / 1000 % 604800;
    if (program == PERIOD) t |= periodFlag;
    Record clockRecord = {t, ~t};
    if (f.write((const uint8_t*)&clockRecord, sizeof(clockRecord)) != sizeof(clockRecord)) return false;
  }
  f.close();
  return LittleFS.rename(temp, recordPath);
}

// Keep the schedule separate from the active timer. A damaged schedule
// must never prevent a saved lock from resuming.
const char* slotPath = "/phone-slots";
bool slotsStored = false;
bool validSlots(const uint16_t* values, int count) {
  if (count < 1 || count > maxSlots) return false;
  for (int i = 0; i < count; ++i) {
    if (values[i] >= 1440 || (i && values[i] <= values[i - 1])) return false;
  }
  return true;
}
// Each block stores the count and up to eight minutes, followed by their
// bitwise inverses. A legacy unlock-only file has just the first block.
const int slotWords = maxSlots + 1;
bool readSlots(const char* path, uint16_t* values) {
  File f = LittleFS.open(path, "r");
  uint16_t data[4 * slotWords] = {};
  if (!f || (f.size() != sizeof(data) && f.size() != sizeof(data) / 2)) return false;
  size_t size = f.size();
  if (f.read((uint8_t*)data, size) != size) return false;
  for (int offset = 0; offset < 4 * slotWords; offset += 2 * slotWords) {
    uint16_t* block = data + offset;
    if (offset == 0 || size == sizeof(data)) {
      for (int i = 0; i < slotWords; ++i)
        if (block[slotWords + i] != (uint16_t)~block[i]) return false;
      if ((!offset || block[0]) && !validSlots(block + 1, block[0])) return false;
    }
    memcpy(values + offset / 2, block, slotWords * sizeof(uint16_t));
  }
  return true;
}
void loadSlots(const uint16_t* values) {
  slotCount = values[0];
  memcpy(slots, values + 1, sizeof(slots));
  reminderCount = values[slotWords];
  memcpy(reminders, values + slotWords + 1, sizeof(reminders));
  slotsStored = true;
}
bool restoreSlots() {
  if (!LittleFS.exists(slotPath)) return true;
  uint16_t values[2 * slotWords];
  if (!readSlots(slotPath, values)) return false;
  loadSlots(values);
  return true;
}
bool storeSlots(const uint16_t* values, int count, const uint16_t* alerts, int n) {
  if (slotsStored && count == slotCount && n == reminderCount &&
      !memcmp(slots, values, count * sizeof(*values)) &&
      !memcmp(reminders, alerts, n * sizeof(*alerts))) return true;
  const char* temp = "/phone-slots.tmp";
  uint16_t data[4 * slotWords] = {};
  data[0] = count;
  memcpy(data + 1, values, count * sizeof(*values));
  data[2 * slotWords] = n;
  memcpy(data + 2 * slotWords + 1, alerts, n * sizeof(*alerts));
  for (int offset = 0; offset < 4 * slotWords; offset += 2 * slotWords)
    for (int i = 0; i < slotWords; ++i) data[offset + slotWords + i] = (uint16_t)~data[offset + i];
  File f = LittleFS.open(temp, "w");
  size_t size = n ? sizeof(data) : sizeof(data) / 2;
  if (!f || f.write((const uint8_t*)data, size) != size) return false;
  f.close();
  uint16_t check[2 * slotWords];
  if (!readSlots(temp, check) || memcmp(check, data, slotWords * sizeof(uint16_t))
      || memcmp(check + slotWords, data + 2 * slotWords, slotWords * sizeof(uint16_t))) return false;
  if (!LittleFS.rename(temp, slotPath)) return false;
  loadSlots(check);
  return true;
}

void showNotice(const char* message, uint64_t now) {
  notice = message;
  noticeUntil = now + 2000;
}
void resetGestures() {
  reminderUntil = 0;
  held = highlight = NONE;
  startPresses = 0;
  pendingTap = false;
  noticeUntil = 0;
}
void pollReminders(uint64_t now) {
  if (now >= reminderUntil) reminderUntil = 0;
  if (!nextReminderMs || now < nextReminderMs) return;
  uint64_t end = nextReminderMs + reminderDuration;
  // Consume the event even when locked. Never replay a missed alert on release.
  nextReminderMs = nextDaily(now, reminders, reminderCount);
  if (phase != OPEN || program != PERIOD || now >= end || held) return;
  resetGestures();
  reminderUntil = end;
}
void beginLock(uint64_t now) {
  phase = LOCKED;
  field = 0;
  resetGestures();
  nextSave = now + 300000;
  latch.writeMicroseconds(lockedUs);
  watchdog_enable(8000, false);
}
void releaseLock() {
  watchdog_disable();
  // Commit the clock and cleared countdown before moving the servo.
  phase = saveSeconds(0) ? OPEN : FAULT;
  latch.writeMicroseconds(unlockedUs);
  field = 0;  // A new timer always starts with minute adjustments.
  resetGestures();
  screenOn = true;
  usbData(true);
}
void requestLock(uint64_t now) {
  reminderUntil = 0;
  if (program == SET_CLOCK) {
    // Reviewing the clock without edits must not rewind to a frozen minute.
    if (!clockSet || clockEdited) {
      baseMinute = (editDay * 24 + editHour) * 60 + editMinute;
      baseSecond = 0;
      clockEpoch = now;
      clockSet = true;
    }
    clockRecovered = false;
    enterProgram(PERIOD, now);
    armReminders(now, clockEpoch == now);
    if (!saveSeconds(0)) showNotice("Clock not saved", now);
    return;
  }
  confirmEnd = now + 5000;
  if (program == PERIOD) {
    if (!clockSet || clockRecovered) { enterProgram(SET_CLOCK, now); return; }
    deadlineMs = nextSlot(now);
    // Never silently move a near target to the following slot.
    if (deadlineMs <= confirmEnd) { showNotice("Too close", now); return; }
  } else {
    deadlineMs = confirmEnd + minutes * 60000ULL;
  }
  resetGestures();
  phase = CONFIRM;
}
void confirmLock(uint64_t now) {
  if (now >= deadlineMs) { phase = OPEN; return; }
  if (!usbData(false)) {
    phase = OPEN;
    showNotice("USB still on", now);
    return;
  }
  if (!saveSeconds(secondsLeft(now))) {
    phase = FAULT;
    usbData(true);
    return;
  }
  now = nowMs();
  if (now >= deadlineMs) { releaseLock(); return; }
  beginLock(now);
}
void extendTimer(uint64_t now) {
  uint64_t limit = now + maxMinutes * 60000ULL;
  uint64_t extended = std::min<uint64_t>(deadlineMs + steps[field] * 60000ULL, limit);
  if (extended <= deadlineMs || limit - deadlineMs < 1000) return;
  if (!saveSeconds((extended - now + 999) / 1000)) {
    showNotice("Add failed", now);
    return;
  }
  deadlineMs = extended;
  nextSave = now + 300000;
  noticeUntil = 0;
}

// Ignore key chords, keys held at boot and presses spanning a state change.
// A wake gesture is consumed until all buttons have been released.
int readButton(uint64_t now) {
  static int raw = 0, stable = -1;
  static uint64_t changed, repeatAt;
  int mask = 0;
  for (int i = 0; i < 4; ++i) if (digitalRead(keys[i]) == LOW) mask |= 1 << i;
  if (mask != raw) { raw = mask; changed = now; }
  // A press that begins in the last debounce interval must still cancel.
  if (phase == CONFIRM && raw && now >= confirmEnd) {
    stable = raw;
    return CANCEL;
  }
  if (now - changed < 30) return NONE;
  if (raw != stable) {
    bool fresh = stable == 0;
    stable = raw;
    int previous = held;
    held = NONE;
    if (!raw) {
      if (previous != KEY_MENU && previous != KEY_START) return NONE;
      if (changed - pressedAt < holdMs) return previous;
      return previous == KEY_MENU && phase == OPEN ? TOGGLE_TEST : CANCEL;
    }
    if (phase == CONFIRM) return CANCEL;
    if (!fresh || (raw & (raw - 1))) return CANCEL;
    if (reminderUntil && raw != (1 << (KEY_START - 1))) return CANCEL;
    if (!screenOn) return WAKE;
    for (int i = 0; i < 4; ++i) if (raw == (1 << i)) held = i + 1;
    pressedAt = changed;
    repeatAt = now + 500;
    if (held != KEY_START) startPresses = 0;
    highlight = held;
    highlightUntil = now + 180;
    return held == KEY_MENU || held == KEY_START ? NONE : held;
  }
  if (held == KEY_MENU && phase == OPEN && now - pressedAt >= holdMs) {
    held = NONE;
    return TOGGLE_TEST;
  }
  if (phase == OPEN && (held == KEY_PLUS || held == KEY_MINUS) && now >= repeatAt) {
    repeatAt = now + 125;
    return held;
  }
  return NONE;
}
void processButton(int key, uint64_t now) {
  if (phase == FAULT) return;
  if (key == CANCEL || key == WAKE) {
    if (phase == CONFIRM) phase = OPEN;
    resetGestures();
    if (key == WAKE) screenOn = true;
    return;
  }
  if (phase == OPEN) {
    if (key == TOGGLE_TEST) {
      pendingTap = false;
      testMode = !testMode;
      return;
    }
    // A following + or - immediately commits a waiting single B1 tap.
    if (pendingTap && (now - firstTap > doubleMs || (key && key != KEY_MENU))) {
      pendingTap = false;
      if (program != PERIOD) field = (field + 1) % 3;
    }
    if (key == KEY_MENU) {
      if (pendingTap) enterProgram((program + 1) % 3, now);
      else { pendingTap = true; firstTap = now; }
    }
    if (key == KEY_PLUS || key == KEY_MINUS) changeField(key == KEY_PLUS ? 1 : -1);
    if (key == KEY_START) requestLock(now);
    return;
  }
  if (phase != LOCKED) return;
  if (key == KEY_MINUS) {
    resetGestures();
    screenOn = false;
  } else if (key == KEY_START && testMode) {
    if (now - lastStart > 500) startPresses = 0;
    lastStart = now;
    if (++startPresses == 3) releaseLock();
  } else if (program == NORMAL_TIMER) {
    if (key == KEY_MENU) field = (field + 1) % 3;
    if (key == KEY_PLUS) extendTimer(now);
  }
}

// USB CDC, 115200 baud. The Arduino core starts Serial before setup.
// PL15 GET returns the clock (seconds since Monday or -1) and daily minutes.
// PL15 SET 28830 480 600 900 1020 sets Monday 08:00:30 and four daily times.
// PL15 REM reads the daily reminders. Append " / 450 810" to SET to replace
// them, " /" to clear them, or leave out the slash to keep the current list.
const char* wiringName = "Original";
int decimalField(const char*& p, int limit) {
  if (*p < '0' || *p > '9') return -1;
  int value = 0;
  while (*p >= '0' && *p <= '9') {
    value = value * 10 + (*p++ - '0');
    if (value > limit) return -1;
  }
  return value;
}
const char* applySettings(const char* line, uint64_t now) {
  if (phase == FAULT) return "STORAGE";
  if (phase != OPEN) return "BUSY";
  if (!strcmp(line, "PL15 GET") || !strcmp(line, "PL15 REM")) return nullptr;
  if (strncmp(line, "PL15 SET ", 9)) return "INVALID";
  const char* p = line + 9;
  int seconds = decimalField(p, 604799);
  if (seconds < 0) return "INVALID";
  uint16_t values[maxSlots], alerts[maxSlots];
  int count = 0, n = 0;
  bool replaceAlerts = false;
  while (*p) {
    if (*p++ != ' ') return "INVALID";
    if (*p == '/' && !replaceAlerts) {
      ++p;
      replaceAlerts = true;
      continue;
    }
    int value = decimalField(p, 1439);
    int& length = replaceAlerts ? n : count;
    if (value < 0 || length >= maxSlots) return "INVALID";
    (replaceAlerts ? alerts : values)[length++] = value;
  }
  if (!validSlots(values, count) || (n && !validSlots(alerts, n))) return "INVALID";
  if (held) return "BUSY";
  for (int pin : keys) if (digitalRead(pin) == LOW) return "BUSY";
  if (!storeSlots(values, count, replaceAlerts ? alerts : reminders,
                  replaceAlerts ? n : reminderCount)) return "STORAGE";
  baseMinute = seconds / 60;
  baseSecond = seconds % 60;
  clockEpoch = now;
  clockSet = true;
  clockRecovered = false;
  resetGestures();
  enterProgram(PERIOD, now);
  armReminders(now, true);
  if (!saveSeconds(0)) return "STORAGE";
  return nullptr;
}
void sendSettings(const char* error, bool readReminders) {
  // At most 64 bytes including LF, even for eight four-digit slots.
  char reply[65];
  int n;
  if (error) n = snprintf(reply, sizeof(reply), "PL15 ERR %s", error);
  else if (readReminders) {
    n = snprintf(reply, sizeof(reply), "PL15 REM");
    for (int i = 0; i < reminderCount; ++i)
      n += snprintf(reply + n, sizeof(reply) - n, " %d", (int)reminders[i]);
  } else {
    int seconds = clockSet ? (int)(clockMs(nowMs()) / 1000 % 604800) : -1;
    n = snprintf(reply, sizeof(reply), "PL15 OK %s %d", wiringName, seconds);
    for (int i = 0; i < slotCount; ++i)
      n += snprintf(reply + n, sizeof(reply) - n, " %d", (int)slots[i]);
  }
  reply[n++] = '\n';
  Serial.write((const uint8_t*)reply, n);
}
void serviceSerial(uint64_t now) {
  static char line[104];  // Eight releases and eight reminders can span two USB packets.
  static int used = 0;
  static bool invalid = false;
  static uint64_t lastByte;
  static Phase previous = OPEN;
  bool canceled = previous == CONFIRM && phase == OPEN;
  if (phase != previous) {
    used = 0;
    invalid = false;
    previous = phase;
  }
  if (phase == LOCKED) return;  // TinyUSB is shut down, including its queues.
  if (!Serial || canceled) {
    used = 0;
    invalid = false;
    int buffered = Serial.available();
    while (buffered-- > 0) Serial.read();
    return;
  }
  // One bounded line per pass. Do not block timer or button handling on a host.
  if (Serial.availableForWrite() < 64) return;
  if ((used || invalid) && now - lastByte > 1500) {
    used = 0;
    invalid = false;
    sendSettings("TIMEOUT", false);
    return;
  }
  for (int i = 0; i < 64; ++i) {
    int c = Serial.read();
    if (c < 0) return;
    lastByte = now;
    if (c == '\n') {
      if (used && line[used - 1] == '\r') --used;
      line[used] = 0;
      sendSettings(invalid ? "INVALID" : applySettings(line, now), !strcmp(line, "PL15 REM"));
      used = 0;
      invalid = false;
      return;
    }
    if ((c < 32 && c != '\r') || c > 126 || used >= (int)sizeof(line) - 1) invalid = true;
    else line[used++] = (char)c;
  }
}

// LCD1602: two 16-cell rows, seven custom glyphs. Slot 7 is shared between
// the moon during a lock and the animated Test indicator during setup.
uint8_t menuIcon[8] = {0, 31, 0, 31, 0, 31, 0, 0};
uint8_t plusIcon[8] = {0, 4, 4, 31, 4, 4, 0, 0};
uint8_t minusIcon[8] = {0, 0, 0, 31, 0, 0, 0, 0};
uint8_t moonIcon[8] = {7, 14, 28, 28, 28, 14, 7, 0};
uint8_t openIcon[8] = {7, 5, 4, 31, 17, 17, 31, 0};
uint8_t closedIcon[8] = {14, 10, 10, 31, 17, 17, 31, 0};
uint8_t testIcon[8] = {31, 4, 4, 4, 4, 4, 4, 0};
int glyphState = -1, testFrame = -1, oldCursor = -1;
char shown[2][16] = {};
void inverseIcon(int slot, const uint8_t* image) {
  uint8_t inverse[8];
  for (int i = 0; i < 8; ++i) inverse[i] = image[i] ^ 31;
  lcd.createChar(slot, inverse);
}
bool refreshGlyphs(bool locked, int frame) {
  bool changed = glyphState != (int)locked;
  if (changed) {
    if (glyphState == -1) {
      lcd.createChar(1, menuIcon);
      inverseIcon(3, menuIcon);
      inverseIcon(4, plusIcon);
    }
    uint8_t* padlock = locked ? closedIcon : openIcon;
    lcd.createChar(2, padlock);
    inverseIcon(5, locked ? moonIcon : minusIcon);
    inverseIcon(6, padlock);
    if (locked) lcd.createChar(7, moonIcon);
    glyphState = locked;
    testFrame = -1;
  }
  if (!locked && testFrame != frame) {
    if (frame > 0) {
      uint8_t image[8] = {};
      for (int i = 0; i < frame; ++i) image[i] = testIcon[i];
      lcd.createChar(7, image);
      changed = true;
    }
    testFrame = frame;
  }
  return changed;
}

// Write five cells without a string terminator overwriting the next label.
void putHHMM(char* cells, int minute) {
  int hour = minute / 60 % 24;
  cells[0] = '0' + hour / 10;
  cells[1] = '0' + hour % 10;
  cells[2] = ':';
  cells[3] = '0' + minute % 60 / 10;
  cells[4] = '0' + minute % 10;
}

void renderLCD(uint64_t now) {
  // Blink only during an open Period reminder. Keep sleep and key handling
  // independent of the 250 ms dark interval, and send I2C only on transitions.
  bool darkPulse = now < reminderUntil && (now + reminderDuration - reminderUntil) % 1000 >= 750;
  bool lit = screenOn && !darkPulse;
  if (lit != lcdLit) {
    lcdLit = lit;
    if (lit) { lcd.display(); lcd.backlight(); }
    else { lcd.noDisplay(); lcd.noBacklight(); }
  }
  if (!lit) return;
  bool locked = phase == LOCKED;
  int frame = 0;
  if (phase == OPEN && held == KEY_MENU && now - pressedAt >= 250) {
    int progress = std::min<int>(7, (now - pressedAt) / 250);
    frame = testMode ? 8 - progress : progress;
  }
  const char* names[] = {"Normal", "Set time", "Period"};
  char text[2][17] = {};
  int key = held ? held : now < highlightUntil ? highlight : NONE;
  bool schedule = program == PERIOD && phase == OPEN && clockSet && (reminderUntil || now >= noticeUntil);
  if (schedule) {
    // Both rows are exactly 16 cells. Leave the last digit of Out intact.
    strcpy(text[0], reminderUntil ? "Lock phone now \x02" : "Period 00:00 \x01 \x02");
    if (!reminderUntil) {
      if (clockRecovered) text[0][6] = '?';
      putHHMM(text[0] + 7, minuteOfWeek(now));
      if (key == KEY_MENU) text[0][13] = 3;
    }
    if (key == KEY_START) text[0][15] = 6;
  } else {
    snprintf(text[0], 17, "%-8s \x01 + - \x02", names[program]);
    if (clockRecovered) text[0][8] = '?';
    if (locked) text[0][13] = 7;
    if (program == PERIOD) text[0][11] = ' ';
    if (program == PERIOD && !locked) text[0][13] = ' ';
    if (key && text[0][7 + 2 * key] != ' ') text[0][7 + 2 * key] = 2 + key;
  }
  int cursor = -1;
  char* detail = text[1];
  if (phase == FAULT) strcpy(detail, "Storage error");
  else if (phase == CONFIRM) {
    snprintf(detail, 17, "Locks in %u s", now >= confirmEnd ? 0U : (unsigned)((confirmEnd - now + 999) / 1000));
  } else if (schedule) {
    strcpy(detail, "In--:-- Out00:00");
    // Keep the current reminder visible through its 30-second blink.
    if (reminderUntil || nextReminderMs)
      putHHMM(detail + 2, minuteOfWeek(reminderUntil ? now : nextReminderMs));
    putHHMM(detail + 11, minuteOfWeek(nextSlot(now)));
  } else if (now < noticeUntil) {
    snprintf(detail, 17, "%.15s", notice);
  } else if (program == SET_CLOCK) {
    if (!clockEdited) loadClockFields(now);
    snprintf(detail, 17, "%s %02d:%02d Save", days[editDay], editHour, editMinute);
    const int columns[] = {0, 5, 8};
    cursor = columns[field];
  } else if (program == PERIOD && !locked) {
    strcpy(detail, "Set time first");
  } else {
    unsigned s = locked ? secondsLeft(now) : minutes * 60U;
    if (program == PERIOD) {
      if (clockSet) {
        int target = minuteOfWeek(deadlineMs);
        snprintf(detail, 17, "%02d:%02d  ", target / 60 % 24, target % 60);
      } else strcpy(detail, "Resume ");
    } else {
      snprintf(detail, 17, "%3ud ", s / 86400);
      const int columns[] = {9, 6, 2};
      cursor = columns[field];
    }
    int n = strlen(detail);
    snprintf(detail + n, 17 - n, "%02u:%02u:%02u", s / 3600 % 24, s / 60 % 60, s % 60);
  }
  memset(detail + strlen(detail), ' ', 16 - strlen(detail));
  char& testCell = schedule ? text[0][14] : detail[15];
  testCell = frame ? 7 : testMode ? 'T' : ' ';

  // Avoid clearing the display and flickering on each countdown tick.
  bool glyphs = refreshGlyphs(locked, frame);
  if (!glyphs && cursor == oldCursor && !memcmp(shown[0], text[0], 16)
      && !memcmp(shown[1], text[1], 16)) return;
  if (oldCursor >= 0) lcd.noCursor();
  for (int row = 0; row < 2; ++row) {
    for (int col = 0; col < 16; ++col) {
      if (text[row][col] == shown[row][col]) continue;
      lcd.setCursor(col, row);
      lcd.write((uint8_t)text[row][col]);
      shown[row][col] = text[row][col];
    }
  }
  // Creating a glyph leaves some LCD drivers addressing character RAM.
  if (cursor >= 0) { lcd.setCursor(cursor, 1); lcd.cursor(); }
  else if (glyphs) lcd.setCursor(0, 1);
  oldCursor = cursor;
}

void setup() {
  usbData(false);
  restore_interrupts(startupIrqs);
  for (int pin : keys) pinMode(pin, INPUT_PULLUP);
  uint32_t seconds = 0;
  bool ready = openStorage() && restoreSeconds(seconds);
  // Restore the latch before initializing peripherals. Never pulse open
  // on a reboot with a pending lock.
  latch.attach(servoPin, 750, 2250, ready && seconds ? lockedUs : unlockedUs);
  if (ready && seconds) {
    uint64_t now = nowMs();
    deadlineMs = now + seconds * 1000ULL;
    beginLock(now);
  } else {
    phase = ready ? OPEN : FAULT;
    usbData(true);
  }
  if (ready && !restoreSlots() && !seconds) showNotice("Default times", nowMs());
  Wire.setSDA(lcdSda);
  Wire.setSCL(lcdScl);
  // Bound I2C waits so a stuck LCD cannot starve the lock watchdog.
  Wire.setTimeout(3, true);
  lcd.init();
  lcd.backlight();
  if (phase == LOCKED) watchdog_update();
  renderLCD(nowMs());
}

void loop() {
  uint64_t now = nowMs();
  pollReminders(now);
  if (phase == LOCKED) {
    watchdog_update();
    if (now >= deadlineMs) { releaseLock(); renderLCD(nowMs()); return; }
  }
  processButton(readButton(now), now);
  if (phase == CONFIRM && now >= confirmEnd) confirmLock(now);
  serviceSerial(now);
  if (phase == LOCKED && now >= nextSave) {
    bool saved = saveSeconds(secondsLeft(now));
    nextSave = now + (saved ? 300000 : 30000);
    if (!saved) showNotice("Save failed", now);
  }
  renderLCD(nowMs());
  delay(2);
}
