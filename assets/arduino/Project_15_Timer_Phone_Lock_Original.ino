#include <Servo.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <LittleFS.h>
#include <pico/time.h>
#include <algorithm>

// Original breadboard and two-layer carrier. B1 Unit, B2 Increase, B3 Decrease, B4 Start.
// Hold B1 for 2 s in setup to switch Normal/Test. T marks Test on the LCD.
// In Test only, tap B4 three times while locked to release the latch.
// Hold B4 for 2 s to blank the LCD. The next press only wakes the screen.
const int keys[] = {2, 3, 4, 5};
const int lcdSda = 0, lcdScl = 1, servoPin = 16;
const int unlockedUs = 750;       // 0 degrees
const int lockedUs = 1650;        // 90 degrees
Servo latch;
LiquidCrystal_I2C lcd(0x27, 16, 2);

enum Mode { SET_TIME, CONFIRM, LOCKED, STORAGE_ERROR };
Mode mode = SET_TIME;
bool testMode = false;
bool screenOn = true;
unsigned startPresses = 0;
uint64_t lastStartMs = 0;
const int maxMinutes = 365 * 24 * 60;
const int steps[] = {1, 60, 1440};
int minutes = 1, unit = 0;
uint64_t deadlineMs, nextSaveMs;
uint32_t lastShown = UINT32_MAX;
uint64_t addErrorUntil;
int highlightedKey = 0;
uint64_t highlightUntil;

// A 64 KiB LittleFS partition is selected by the course compiler.
// Only format a completely blank partition on first use.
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

// Old timer records have the high bit clear and resume in Normal mode.
const uint32_t testFlag = 1UL << 31;
struct Record { uint32_t value, inverse; };
const char* recordPath = "/phone-timer";

bool restoreSeconds(uint32_t &seconds) {
  if (!LittleFS.exists(recordPath)) return true;
  File f = LittleFS.open(recordPath, "r");
  Record r;
  if (!f || f.size() != sizeof(r) || f.read((uint8_t*)&r, sizeof(r)) != sizeof(r)) return false;
  if (r.inverse != ~r.value || (r.value & ~testFlag) > maxMinutes * 60U) return false;
  seconds = r.value & ~testFlag;
  testMode = seconds && (r.value & testFlag);
  return true;
}

bool saveSeconds(uint32_t seconds) {
  uint32_t value = seconds;
  if (seconds && testMode) value |= testFlag;
  Record r = {value, ~value};
  const char* temp = "/phone-timer.tmp";
  File f = LittleFS.open(temp, "w");
  if (!f || f.write((const uint8_t*)&r, sizeof(r)) != sizeof(r)) return false;
  f.close();
  return LittleFS.rename(temp, recordPath);
}

enum Action { NONE, UNIT, INCREASE, DECREASE, START_TIMER, SWITCH_MODE, SCREEN_OFF, WAKE };
const uint64_t holdMs = 2000;

int holdAction(int button) {
  if (button == START_TIMER) return SCREEN_OFF;
  return mode == SET_TIME ? SWITCH_MODE : NONE;
}

// Wait for release before treating B1 or B4 as a tap. A hold, a wake press
// or overlapping buttons consume the gesture until all keys are released.
int readKey(uint64_t now, int &pressed) {
  static int raw = 0, stable = -1, held = NONE;
  static Mode pressedIn = SET_TIME;
  static uint64_t changed = 0, pressedAt = 0, repeatAt = 0;
  int mask = 0;
  for (int i = 0; i < 4; ++i) {
    if (digitalRead(keys[i]) == LOW) mask |= 1 << i;
  }
  if (mask != raw) { raw = mask; changed = now; }
  if (now - changed < 30) return NONE;
  if (raw != stable) {
    bool fresh = stable == 0;
    stable = raw;
    int previous = held;
    held = NONE;
    if (!raw) {
      if (pressedIn != mode || (previous != UNIT && previous != START_TIMER)) return NONE;
      // Measure edge to edge, including a release exactly on the threshold.
      return changed - pressedAt >= holdMs ? holdAction(previous) : previous;
    }
    if (!fresh || (raw & (raw - 1))) return NONE;
    if (!screenOn) return WAKE;
    for (int i = 0; i < 4; ++i) {
      if (raw == (1 << i)) pressed = i + 1;
    }
    // Cancel a pending lock on press, even if the user keeps holding.
    if (mode == CONFIRM || mode == STORAGE_ERROR) return pressed;
    pressedAt = changed;
    pressedIn = mode;
    held = pressed;
    if (held == UNIT || held == START_TIMER) return NONE;
    repeatAt = now + 500;
    return held;
  }
  if (!held || mode != pressedIn) return NONE;
  if (held == UNIT || held == START_TIMER) {
    if (now - pressedAt < holdMs) return NONE;
    int key = held;
    held = NONE;
    return holdAction(key);
  }
  if (mode == SET_TIME && now >= repeatAt) {
    repeatAt = now + 125;
    pressed = held;
    return held;
  }
  return NONE;
}

