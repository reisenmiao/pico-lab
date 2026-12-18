// A USB vendor/product pair describes a model, not an individual board.
// Only reuse a previous selection when a single permitted port matches it.
const key = 'pico-course:esp32-reload';

function usbModel(port) {
  const {usbVendorId, usbProductId} = port.getInfo();
  if (!Number.isInteger(usbVendorId) || !Number.isInteger(usbProductId)) return null;
  return usbVendorId + ':' + usbProductId;
}

export function saveForReload(port, showController) {
  try {
    const model = port && usbModel(port);
    if (model) sessionStorage.setItem(key, JSON.stringify({model, showController}));
    else sessionStorage.removeItem(key);
  } catch { /* Manual connection works with storage disabled. */ }
}

export function takeReloadSession() {
  try {
    const saved = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') return;
    const session = JSON.parse(saved);
    if (typeof session?.model === 'string') return session;
  } catch { /* No usable session in this tab. */ }
}

export async function previouslySelectedPort(serial, model) {
  const ports = await serial.getPorts();
  const matches = ports.filter(port => port.connected !== false && usbModel(port) === model);
  if (matches.length > 1) throw new Error('Several matching USB ports. Choose Connect ESP32 to select your board.');
  if (!matches.length) throw new Error('ESP32 unavailable. Check the cable and choose Connect ESP32.');
  return matches[0];
}
