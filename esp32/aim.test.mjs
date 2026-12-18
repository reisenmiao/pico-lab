import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Aim} from './aim.js';

function camera() {
  const noop = () => {};
  const ctx = {setTransform:noop, rotate:noop, drawImage:noop, strokeRect:noop,
    beginPath:noop, arc:noop, stroke:noop, fill:noop};
  const canvas = {
    ownerDocument:{createElement:() => ({getContext:() => ctx})},
    getContext:() => ctx,
    setPointerCapture:noop,
    getBoundingClientRect() {
      return {left:20, top:10, width:this.width/2, height:this.height/2,
        right:20+this.width/2, bottom:10+this.height/2};
    }
  };
  const aim = new Aim(canvas, noop);
  const frame = () => aim.setPhoto({width:320, height:240, close:noop}, true);
  const event = (x,y) => ({isPrimary:true, button:0, pointerId:1, clientX:20+x/2, clientY:10+y/2});
  const tap = (x,y) => {
    canvas.onpointerdown(event(x,y));
    frame();
    canvas.onpointerup(event(x,y));
  };
  const moves = [];
  aim.liveClick = () => moves.push(aim.movement());
  frame();
  aim.rotate();
  canvas.onpointerdown(event(100,50));
  canvas.onpointermove(event(499,849));
  frame();
  canvas.onpointerup(event(499,849));
  assert.deepEqual(aim.box,{x:100,y:50,width:400,height:800});
  tap(100,150);
  assert.equal(aim.measurement(),36);
  tap(172,150);
  assert.equal(aim.scale,2);
  assert.deepEqual(moves,[]);
  return {canvas, aim, moves, event, tap};
}

test('a live tap uses the rotated crop and measured pointer across frame changes', () => {
  const {aim, moves, tap} = camera();
  tap(300,240);
  assert.deepEqual(moves,[[64,45]]);
  aim.rotate();
  assert.equal(aim.pointer,null);
  assert.equal(aim.scale,null);
  tap(100,100);
  assert.equal(moves.length,1);
});

test('cancel, dragging back to the start, an outside release and a busy camera never click', () => {
  const {canvas, aim, moves, event, tap} = camera();
  canvas.onpointerdown(event(200,100));
  canvas.onpointercancel(event(200,100));
  canvas.onpointerup(event(200,100));
  canvas.onpointerdown(event(200,100));
  canvas.onpointermove(event(240,130));
  canvas.onpointerup(event(200,100));
  canvas.onpointerdown(event(398,100));
  canvas.onpointerup(event(402,100));
  aim.busy = true;
  tap(100,200);
  assert.deepEqual(moves,[]);
});

test('a paused frame only marks the target', () => {
  const {aim, moves, tap} = camera();
  aim.liveClick = null;
  tap(190,230);
  assert.deepEqual(aim.target,{x:190,y:230});
  assert.deepEqual(moves,[]);
});
