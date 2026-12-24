/** A short call when somebody starts waiting: two soft bell tones made here, no sound file. Only ever called with the toggle on. */
let ctx: AudioContext | null = null;

export function blip(): void {
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    const t0 = ctx.currentTime + 0.02;
    [[587.3, 0], [880, 0.13]].forEach(([hz, at]) => {
      const osc = ctx!.createOscillator(), gain = ctx!.createGain();
      osc.type = 'triangle';
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.09, t0 + at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.42);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + 0.45);
    });
  } catch { /* no audio here: the line and the light still say it */ }
}
