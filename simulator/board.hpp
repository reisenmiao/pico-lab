#pragma once
#include <stdint.h>
#include <stdio.h>
#include <string.h>

// Only hardware is virtual. The sketch handles its own debouncing, timers,
// storage format, settings validation, LCD writes and custom characters.
static uint64_t elapsedMs;
static uint32_t pressedPins;
uint64_t time_us_64() { return elapsedMs * 1000; }
void delay(unsigned) {}  // The host advances the clock between loop() calls.
constexpr int LOW = 0, INPUT_PULLUP = 2;
void pinMode(int, int) {}
int digitalRead(int pin) { return (pressedPins & (1u << pin)) ? LOW : 1; }

struct LiquidCrystal_I2C {
  uint8_t cells[32], glyphs[8][8];
  int position;
  bool light = false;
  constexpr LiquidCrystal_I2C(int, int, int) : cells{}, glyphs{}, position(0) {}
  void init() { memset(cells, ' ', sizeof(cells)); }
  void createChar(int slot, const uint8_t* rows) { memcpy(glyphs[slot], rows, 8); }
  void setCursor(int col, int row) { position = row * 16 + col; }
  void write(uint8_t cell) { cells[position++] = cell; }
  void cursor() {}
  void noCursor() {}
  void backlight() { light = true; }
  void noBacklight() { light = false; }
  void display() {}
  void noDisplay() {}
};

struct Servo {
  int pulse;
  void attach(int, int, int, int initial) { pulse = initial; }
  void writeMicroseconds(int value) { pulse = value; }
};

// Use pointer-free records so a reboot can pass just this small buffer to a
// fresh module instance. Simulated flash is never shared with a physical Pico.
struct Entry {
  char path[32];
  uint8_t bytes[80];  // Two 36-byte schedule blocks.
  size_t size;
};
struct File {
  Entry* entry;
  size_t position = 0;
  explicit operator bool() const { return entry != nullptr; }
  size_t size() const { return entry->size; }
  size_t read(uint8_t* dest, size_t count) {
    if (count > entry->size - position) return 0;
    memcpy(dest, entry->bytes + position, count);
    position += count;
    return count;
  }
  size_t write(const uint8_t* src, size_t count) {
    if (count > sizeof(entry->bytes) - position) return 0;
    memcpy(entry->bytes + position, src, count);
    position += count;
    entry->size = position;
    return count;
  }
  void close() {}
};
uint8_t _FS_start, _FS_end;
struct LittleFSConfig { explicit LittleFSConfig(bool) {} };
struct {
  Entry files[4];
  void setConfig(LittleFSConfig) {}
  bool begin() { return true; }
  bool format() { return false; }
  Entry* find(const char* path) {
    for (auto& f : files) if (!strcmp(f.path, path)) return &f;
    return nullptr;
  }
  bool exists(const char* path) { return find(path) != nullptr; }
  File open(const char* path, const char* mode) {
    Entry* f = find(path);
    if (*mode == 'w') {
      if (!f) f = find("");
      if (!f || strlen(path) >= sizeof(f->path)) return {nullptr};
      strcpy(f->path, path);
      f->size = 0;
    }
    return {f};
  }
  bool rename(const char* from, const char* to) {
    Entry* src = find(from);
    if (!src || strlen(to) >= sizeof(src->path)) return false;
    if (Entry* old = find(to)) *old = {};
    strcpy(src->path, to);
    return true;
  }
} LittleFS;

// No host I/O, electrical faults, or watchdog resets in the simulator.
struct {
  void setSDA(int) {}
  void setSCL(int) {}
  void setTimeout(int, bool) {}
} Wire;
struct {
  explicit operator bool() const { return false; }
  int available() { return 0; }
  int availableForWrite() { return 0; }
  int read() { return -1; }
  void write(const uint8_t*, int) {}
} Serial;
uint32_t save_and_disable_interrupts() { return 0; }
void restore_interrupts(uint32_t) {}
extern "C" bool tud_deinit(uint8_t) { return true; }
extern "C" bool tusb_rhport_init(uint8_t, const void*) { return true; }
void watchdog_enable(int, bool) {}
void watchdog_disable() {}
void watchdog_update() {}
