// Voice focus: cleans Pneuma's own copy of the sermon audio before the listener hears it. The mixer feed carries
// the keyboard as well as the pulpit mic (and Audacity records that full mix from the same input, untouched): here
// the keyboard's bass and top end are trimmed, then RNNoise (vendor/rnnoise, MIT) removes what isn't speech.
const ID = '@sapphi-red/web-noise-suppressor/rnnoise';
const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
let wasm = null;

/** @returns {Promise<{ stream: MediaStream, stop: () => void }>} the cleaned stream */
export async function focusVoice(stream) {
  const ctx = new AudioContext({ sampleRate: 48000 }); // RNNoise works at 48 kHz
  try {
    if (!wasm) {
      const url = WebAssembly.validate(SIMD_TEST) ? 'vendor/rnnoise/rnnoise_simd.wasm' : 'vendor/rnnoise/rnnoise.wasm';
      const res = await fetch(url);
      if (!res.ok) throw new Error(`voice filter didn't load (${res.status})`);
      wasm = await res.arrayBuffer();
    }
    await ctx.audioWorklet.addModule('vendor/rnnoise/workletProcessor.js');
    const mono = { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' };
    const src = ctx.createMediaStreamSource(stream);
    // speech lives roughly between 100 Hz and 7 kHz: the keyboard's low notes and sparkle are cut before RNNoise
    const hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 100, Q: 0.7, ...mono });
    const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7000, Q: 0.7, ...mono });
    const rn = new AudioWorkletNode(ctx, ID, { processorOptions: { maxChannels: 1, wasmBinary: wasm }, ...mono });
    const out = ctx.createMediaStreamDestination();
    src.connect(hp).connect(lp).connect(rn).connect(out);
    if (ctx.state === 'suspended') await ctx.resume();
    return {
      stream: out.stream,
      stop() {
        try { rn.port.postMessage('destroy'); } catch {}
        out.stream.getTracks().forEach((t) => t.stop());
        ctx.close().catch(() => {});
      },
    };
  } catch (err) {
    ctx.close().catch(() => {});
    throw err;
  }
}
