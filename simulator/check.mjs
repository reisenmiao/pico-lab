#!/usr/bin/env node
// Run with Node 22+ after rebuilding lock.wasm. No hardware or server required.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSimulator } from "./engine.js";

const read = file => readFileSync(new URL(file, import.meta.url));
const wasm = new WebAssembly.Module(read("./lock.wasm"));
const fresh = () => createSimulator(wasm);
const lcd = sim => Buffer.from(sim.memory.buffer, sim.rows(), 32).toString("latin1");
const detail = sim => lcd(sim).slice(16).trimEnd();
const advanceProgram = sim => { sim.tap(1); sim.tap(1); };
const OPEN = 0, CONFIRM = 1, LOCKED = 2;
const NORMAL = 0, SET_TIME = 1, PERIOD = 2;

// Sharing one WebAssembly module is valid only while these are the only
// differences between the hardware versions.
function behavior(board) {
  return read(`../assets/arduino/Project_15_Timer_Phone_Lock_${board}.ino`)
    .toString().split(/\r?\n/)
    .filter(line => !/^(\/\/|const int (keys\[\]|lcdSda) =|const char\* wiringName =)/.test(line));
}
assert.deepEqual(behavior("Original"), behavior("R2"));
assert.deepEqual(WebAssembly.Module.imports(wasm), []);

{
  const sim = fresh();
  assert.equal(sim.clock(), -1);
  assert.equal(sim.cursor(), 9);
  assert.match(lcd(sim), /^Normal/);
  sim.tap(2);
  assert.equal(sim.minutes(), 2);
  sim.tap(4);
  assert.equal(sim.phase(), CONFIRM);
  sim.advance(sim.untilConfirm() - 10);
  sim.tap(3); // A press beginning just before confirmation cancels it.
  assert.equal(sim.phase(), OPEN);
  sim.tap(4);
  sim.advance(sim.untilConfirm());
  assert.equal(sim.remaining(), 120);
  sim.tap(3);
  assert.equal(sim.screen(), 0);
  sim.tap(2);
  assert.equal(sim.screen(), 1);
  assert.equal(sim.remaining(), 120, "waking must consume the first press");
  sim.tap(2);
  assert.equal(sim.remaining(), 180);
  sim.tap(4); sim.tap(4); sim.tap(4);
  assert.equal(sim.phase(), LOCKED, "normal mode rejects early release");
  sim.advance(sim.untilRelease());
  assert.equal(sim.phase(), OPEN);
  assert.equal(sim.minutes(), 2);
}

{
  const sim = fresh();
  sim.button(1, 1);
  sim.advance(500);
  assert.equal(lcd(sim).charCodeAt(31), 7);
  const animation = new Uint8Array(sim.memory.buffer, sim.glyphs() + 56, 8);
  assert.deepEqual([...animation], [31, 4, 0, 0, 0, 0, 0, 0]);
  sim.advance(1500);
  sim.button(1, 0);
  assert.equal(sim.test(), 1);
  sim.tap(4);
  sim.advance(5000);
  sim.tap(4); sim.tap(4);
  sim.advance(501);
  sim.tap(4);
  assert.equal(sim.phase(), LOCKED);
  sim.tap(4); sim.tap(4);
  assert.equal(sim.phase(), OPEN);
  sim.tap(1, 2100);
  assert.equal(sim.test(), 0);
}

{
  const sim = fresh();
  advanceProgram(sim);
  assert.equal(sim.program(), SET_TIME);
  sim.tap(2); // Tuesday
  sim.tap(1); sim.tap(2); // 01
  sim.tap(1); sim.tap(3); // 59
  sim.tap(4);
  assert.equal(sim.program(), PERIOD);
  assert.equal(sim.clock(), 86400 + 3600 + 59 * 60);
  advanceProgram(sim);
  assert.equal(sim.program(), NORMAL);
  sim.tap(4);
  sim.advance(sim.untilRelease());
  const after = sim.clock();
  assert.equal(after, 86400 + 7200 + 5, "normal unlock preserves weekday and clock");
  advanceProgram(sim);
  sim.advance(60000);
  assert.equal(detail(sim), "Tue 02:01 Save");
  sim.tap(4);
  assert.equal(sim.clock(), after + 60, "viewing Set time must not reset seconds");
}

{
  const sim = fresh();
  assert.equal(sim.apply(0, 2, 60, 60), 0);
  assert.equal(sim.apply(604800, 1, 0), 0);
  assert.equal(sim.apply(604780, 2, 0, 480), 1); // Sunday 23:59:40
  assert.equal(detail(sim), "Sun 23:59>00:00");
  sim.tap(4);
  sim.advance(sim.untilConfirm());
  assert.equal(sim.apply(0, 1, 15), 0, "locked settings must stay unchanged");
  sim.advance(sim.untilRelease());
  assert.equal(sim.clock(), 0);
  assert.equal(detail(sim), "Mon 00:00>08:00");
  sim.reboot();
  assert.equal(sim.recovered(), 1);
  assert.equal(sim.clock(), 0, "Monday midnight is a valid saved time");
  assert.equal(sim.slotCount(), 2);
  assert.equal(sim.slot(1), 480);
  sim.tap(4);
  assert.equal(sim.program(), SET_TIME, "a recovered clock requires confirmation");
  sim.tap(4);
  assert.equal(sim.recovered(), 0);
  sim.tap(4);
  sim.advance(305000); // Confirmation and one five-minute checkpoint.
  assert.equal(sim.phase(), LOCKED);
  const remaining = sim.remaining();
  sim.advance(35000);
  sim.reboot();
  assert.equal(sim.phase(), LOCKED);
  assert.equal(sim.remaining(), remaining);
  assert.equal(sim.recovered(), 1);
  sim.advance(sim.untilRelease());
  assert.equal(sim.phase(), OPEN);
  assert.equal(sim.clock(), 8 * 3600);
  assert.equal(fresh().clock(), -1, "instances must not share storage");
}

{
  const sim = fresh();
  sim.apply(55, 1, 1);
  sim.tap(4);
  assert.equal(sim.phase(), OPEN);
  assert.equal(detail(sim), "Too close");
  sim.advance(8 * 86400000);
  assert.equal(sim.clock(), 86455);
  assert.equal(detail(sim), "Tue 00:00>00:01");
}

console.log("Chapter 15 simulator passed controls, LCD, clock, rollover and recovery checks.");