// Keep every character in its own LCD cell. Only write cells that changed.
void writeRow(int row, const char* text) {
  static char shown[2][16] = {};
  lcd.noCursor();
  for (int col = 0; col < 16; ++col) {
    char ch = *text ? *text++ : ' ';
    if (row == 1 && col == 15 && testMode) ch = 'T';
    if (shown[row][col] != ch) {
      lcd.setCursor(col, row);
      lcd.write((uint8_t)ch);
      shown[row][col] = ch;
    }
  }
}

void markUnit() {
  const int columns[] = {9, 6, 2};  // Minutes, hours, days
  lcd.setCursor(columns[unit], 1);
  lcd.cursor();
}

void showStatus(bool locked) {
  // The right seven cells always label B1-B4: options, plus, minus, lock.
  char line[] = "Unlocked \x01 + - \x02";
  if (locked) memcpy(line, "Locked  ", 8);
  if (highlightedKey) {
    int col = 9 + 2 * (highlightedKey - 1);
    line[col] = 2 + highlightedKey;
  }
  writeRow(0, line);
}

void updateHighlight(int key, uint64_t now) {
  if (key) highlightUntil = now + 200;
  else if (now < highlightUntil) return;
  if (key == highlightedKey) return;
  highlightedKey = key;
  showStatus(mode == LOCKED);
  if (mode == SET_TIME || (mode == LOCKED && now >= addErrorUntil)) markUnit();
}

void showTime(uint32_t seconds) {
  char line[17];
  snprintf(line, sizeof(line), "%3lud %02lu:%02lu:%02lu", (unsigned long)(seconds / 86400),
           (unsigned long)(seconds / 3600 % 24), (unsigned long)(seconds / 60 % 60), (unsigned long)(seconds % 60));
  writeRow(1, line);
  markUnit();
}

void showSetup() {
  mode = SET_TIME;
  showStatus(false);
  showTime(minutes * 60U);
}

void storageError() {
  mode = STORAGE_ERROR;
  showStatus(false);
  writeRow(1, "Storage error");
}

void finishCountdown() {
  latch.writeMicroseconds(unlockedUs);
  if (saveSeconds(0)) showSetup();
  else storageError();
}

void startCountdown(uint32_t seconds, uint64_t now) {
  mode = LOCKED;
  startPresses = 0;
  unit = 0;  // Start with one-minute extensions.
  deadlineMs = now + seconds * 1000ULL;
  nextSaveMs = now + 300000;
  latch.writeMicroseconds(lockedUs);
  addErrorUntil = 0;
  showStatus(true);
  showTime(seconds);
  lastShown = seconds;
}

void extendCountdown(uint64_t now) {
  const uint64_t limit = now + maxMinutes * 60000ULL;
  const uint64_t extended = std::min<uint64_t>(deadlineMs + steps[unit] * 60000ULL, limit);
  if (extended <= deadlineMs || (limit - deadlineMs) < 1000) return;
  uint32_t seconds = (extended - now + 999) / 1000;
  if (!saveSeconds(seconds)) {
    writeRow(1, "Add failed");
    addErrorUntil = now + 2000;
    lastShown = UINT32_MAX;
    return;
  }
  deadlineMs = extended;
  nextSaveMs = now + 300000;
  addErrorUntil = 0;
}

