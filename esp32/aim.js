// Coordinates are always pixels in the upright crop. Keep the unmarked image
// separate from the preview so the model never receives overlays or margins.
export class Aim {
  constructor(canvas, update) {
    this.canvas = canvas;
    this.photo = document.createElement('canvas');
    this.update = update;
    this.reset();
    canvas.onpointerdown = e => {
      if (this.busy || !e.isPrimary || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      this.start = this.point(e);
    };
    canvas.onpointermove = e => {
      if (this.start && e.isPrimary && !this.box) this.draw(this.point(e));
    };
    canvas.onpointercancel = () => { this.start = null; this.draw(); };
    canvas.onpointerup = e => {
      if (!this.start || !e.isPrimary) return;
      const start = this.start;
      this.start = null;
      if (!this.busy) this.select(start, this.point(e));
    };
  }

  reset() {
    this.turns = 0;
    this.box = this.scale = null;
    this.clearPhoto();
  }

  clearPhoto() {
    this.full?.close();
    this.full = null;
    this.start = this.measuring = this.pointer = this.target = null;
    this.note = '';
    this.canvas.hidden = true;
    this.frame();
  }

  clearCrop() {
    this.start = this.box = this.scale = this.measuring = this.pointer = this.target = null;
    this.note = '';
    this.frame();
  }

  rotate() {
    this.turns = (this.turns + 1) % 4;
    this.clearCrop();
  }

  setPhoto(bitmap) {
    this.full?.close();
    this.full = bitmap;
    this.canvas.hidden = false;
    this.pointer = this.start = this.target = null;
    this.note = '';
    this.frame();
  }

  frame() {
    const {full, photo, turns} = this;
    const w = turns % 2 ? 768 : 1024, h = turns % 2 ? 1024 : 768;
    const {x, y, width, height} = this.box || {x: 0, y: 0, width: w, height: h};
    photo.width = this.canvas.width = width;
    photo.height = this.canvas.height = height;
    if (!full) return;
    const ctx = photo.getContext('2d');
    ctx.translate(w/2 - x, h/2 - y);
    ctx.rotate(turns * Math.PI/2);
    // Keep the preview and full-resolution captures in one coordinate system.
    ctx.drawImage(full, -512, -384, 1024, 768);
    this.draw();
  }

  point(event) {
    const rect = this.canvas.getBoundingClientRect();
    const clamp = (pixel, extent) => Math.min(extent-1, Math.max(0, Math.floor(pixel * extent)));
    return {
      x: clamp((event.clientX - rect.left) / rect.width, this.photo.width),
      y: clamp((event.clientY - rect.top) / rect.height, this.photo.height)
    };
  }

  draw(end) {
    const ctx = this.canvas.getContext('2d');
    ctx.drawImage(this.photo, 0, 0);
    const unit = Math.max(.6, this.photo.width / 550);
    if (end) {
      ctx.lineWidth = 2 * unit;
      ctx.strokeStyle = '#d5f46c';
      ctx.strokeRect(this.start.x, this.start.y, end.x - this.start.x, end.y - this.start.y);
    }
    for (const [pos, color] of [[this.pointer, '#00eafa'], [this.target, '#ff446e']]) {
      if (!pos) continue;
      ctx.beginPath();
      ctx.arc(pos.x,pos.y,12*unit,0,Math.PI*2);
      ctx.strokeStyle = '#132f32';
      ctx.lineWidth = 5 * unit;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 3 * unit;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pos.x,pos.y,2*unit,0,Math.PI*2);
      ctx.fill();
    }
  }

  select(a, b) {
    this.note = '';
    if (!this.box) {
      const width = Math.abs(b.x-a.x)+1, height = Math.abs(b.y-a.y)+1;
      if (Math.min(width,height) < 70) {
        this.note = 'Drag between opposite corners of the phone screen to crop it.';
      } else {
        this.box = {x: Math.min(a.x,b.x), y: Math.min(a.y,b.y), width, height};
        this.frame();
      }
    } else if (this.measuring) {
      const {x,y,dx} = this.measuring;
      this.measuring = null;
      const distance = b.x - x;
      if (b.x < 5 || b.x >= this.photo.width-5 || distance*dx <= 0 ||
          Math.abs(distance) < 6 || Math.abs(b.y-y) > Math.max(6, Math.abs(distance)*.2)) {
        this.note = 'Measurement failed. Move away from edges, capture again and mark the pointer.';
        this.pointer = null;
      } else {
        this.scale = distance / dx;
        this.pointer = b;
      }
    } else if (!this.pointer || !this.scale) {
      this.pointer = b;
    } else {
      this.target = b;
    }
    this.draw();
    this.update();
  }

  get instruction() {
    if (this.note) return this.note;
    if (!this.full) return 'Capture a photo and drag across the screen to crop it.';
    if (!this.box) return 'Rotate until upright. Drag across the phone display to crop it.';
    if (this.measuring) return 'Mark the new position of the grey iPhone pointer in the photo.';
    if (!this.pointer) return 'Click the grey pointer in the photo. If hidden, use an arrow and capture again.';
    if (!this.scale) return 'Cyan marks the pointer. Measure moves it sideways and takes a fresh photo.';
    if (!this.target) return 'Select a target on the photo or find one with AI.';
    return 'Check the pink ring. Move to target moves the pointer without clicking.';
  }

  measurement() {
    const dx = this.pointer.x < this.photo.width/2 ? 36 : -36;
    this.measuring = {...this.pointer, dx};
    this.scale = null;
    return dx;
  }

  movement() {
    const counts = ['x','y'].map(k => Math.round((this.target[k] - this.pointer[k]) / this.scale));
    if (counts.some(n => !Number.isInteger(n) || Math.abs(n)>1200)) {
      throw new Error('Movement too large. Check the pointer and measure again.');
    }
    return counts;
  }
}
