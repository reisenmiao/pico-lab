// One instance per sheet. Only the virtual LittleFS survives a power cycle.
// Both the clock and the buttons are driven by the caller, with no USB access.
export function createSimulator(module) {
  const simulator = {
    reboot: () => start(flash(simulator)),
    applySchedule({seconds, times, reminders = []}) {
      if (times.length > 8 || reminders.length > 8) return false;
      const unlocks = [...times, ...Array(8 - times.length).fill(0)];
      return !!simulator.apply(seconds, times.length, ...unlocks, reminders.length, ...reminders);
    }
  };

  function flash(api) {
    return new Uint8Array(api.memory.buffer, api.flash(), api.flashSize());
  }

  function start(saved) {
    const api = new WebAssembly.Instance(module).exports;
    api._initialize();
    if (saved) flash(api).set(saved);
    api.init();
    Object.assign(simulator, api);
  }

  start();
  return simulator;
}
