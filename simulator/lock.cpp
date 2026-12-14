#include "board.hpp"
// Original and R2 differ only in pin assignments and the USB wiring label.
#include "../assets/arduino/Project_15_Timer_Phone_Lock_Original.ino"

#define API(name) extern "C" __attribute__((export_name(#name)))

API(init) void simInit() {
  initVariant();
  setup();
  elapsedMs += 30;  // Stabilize the initially released buttons.
  loop();
}

// Skip idle time while visiting every confirmation, autosave and deadline.
// The sketch polls every two milliseconds while interpreting held buttons.
API(advance) void simAdvance(double ms) {
  if (!(ms > 0 && ms <= 366.0 * 86400000)) return;
  uint64_t end = elapsedMs + (uint64_t)ms;
  while (elapsedMs < end) {
    uint64_t next = end;
    if (phase == CONFIRM) next = std::min(next, confirmEnd);
    if (phase == LOCKED) next = std::min(next, std::min(nextSave, deadlineMs));
    if (held && phase == OPEN) next = std::min(next, elapsedMs + 2);
    elapsedMs = next;
    loop();
  }
}

API(button) void simButton(int id, int down) {
  if (id < 1 || id > 4) return;
  uint32_t mask = 1u << keys[id - 1];
  if ((bool)(pressedPins & mask) == (bool)down) return;
  pressedPins ^= mask;
  loop();
  simAdvance(30);  // Include debounce on both edges, including quick clicks.
}

API(tap) void simTap(int id, int duration) {
  simButton(id, 1);
  simAdvance(duration > 0 ? duration - 30 : 50);
  simButton(id, 0);
}

// Use the same command parser as the Pico controller without touching USB.
API(apply) int simApply(int seconds, int count,
                        int a, int b, int c, int d, int e, int f, int g, int h) {
  const int values[] = {a, b, c, d, e, f, g, h};
  if (count < 1 || count > 8) return 0;
  char line[64];
  int n = snprintf(line, sizeof(line), "PL15 SET %d", seconds);
  for (int i = 0; i < count; ++i) {
    if (values[i] < 0 || values[i] >= 1440) return 0;
    n += snprintf(line + n, sizeof(line) - n, " %d", values[i]);
  }
  bool ok = !applySettings(line, nowMs());
  loop();
  return ok;
}

API(rows) uint8_t* simRows() { return lcd.cells; }
API(glyphs) uint8_t* simGlyphs() { return lcd.glyphs[0]; }
API(cursor) int simCursor() { return oldCursor; }
API(screen) int simScreen() { return screenOn; }
API(phase) int simPhase() { return phase; }
API(program) int simProgram() { return program; }
API(test) int simTest() { return testMode; }
API(minutes) int simMinutes() { return minutes; }
API(field) int simField() { return field; }
API(now) double simNow() { return nowMs(); }
API(clock) int simClock() { return clockSet ? int(clockMs(nowMs()) / 1000 % 604800) : -1; }
API(recovered) int simRecovered() { return clockRecovered; }
API(slotCount) int simSlotCount() { return slotCount; }
API(slot) int simSlot(int i) { return i >= 0 && i < slotCount ? slots[i] : -1; }
API(remaining) int simRemaining() { return phase == LOCKED ? secondsLeft(nowMs()) : 0; }
API(untilConfirm) double simUntilConfirm() { return phase == CONFIRM ? confirmEnd - nowMs() : 0; }
API(untilRelease) double simUntilRelease() {
  return phase == CONFIRM || phase == LOCKED ? deadlineMs - nowMs() : 0;
}
API(flash) Entry* simFlash() { return LittleFS.files; }
API(flashSize) int simFlashSize() { return sizeof(LittleFS.files); }
