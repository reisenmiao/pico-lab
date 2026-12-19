import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Aim} from './aim.js';
import {ScreenView, orient, rectify} from './screen-view.js';

const point = (x,y) => ({x,y});
const pixels = (width,height) => ({width,height,data:new Uint8ClampedArray(width*height*4)});

test('a notch overrides the default top and the prior orientation survives a hidden notch', () => {
  const [a,b,c,d] = [point(0,0),point(240,0),point(240,120),point(0,120)];
  const corners = [a,b,c,d];
  assert.deepEqual(orient({corners,top:null}),[d,a,b,c]);
  const previous = orient({corners,top:1});
  assert.deepEqual(previous,[b,c,d,a]);
  assert.deepEqual(orient({corners:[c,d,a,b],top:null},previous),previous);
});

test('rectification preserves pixels, rotates and samples a trapezoid at the diagonal intersection', () => {
  const src = pixels(40,50), dest = pixels(40,50);
  for (let y=0; y<50; y++) for (let x=0; x<40; x++)
    src.data.set([2*x,2*y,11,255],4*(40*y+x));
  const corners = [point(0,0),point(40,0),point(40,50),point(0,50)];
  assert.ok(rectify(src,dest,corners));
  assert.deepEqual(dest.data,src.data);
  const rotated = pixels(50,40);
  assert.ok(rectify(src,rotated,orient({corners,top:3})));
  assert.deepEqual([...rotated.data.slice(0,4)],[0,98,11,255]);
  const small = pixels(5,7);
  assert.ok(rectify(src,small,[point(8,4),point(28,4),point(36,44),point(0,44)]));
  // The diagonals cross at (18, 18.286), halfway across the output.
  assert.deepEqual([...small.data.slice(4*17,4*18)],[35,36,11,255]);
  assert.equal(rectify(src,small,Array(4).fill(point(1,1))),false);
});

// Only the canvas I/O is stubbed. Both detection and rectification run on pixels.
const noop = () => {};
const doc = {
  createElement() {
    const ctx = {
      drawImage(frame) { this.frame = frame; },
      getImageData(x,y,w,h) { return this.frame.image(w,h); },
      createImageData:pixels, putImageData:noop,
      setTransform() { this.flipped = false; },
      scale(x) { this.flipped = x < 0; },
      rotate:noop, beginPath:noop, arc:noop, stroke:noop, fill:noop
    };
    ctx.canvas = {ownerDocument:doc, getContext:()=>ctx};
    return ctx.canvas;
  }
};

function frame({width=320, right=false, shift=0, blank=false}={}) {
  return {width, height:width*.75, close:noop, image(w,h) {
    const image = pixels(w,h);
    if (blank) return image;
    for (let y=h/4; y<3*h/4; y++) {
      const notch = Math.abs(y-h/2)<h/10 ? 8 : 0;
      const start = Math.round((40+shift+(right ? 0 : notch))*w/320);
      const end = Math.round((280+shift-(right ? notch : 0))*w/320);
      image.data.fill(220,4*(y*w+start),4*(y*w+end));
    }
    return image;
  }};
}

test('live view holds through brief occlusion but a still never uses stale corners', () => {
  const view = new ScreenView(doc);
  const dark = frame({blank:true});
  view.read(frame(),true,1000);
  const points = view.points;
  assert.ok(points);
  view.read(frame({right:true}),true,1010);
  assert.equal(view.points,points);
  view.read(dark,true,1100);
  assert.equal(view.points,points);
  view.read(dark,true,1400);
  assert.equal(view.points,null);
  view.read(frame(),true,1600);
  assert.ok(view.points);
  view.read(dark,false,1601);
  assert.equal(view.points,null);
  assert.equal(view.size,null);
});

function camera() {
  const aim = new Aim(doc.createElement('canvas'),noop);
  aim.screen = new ScreenView(doc);
  aim.setAutoCrop(true);
  return aim;
}

test('webcam uses native crop pixels and unmirrors only the fitted view', () => {
  const aim = camera();
  aim.setPhoto(frame({width:640}),true,true);
  const photo = aim.photo, ctx = photo.getContext('2d');
  assert.deepEqual([photo.width,photo.height],[240,480]);
  assert.equal(ctx.flipped,true);
  aim.rotate();
  assert.deepEqual([photo.width,photo.height],[480,240]);
  aim.setAutoCrop(false);
  assert.deepEqual([photo.width,photo.height],[640,480]);
  assert.equal(ctx.flipped,false);
});

test('phone pointer coordinates stay consistent from live preview to a full-size still', () => {
  const aim = camera();
  aim.setPhoto(frame(),true);
  assert.deepEqual([aim.photo.width,aim.photo.height],[384,768]);
  aim.scale = 2;
  aim.pointer = point(90,110);
  aim.setPhoto(frame({width:1024}),false);
  assert.deepEqual([aim.photo.width,aim.photo.height],[384,768]);
  assert.equal(aim.scale,2);
  assert.equal(aim.pointer,null);
});

for (const [reason,change] of [
  ['losing the screen',{blank:true}],
  ['moving the phone',{shift:20}],
  ['reversing the notch',{right:true}]
]) {
  test(reason+' cancels calibration and any pending tap', t => {
    let now = 1000;
    t.mock.method(performance,'now',()=>now);
    const aim = camera();
    aim.setPhoto(frame(),true);
    aim.pointer = aim.start = point(50,60);
    aim.scale = 2;
    now += 100;
    aim.setPhoto(frame({shift:1}),true);
    assert.equal(aim.scale,2);
    assert.deepEqual(aim.pointer,point(50,60));
    now += 400;
    aim.setPhoto(frame(change),true);
    assert.equal(aim.cropped,!change.blank);
    assert.equal(aim.scale,null);
    assert.equal(aim.pointer,null);
    assert.equal(aim.start,null);
  });
}
