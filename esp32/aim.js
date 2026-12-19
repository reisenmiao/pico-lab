// Coordinates are always pixels in the upright crop. Keep the unmarked image
// separate from the preview so the model never receives overlays or margins.
export class Aim {
  constructor(canvas, update) {
    this.canvas = canvas;
    this.photo = canvas.ownerDocument.createElement('canvas');
    this.update = update;
    this.reset();
    canvas.onpointerdown = e => {
      if (this.busy || !e.isPrimary || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      this.start = this.point(e);
      this.end = null;
      this.press = {id:e.pointerId, x:e.clientX, y:e.clientY};
    };
    canvas.onpointermove = e => {
      if (!this.start || e.pointerId !== this.press.id) return;
      if (!this.cropped) {
        this.end = this.point(e);
        this.draw(this.end);
      } else if (this.dragged(e)) this.start = null;
    };
    canvas.onpointercancel = canvas.onlostpointercapture = e => {
      if (!this.start || e.pointerId !== this.press.id) return;
      this.start = null;
      this.draw();
    };
    canvas.onpointerup = e => {
      if (!this.start || e.pointerId !== this.press.id) return;
      const start = this.start;
      this.start = null;
      if (this.cropped) {
        const r = canvas.getBoundingClientRect();
        if (this.dragged(e) || e.button !== 0 || e.clientX < r.left || e.clientX >= r.right ||
            e.clientY < r.top || e.clientY >= r.bottom) return;
      }
      if (!this.busy) this.select(start, this.point(e));
    };
  }

  dragged(event) {
    return Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) > 6;
  }

  reset() {
    this.turns = 0;
    this.box = this.scale = null;
    this.clearPhoto();
  }

  clearPhoto() {
    this.screen?.reset();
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

  get cropped() {
    return !!(this.box || this.screen?.projected);
  }

  setAutoCrop(enabled) {
    this.screen.enabled = enabled;
    this.screen.reset();
    this.turns = 0;
    if (this.full) this.screen.render(this.full, false);
    this.clearCrop();
  }

  setPhoto(bitmap, live = false, nativeSize = false) {
    const previous = this.screen?.size;
    this.full?.close();
    this.full = bitmap;
    this.nativeSize = nativeSize;
    this.canvas.hidden = false;
    this.screen?.render(bitmap, live);
    const changed = previous !== this.screen?.size;
    if (changed) {
      this.scale = this.measuring = this.pointer = this.target = this.start = null;
      this.note = '';
    }
    if (!live) {
      this.pointer = this.start = this.target = null;
      this.note = '';
    }
    this.frame();
    if (changed) this.update();
  }

  frame() {
    const {full, photo, turns} = this;
    // Keep phone calibration at 1024×768. A standalone USB webcam uses
    // its actual pixels for display, focus measurement and rotation.
    const fitted = this.screen?.projected;
    const source = fitted || full;
    const [sw,sh] = fitted && !this.nativeSize
      ? this.screen.size.map(value => Math.round(value * 1024 / this.screen.small.canvas.width))
      : this.nativeSize && full ? [source.width, source.height] : [1024,768];
    const w = turns % 2 ? sh : sw, h = turns % 2 ? sw : sh;
    const {x, y, width, height} = this.box || {x: 0, y: 0, width: w, height: h};
    // Resizing reallocates both backing stores. Reuse them between live frames.
    for (const layer of [photo, this.canvas]) {
      if (!full || layer.width !== width) layer.width = width;
      if (layer.height !== height) layer.height = height;
    }
    if (!full) return;
    if (fitted) this.canvas.style?.setProperty('--screen-aspect', String(width / height));
    const ctx = photo.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, w/2 - x, h/2 - y);
    ctx.rotate(turns * Math.PI/2);
    if (fitted && this.screen.unmirror) ctx.scale(-1, 1);
    // Keep the preview and full-resolution captures in one coordinate system.
    ctx.drawImage(source, -sw/2, -sh/2, sw, sh);
    this.draw(this.start && !this.cropped ? this.end : null);
  }

  point(event) {
    const rect = this.canvas.getBoundingClientRect();
    const clamp = (offset, displayed, extent) =>
      Math.min(extent-1, Math.max(0, Math.floor(offset * extent / displayed)));
    return {
      x: clamp(event.clientX - rect.left, rect.width, this.photo.width),
      y: clamp(event.clientY - rect.top, rect.height, this.photo.height)
    };
  }

  draw(end) {
    const ctx = this.canvas.getContext('2d');
    ctx.drawImage(this.photo, 0, 0);
    if (this.inspecting) return;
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
    if (!this.cropped) {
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
        this.note = 'Move away from the screen edges, mark the pointer and measure again.';
        this.pointer = null;
      } else {
        this.scale = distance / dx;
        this.pointer = b;
      }
    } else if (!this.pointer || !this.scale) {
      this.pointer = b;
    } else {
      this.target = b;
      if (this.liveClick) {
        this.draw();
        this.liveClick();
        return;
      }
    }
    this.draw();
    this.update();
  }

  get instruction() {
    if (this.note) return this.note;
    if (!this.full) return this.screen?.enabled
      ? 'Choose Live video and keep the whole lit screen in view.'
      : 'Choose Live video, then use Auto crop or drag across the iPhone screen.';
    if (this.screen?.enabled && !this.cropped) return 'Keep the lit screen in view or turn off Auto crop to crop manually.';
    if (!this.cropped) return 'Rotate until upright. Drag across the phone display to crop it.';
    if (this.measuring) return 'Mark the new centre of the grey iPhone pointer.';
    if (!this.pointer) return 'Mark the grey iPhone pointer. Use an arrow to reveal it if hidden.';
    if (!this.scale) return 'Choose Measure. The pointer will move sideways.';
    if (this.liveClick) return 'Click the video to tap your iPhone. If the pointer drifts, mark it again.';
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
