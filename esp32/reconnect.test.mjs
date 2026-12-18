import {test} from 'node:test';
import assert from 'node:assert/strict';
import {saveForReload, takeReloadSession, previouslySelectedPort} from './reconnect.js';

const camera = (vid = 0x303a, pid = 0x1001) => ({
  getInfo: () => ({usbVendorId:vid, usbProductId:pid})
});

function tab(t, type = 'reload') {
  const saved = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {configurable:true, value:{
    setItem: (key, value) => saved.set(key, value),
    getItem: key => saved.get(key) ?? null,
    removeItem: key => saved.delete(key)
  }});
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else delete globalThis.sessionStorage;
  });
  t.mock.method(performance, 'getEntriesByType', () => [{type}]);
}

test('one refresh restores the confirmed model and controller visibility once', async t => {
  tab(t);
  saveForReload(camera(), true);
  const session = takeReloadSession();
  assert.equal(session.showController, true);
  assert.equal(takeReloadSession(), undefined);
  const selected = camera();
  const serial = {getPorts: async () => [
    camera(0x2e8a, 0x000a), camera(0x303a, 0x0002),
    {...camera(), connected:false}, selected
  ]};
  assert.equal(await previouslySelectedPort(serial, session.model), selected);
});

test('new navigation never reuses a saved connection', t => {
  tab(t, 'navigate');
  saveForReload(camera(), true);
  assert.equal(takeReloadSession(), undefined);
});

test('disconnect and ports without USB identifiers leave no selection', t => {
  tab(t);
  for (const port of [null, {getInfo: () => ({})}]) {
    saveForReload(camera(), true);
    saveForReload(port, false);
    assert.equal(takeReloadSession(), undefined);
  }
});

test('no permission, a different model or multiple matches require a manual selection', async t => {
  tab(t);
  saveForReload(camera(), false);
  const {model, showController} = takeReloadSession();
  assert.equal(showController, false);
  for (const ports of [[], [camera(0x1a86, 0x7523)], [camera(), camera()]]) {
    await assert.rejects(previouslySelectedPort({getPorts:async () => ports}, model), /Connect ESP32/);
  }
});
