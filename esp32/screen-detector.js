// Find a lit phone display against a darker bezel. Work on the small preview
// only. Coordinates describe pixel edges so a corner can equal width/height.
const cross = (a,b,c) => (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x);
const distance = (a,b) => Math.hypot(b.x-a.x, b.y-a.y);

// The outermost pixels per row are enough for a convex hull. This bridges
// the camera notch and ignores dark widgets in the middle of the display.
function outline(pixels, count, w, h) {
  const left = new Int32Array(h).fill(w), right = new Int32Array(h).fill(-1);
  for (let i=0; i<count; i++) {
    const x = pixels[i]%w, y = (pixels[i]/w)|0;
    if (x < left[y]) left[y] = x;
    if (x > right[y]) right[y] = x;
  }
  const hull = [];
  function add(x,y,start) {
    const p = {x:x+.5, y:y+.5};
    while (hull.length >= start+2 && cross(hull.at(-2),hull.at(-1),p) <= 0) hull.pop();
    hull.push(p);
  }
  for (let y=0; y<h; y++) if (right[y]>=0) add(right[y],y,0);
  const start = hull.length;
  for (let y=h-1; y>=0; y--) if (left[y]<w) add(left[y],y,start);
  return hull;
}

// Start with an approximate diagonal. The points furthest from it on
// opposite sides divide the hull into four chains, one per screen edge.
function extremes(hull) {
  let a, b, best = 0;
  for (let i=0; i<hull.length; i++) {
    for (let j=i+1; j<hull.length; j++) {
      const d = (hull[i].x-hull[j].x)**2 + (hull[i].y-hull[j].y)**2;
      if (d > best) { best=d; a=i; b=j; }
    }
  }
  let low = 0, high = 0, c, d;
  for (let i=0; i<hull.length; i++) {
    const side = cross(hull[a],hull[b],hull[i]);
    if (side < low) { low=side; c=i; }
    if (side > high) { high=side; d=i; }
  }
  if (low && high) return [a,c,b,d];
}

// Fit a line through the middle of a chain. Avoid the curved corners and
// any stretch clipped by the sensor. Offset half a pixel to the outer edge.
function edge(hull, start, end, w, h) {
  const a = hull[start], b = hull[end], len = distance(a,b);
  const dx = (b.x-a.x)/len, dy = (b.y-a.y)/len;
  let n=0, sx=0, sy=0, sxx=0, sxy=0, index=start;
  for (let k=0; k<=20; k++) {
    const x = len*(.13 + .74*k/20);
    let p, q, t;
    while (index!==end) {
      p = hull[index];
      q = hull[(index+1)%hull.length];
      const x0 = (p.x-a.x)*dx + (p.y-a.y)*dy;
      const x1 = (q.x-a.x)*dx + (q.y-a.y)*dy;
      if (x1>=x && x1>x0) { t=(x-x0)/(x1-x0); break; }
      index = (index+1)%hull.length;
    }
    if (t===undefined) break;
    const u = p.x+t*(q.x-p.x), v = p.y+t*(q.y-p.y);
    if (u<=.51 || v<=.51 || u>=w-.51 || v>=h-.51) continue;
    const y = (v-a.y)*dx - (u-a.x)*dy;
    n++; sx+=x; sy+=y; sxx+=x*x; sxy+=x*y;
  }
  if (n<10) return null;
  const slope = (n*sxy-sx*sy)/(n*sxx-sx*sx);
  const offset = (sy-slope*sx)/n - .5;
  return {x:a.x-dy*offset, y:a.y+dx*offset, dx:dx-dy*slope, dy:dy+dx*slope};
}

function intersect(a,b,w,h) {
  const det = a.dx*b.dy-a.dy*b.dx;
  if (det<.8) return null;
  const t = ((b.x-a.x)*b.dy-(b.y-a.y)*b.dx)/det;
  const x = a.x+t*a.dx, y = a.y+t*a.dy;
  if (x < -.035*w || x > 1.035*w || y < -.035*h || y > 1.035*h) return null;
  return {x:Math.max(0, Math.min(w,x)), y:Math.max(0, Math.min(h,y))};
}

