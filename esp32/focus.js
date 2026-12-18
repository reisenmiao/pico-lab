// Optical focus is mechanical. Compare edge contrast on the same centre patch
// while the user adjusts distance or a freely moving lens ring.
export function focusAid(aim, button, label, update) {
  let best = 0, source = '', last = 0;
  function sample() {
    if (!aim.inspecting || !aim.full) return;
    const now = performance.now();
    const {photo, full} = aim;
    const size = [photo.width, photo.height, full.width, full.height].join('/');
    if (source !== size) {
      best = last = 0;
      source = size;
    }
    if (last && now - last < 180) return;
    last = now;
    const side = Math.min(120, Math.floor(Math.min(photo.width, photo.height) / 3));
    const {data} = photo.getContext('2d').getImageData(
      (photo.width-side)/2, (photo.height-side)/2, side, side);
    // RMS luminance differences. Sample the unmarked image without mouse rings.
    const luma = i => (data[i] + 2 * data[i+1] + data[i+2]) / 4;
    let power = 0;
    for (let y = 1; y < side; y++) {
      for (let x = 1; x < side; x++) {
        const i = (side*y+x)*4;
        const c = luma(i);
        power += (c-luma(i-4))**2 + (c-luma(i-side*4))**2;
      }
    }
    const score = Math.sqrt(power/2)/(side-1);
    best = Math.max(best, score);
    label.textContent = '2× · Sharpness ' + score.toFixed(1) + ' · Best ' + best.toFixed(1);
  }
  function set(enabled) {
    aim.inspecting = enabled;
    aim.start = null;
    source = '';
    label.hidden = !enabled;
    button.setAttribute('aria-pressed',String(enabled));
    aim.canvas.classList.toggle('magnified',enabled);
    if (aim.full) aim.draw();
    sample();
  }
  button.onclick = () => {
    set(!aim.inspecting);
    update();
  };
  return {
    sample,
    update(busy) {
      if (aim.inspecting && !aim.full) set(false);
      button.disabled = busy || !aim.full;
      sample();
    }
  };
}
