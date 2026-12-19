import { detectScreen } from './screen-detector.js?v=screen-1';

const distance = (a,b) => Math.hypot(a.x - b.x, a.y - b.y);
const dimensions = p => [0,1].map(i =>
  (distance(p[i], p[i+1]) + distance(p[i+2], p[(i+3)%4])) / 2);

// The camera in the course photo has the phone's earpiece at the left.
// With no visible notch prefer the last orientation, then the upper/left end.
export function orient({corners, top}, previous) {
  const edge = i => [0,1,2,3].map(d => corners[(i+d)%4]);
  if (top != null) return edge(top);
  const [w,h] = dimensions(corners);
  const a = edge(w < h ? 0 : 1), b = edge(w < h ? 2 : 3);
  if (previous) {
    const delta = points => points.reduce((s,p,i) => s + distance(p,previous[i]), 0);
    return delta(a) < delta(b) ? a : b;
  }
  const dx = a[0].x + a[1].x - b[0].x - b[1].x;
  const dy = a[0].y + a[1].y - b[0].y - b[1].y;
  return (Math.abs(dx) > Math.abs(dy) ? dx : dy) < 0 ? a : b;
}

// Inverse perspective map from the unit square to the four screen edges.
// Sample from the original frame, never from the small detection preview.
export function rectify(source, dest, corners) {
  const [a,b,c,d] = corners;
  const dx = b.x-c.x, dy = b.y-c.y, ex = d.x-c.x, ey = d.y-c.y;
  const det = dx*ey - ex*dy;
  if (Math.abs(det) < 1) return false;
  const sx = a.x-b.x+c.x-d.x, sy = a.y-b.y+c.y-d.y;
  const g = (sx*ey-ex*sy)/det, h = (dx*sy-sx*dy)/det;
  const {width:w, height:t, data:out} = dest;
  const {width:sw, height:sh, data:src} = source;
  const ax = ((1+g)*b.x-a.x)/w, ay = ((1+g)*b.y-a.y)/w;
  const bx = ((1+h)*d.x-a.x)/t, by = ((1+h)*d.y-a.y)/t;
  const stride = 4*sw;
  let index = 0;
  for (let j=0; j<t; j++) {
    let px = a.x + ax*.5 + bx*(j+.5), py = a.y + ay*.5 + by*(j+.5);
    let z = 1 + .5*g/w + (j+.5)*h/t;
    for (let i=0; i<w; i++, px+=ax, py+=ay, z+=g/w) {
      const x = Math.max(0, Math.min(sw-1.00001, px/z - .5));
      const y = Math.max(0, Math.min(sh-1.00001, py/z - .5));
      const ix = x|0, iy = y|0, u = x-ix, v = y-iy;
      const p = iy*stride + ix*4;
      for (let k=p; k<p+3; k++) {
        const col = src[k]*(1-u) + src[k+4]*u;
        out[index++] = col*(1-v) + (src[k+stride]*(1-u) + src[k+stride+4]*u)*v;
      }
      out[index++] = 255;
    }
  }
  return true;
}

export class ScreenView {
  constructor(doc) {
    const layer = () => doc.createElement('canvas').getContext('2d',{willReadFrequently:true});
    this.small = layer();
    this.raw = layer();
    this.output = layer();
    this.enabled = false;
    this.unmirror = true;
    this.reset();
  }

  reset() {
    this.points = null;
    this.nextCheck = 0;
    this.projected = null;
    this.size = null;
    for (const ctx of [this.small, this.raw, this.output]) ctx.canvas.width = 0;
    this.pixels = null;
  }

  // Distances are tracked in sample pixels so the same crop also works on
  // a 1024 × 768 snapshot after a 320 × 240 iPhone control preview.
  read(frame, live, now) {
    const ctx = this.small;
    const w = Math.min(320,frame.width), h = Math.round(w * frame.height/frame.width);
    if (w !== ctx.canvas.width || h !== ctx.canvas.height) {
      this.reset();
      ctx.canvas.width = w;
      ctx.canvas.height = h;
    }
    if (live && now < this.nextCheck) return;
    this.nextCheck = now + 95;
    ctx.drawImage(frame,0,0,w,h);
    const result = detectScreen(ctx.getImageData(0,0,w,h).data,w,h);
    if (!result) {
      // Ignore a brief occlusion but never keep a stale crop for a still.
      if (!live || now - this.lastSeen > 340) this.points = this.size = null;
      return;
    }
    this.lastSeen = now;
    const p = orient(result, this.points);
    if (this.points) {
      const delta = Math.max(...p.map((pt,i) => distance(pt,this.points[i])));
      if (delta < 1.6) return;
      // Discard the pointer calibration even when a moved or inverted
      // phone fills exactly the same number of pixels as before.
      const [a,b] = this.points;
      if (delta > 12 || (b.x-a.x)*(p[1].x-p[0].x) + (b.y-a.y)*(p[1].y-p[0].y) < 0) {
        this.size = null;
      }
      if (delta < 6 && live) p.forEach((pt,i) => {
        pt.x = (pt.x + this.points[i].x)/2;
        pt.y = (pt.y + this.points[i].y)/2;
      });
    }
    this.points = p;
    const size = dimensions(p);
    if (!this.size || size.some((v,i) => Math.abs(this.size[i]-v) > 3)) this.size = size;
  }

  render(frame, live) {
    if (!this.enabled) return null;
    this.read(frame, live, performance.now());
    if (!this.points) return this.projected = null;
    const {width, height} = frame;
    const scale = width/this.small.canvas.width;
    const points = this.points.map(({x,y}) => ({x:x*scale, y:y*height/this.small.canvas.height}));
    const [w,h] = this.size.map(v => Math.max(1,Math.round(v*scale)));
    const raw = this.raw, output = this.output;
    if (raw.canvas.width !== width || raw.canvas.height !== height) {
      raw.canvas.width = width;
      raw.canvas.height = height;
    }
    if (!this.pixels || output.canvas.width !== w || output.canvas.height !== h) {
      output.canvas.width = w;
      output.canvas.height = h;
      this.pixels = output.createImageData(w,h);
    }
    raw.drawImage(frame,0,0);
    if (!rectify(raw.getImageData(0,0,width,height),this.pixels,points)) return this.projected = null;
    output.putImageData(this.pixels,0,0);
    return this.projected = output.canvas;
  }
}