// A notch has a dark central band near the short edge with lit shoulders
// on both sides and bright pixels further inside. Don't guess on a tie.
function hasNotch(gray,w,h,a,b) {
  const dx=b.x-a.x, dy=b.y-a.y;
  function sample(t,depth) {
    const x=Math.floor(a.x+dx*t-dy*depth), y=Math.floor(a.y+dy*t+dx*depth);
    return x>=0 && x<w && y>=0 && y<h ? gray[y*w+x] : 0;
  }
  const band = t => (sample(t,.025)+sample(t,.04))/2;
  const shoulder = Math.min((band(.14)+band(.18)+band(.21))/3, (band(.79)+band(.82)+band(.86))/3);
  const center = (band(.4)+band(.45)+band(.5)+band(.55)+band(.6))/5;
  const inside = (sample(.4,.1)+sample(.5,.1)+sample(.6,.1))/3;
  return center < shoulder*.6 && Math.min(shoulder,inside)-center>27;
}

function screen(gray,pixels,count,w,h) {
  const hull=outline(pixels,count,w,h), ids=extremes(hull);
  if (!ids) return null;
  const edges=ids.map((start,i)=>edge(hull,start,ids[(i+1)%4],w,h));
  if (edges.includes(null)) return null;
  const corners=edges.map((line,i)=>intersect(edges[(i+3)%4],line,w,h));
  if (corners.includes(null)) return null;
  const [a,b,c,d]=corners, area=(cross(a,b,c)+cross(a,c,d))/2;
  const fill=count/area;
  if (fill<.68 || fill>1.08) return null;
  const lengths=corners.map((p,i)=>distance(p,corners[(i+1)%4]));
  for (let i=0; i<2; i++) {
    const ratio=lengths[i]/lengths[i+2];
    if (ratio<.68 || ratio>1/.68) return null;
  }
  const first = lengths[0]+lengths[2] < lengths[1]+lengths[3] ? 0 : 1;
  const ratio=(lengths[1-first]+lengths[3-first])/(lengths[first]+lengths[first+2]);
  if (ratio<1.53 || ratio>2.65 || Math.min(...lengths)<20) return null;
  const notch = i=>hasNotch(gray,w,h,corners[i],corners[(i+1)%4]);
  const tops=[first,first+2].filter(notch);
  const top=tops.length===1 ? tops[0] : null;
  return {corners,top,score:count*(top===null ? 1 : 1.15)};
}

// Returns clockwise corners in sample coordinates. top is the index of the
// first corner on the notched edge, or null when orientation is ambiguous.
export function detectScreen(rgba,w,h) {
  const n=w*h;
  if (w<24 || h<24 || rgba.length!==n*4) return null;
  const gray=new Uint8Array(n), hist=new Uint32Array(256);
  for (let i=0,j=0; i<n; i++,j+=4) {
    gray[i]=(rgba[j]+2*rgba[j+1]+rgba[j+2])>>2;
    hist[gray[i]]++;
  }
  function percentile(p) {
    let total=0;
    for (let i=0; i<256; i++) if ((total+=hist[i])>=p*n) return i;
  }
  const dark=percentile(.06), range=percentile(.97)-dark;
  if (range<40) return null;
  const seen=new Uint8Array(n), pixels=new Int32Array(n);
  let best=null, count;
  function add(i) {
    if (seen[i]) return;
    seen[i]=1;
    pixels[count++]=i;
  }
  // The lower threshold keeps shaded screen areas connected. The higher
  // threshold separates the display from a moderately bright background.
  for (const fraction of [.32,.58]) {
    const threshold=dark+range*fraction;
    for (let i=0; i<n; i++) seen[i]=gray[i]<threshold;
    for (let i=0; i<n; i++) {
      if (seen[i]) continue;
      count=0;
      add(i);
      for (let j=0; j<count; j++) {
        const k=pixels[j], x=k%w;
        if (x>0) add(k-1);
        if (x+1<w) add(k+1);
        if (k>=w) add(k-w);
        if (k+w<n) add(k+w);
      }
      if (count<n*.035 || count>n*.94) continue;
      const candidate=screen(gray,pixels,count,w,h);
      if (candidate && (!best || candidate.score>best.score)) best=candidate;
    }
  }
  return best && {corners:best.corners,top:best.top};
}
