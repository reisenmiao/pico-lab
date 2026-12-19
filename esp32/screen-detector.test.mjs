import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectScreen} from './screen-detector.js';

const w=240, h=180;
function image(gray) {
  const rgba = new Uint8ClampedArray(w*h*4);
  for (let y=0; y<h; y++) {
    for (let x=0; x<w; x++) {
      const i = 4*(y*w+x);
      rgba[i] = rgba[i+1] = rgba[i+2] = gray(x+.5,y+.5);
      rgba[i+3] = 255;
    }
  }
  return rgba;
}

// Draw a rounded rectangular display with a dark widget. The small
// perspective term makes the bottom of the display slightly wider.
function phone(angle, {notch=true, perspective=0, background=8, length=148, width=70}={}) {
  const c=Math.cos(angle), s=Math.sin(angle);
  const expected = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>{
    const x=i*width/2*(1+j*perspective), y=j*length/2;
    return {x:w/2+c*x-s*y, y:h/2+s*x+c*y};
  });
  const rgba=image((x,y)=>{
    x-=w/2;
    y-=h/2;
    const v=c*y-s*x, u=(c*x+s*y)/(1+perspective*2*v/length);
    const a=width/2-Math.abs(u), b=length/2-Math.abs(v);
    if (Math.hypot(Math.max(0,7-a),Math.max(0,7-b))>7) return background;
    if (notch && v<0 && b<width*.07 && Math.abs(u)<width*.2) return 16;
    if (v<0 && b>width*.16 && b<width*.6 && a>width*.08) return 36;
    return 183+x*.3+y*.17;
  });
  return {rgba,expected};
}

test('finds the notched end, in clockwise order, at different camera rotations',()=>{
  for (const degrees of [0,30,90,120,180,235,270,352]) {
    const {rgba,expected}=phone(degrees*Math.PI/180,{perspective:.09});
    const result=detectScreen(rgba,w,h);
    assert.ok(result && result.top!==null, 'missing notch at '+degrees);
    expected.forEach(({x,y},i)=>{
      const p=result.corners[(result.top+i)%4];
      assert.ok(Math.hypot(p.x-x,p.y-y)<3,'wrong corner at '+degrees+'°');
    });
  }
});

test('does not invent a top without a notch',()=>{
  const {rgba}=phone(.34,{notch:false,background:80});
  const result=detectScreen(rgba,w,h);
  assert.ok(result);
  assert.equal(result.top,null);
});

test('supports modest clipping near a corner on the image boundary',()=>{
  const {rgba}=phone(-Math.PI/2+.11,{length:236,width:109});
  const {corners,top}=detectScreen(rgba,w,h);
  assert.ok(top!==null && corners[top].x<12);
  for (const {x,y} of corners) assert.ok(x>=0 && x<=w && y>=0 && y<=h);
});

test('rejects blank frames, gradients, squares, ovals, and small bright patches',()=>{
  for (const pixels of [
    image(()=>0), image(()=>232), image((x,y)=>x*.7+y*.2),
    image((x,y)=>Math.abs(x-110)<54 && Math.abs(y-80)<54 ? 220:5),
    image((x,y)=>((x-120)/94)**2+((y-90)/45)**2<1 ? 180:12),
    image((x,y)=>x>50 && x<90 && y>50 && y<70 ? 170:20)
  ]) assert.equal(detectScreen(pixels,w,h), null);
});
