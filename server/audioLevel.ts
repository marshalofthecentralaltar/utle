/** Round 13 (SPEECH): how loud a frame is, for the session's drop cut and the speaker gate's loudness. Below both. */

/** A frame whose RMS is below this is quiet: a drop ends at one when one is near, not in the middle of a word. */
export const SILENCE_RMS = 0.01

/** Root mean square of a frame: how loud it is, cheaply. */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i] ?? 0
    sum += sample * sample
  }
  return Math.sqrt(sum / samples.length)
}