void setup() {
  for (int pin : keys) pinMode(pin, INPUT_PULLUP);
  Wire.setSDA(lcdSda); Wire.setSCL(lcdScl);
  lcd.init(); lcd.backlight();
  uint8_t optionsIcon[8] = {0, 0b11111, 0, 0b11111, 0, 0b11111, 0, 0};
  uint8_t lockIcon[8] = {0b01110, 0b01010, 0b01010, 0b11111, 0b10001, 0b10001, 0b11111, 0};
  lcd.createChar(1, optionsIcon);
  lcd.createChar(2, lockIcon);
  uint8_t plus[8] = {0, 4, 4, 31, 4, 4, 0, 0};
  uint8_t minus[8] = {0, 0, 0, 31, 0, 0, 0, 0};
  const uint8_t* icons[] = {optionsIcon, plus, minus, lockIcon};
  for (int i = 0; i < 4; ++i) {
    uint8_t inverse[8];
    for (int row = 0; row < 8; ++row) inverse[row] = icons[i][row] ^ 0x1f;
    lcd.createChar(3 + i, inverse);
  }
  uint32_t seconds = 0;
  bool ready = openStorage() && restoreSeconds(seconds);
  latch.attach(servoPin, 750, 2250, ready && seconds ? lockedUs : unlockedUs);
  if (!ready) storageError();
  else if (seconds) startCountdown(seconds, time_us_64() / 1000);
  else showSetup();
}

void loop() {
  uint64_t now = time_us_64() / 1000;
  int pressed = NONE;
  int key = readKey(now, pressed);
  updateHighlight(pressed, now);
  if (pressed && pressed != START_TIMER) startPresses = 0;
  // The LCD keeps its text in memory while dark. Keep servicing the timer.
  if (key == SCREEN_OFF || key == WAKE) {
    startPresses = 0;
    screenOn = key == WAKE;
    if (screenOn) {
      lcd.display();
      lcd.backlight();
    } else {
      lcd.noDisplay();
      lcd.noBacklight();
    }
    key = NONE;
  }
  if (mode == SET_TIME) {
    if (!key) return;
    if (key == START_TIMER) {
      mode = CONFIRM;
      deadlineMs = now + 5000;
      lastShown = UINT32_MAX;
      lcd.noCursor();
    } else {
      if (key == SWITCH_MODE) testMode = !testMode;
      if (key == UNIT) unit = (unit + 1) % 3;
      if (key == INCREASE) minutes = min(maxMinutes, minutes + steps[unit]);
      if (key == DECREASE) minutes = max(1, minutes - steps[unit]);
      showSetup();
    }
    return;
  }
  if (mode == STORAGE_ERROR) return;
  uint32_t left = now >= deadlineMs ? 0 : (deadlineMs - now + 999) / 1000;
  if (mode == CONFIRM) {
    if (key) { showSetup(); return; }
    if (!left) {
      if (saveSeconds(minutes * 60U)) startCountdown(minutes * 60U, time_us_64() / 1000);
      else storageError();
    } else if (left != lastShown) {
      char line[17];
      snprintf(line, sizeof(line), "Locks in %u s", (unsigned)left);
      writeRow(1, line);
      lastShown = left;
    }
    return;
  }
  if (!left) {
    finishCountdown();
    return;
  }
  if (testMode && key == START_TIMER) {
    if (now - lastStartMs > 500) startPresses = 0;
    lastStartMs = now;
    if (++startPresses == 3) {
      finishCountdown();
      return;
    }
  }
  if (key == UNIT) {
    unit = (unit + 1) % 3;
    if (now >= addErrorUntil) markUnit();
  } else if (key == INCREASE) {
    extendCountdown(now);
    left = (deadlineMs - now + 999) / 1000;
  }
  if (now >= nextSaveMs) {
    bool saved = saveSeconds(left);
    nextSaveMs = now + (saved ? 300000 : 30000);
  }
  if (left != lastShown && now >= addErrorUntil) {
    showTime(left);
    lastShown = left;
  }
}
