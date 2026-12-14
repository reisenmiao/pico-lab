// One instance per sheet. Only the virtual LittleFS survives a power cycle.
// Both the clock and the buttons are driven by the caller, with no USB access.
export function createSimulator(module) {
  const simulator = { reboot: () => start(flash(simulator)) };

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
