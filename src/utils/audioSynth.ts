import { TimelineClip } from "@/types/soundpad";

/**
 * Extracts real amplitude peaks (0.0 .. 1.0) from an interleaved or mono Float32Array
 * across `numBuckets` resolution buckets.
 */
export function extractRealPeaks(samples: Float32Array, channels: number, numBuckets: number): number[] {
  if (samples.length === 0 || numBuckets <= 0) {
    return new Array(Math.max(1, numBuckets)).fill(0);
  }
  const totalFrames = Math.floor(samples.length / Math.max(1, channels));
  const framesPerBucket = Math.max(1, totalFrames / numBuckets);
  const peaks: number[] = new Array(numBuckets);

  for (let b = 0; b < numBuckets; b++) {
    const startFrame = Math.floor(b * framesPerBucket);
    const endFrame = Math.min(totalFrames, Math.ceil((b + 1) * framesPerBucket));
    let maxAmp = 0;
    for (let f = startFrame; f < Math.max(startFrame + 1, endFrame) && f < totalFrames; f++) {
      for (let c = 0; c < channels; c++) {
        const amp = Math.abs(samples[f * channels + c]);
        if (amp > maxAmp) maxAmp = amp;
      }
    }
    peaks[b] = Math.min(1.0, maxAmp);
  }
  return peaks;
}

/**
 * Pitch-preserving WSOLA (Waveform Similarity Overlap-Add) time-stretcher in Float32
 * Mirrors `src-tauri/src/audio/effects.rs::wsola_time_stretch_stereo`
 */
export function wsolaTimeStretchMonoOrStereo(
  inputChannel: Float32Array,
  sampleRate: number,
  speedRatio: number
): Float32Array {
  const speed = Math.max(0.1, Math.min(2.0, speedRatio));
  if (Math.abs(speed - 1.0) < 0.005 || inputChannel.length < 512) {
    return inputChannel.slice();
  }

  const inFrames = inputChannel.length;
  const maxOutFrames = Math.max(8000, sampleRate) * 300;
  const outFrames = Math.min(maxOutFrames, Math.max(1, Math.round(inFrames / speed)));
  const winFrames = Math.max(128, Math.floor((sampleRate * 20) / 1000) & ~1);
  const halfWin = winFrames >> 1;
  const searchTolerance = Math.max(32, Math.floor((sampleRate * 8) / 1000));

  if (inFrames <= winFrames) {
    return inputChannel.slice();
  }

  const hann = new Float32Array(winFrames);
  for (let i = 0; i < winFrames; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winFrames));
  }

  const output = new Float32Array(outFrames + winFrames);
  const norm = new Float32Array(outFrames + winFrames);

  let synthPos = 0;
  let prevAnalysisPos = 0;

  while (synthPos < outFrames) {
    const idealAnalysis = Math.round(synthPos * speed);
    let bestAnalysis = idealAnalysis;

    if (synthPos === 0) {
      bestAnalysis = 0;
    } else {
      const naturalNext = prevAnalysisPos + halfWin;
      const minSearch = Math.max(0, idealAnalysis - searchTolerance);
      const maxSearch = Math.min(inFrames - winFrames, idealAnalysis + searchTolerance);

      if (naturalNext + halfWin < inFrames && minSearch < maxSearch) {
        let bestCorr = -Infinity;
        const corrLen = Math.min(halfWin, 128);
        for (let cand = minSearch; cand <= maxSearch; cand += 2) {
          let corr = 0;
          for (let k = 0; k < corrLen; k += 2) {
            corr += inputChannel[naturalNext + k] * inputChannel[cand + k];
          }
          if (corr > bestCorr) {
            bestCorr = corr;
            bestAnalysis = cand;
          }
        }
      }
    }

    const safeAnalysis = Math.min(inFrames - winFrames, Math.max(0, bestAnalysis));
    for (let i = 0; i < winFrames; i++) {
      const w = hann[i];
      output[synthPos + i] += inputChannel[safeAnalysis + i] * w;
      norm[synthPos + i] += w;
    }

    prevAnalysisPos = safeAnalysis;
    synthPos += halfWin;
  }

  const finalOut = new Float32Array(outFrames);
  for (let i = 0; i < outFrames; i++) {
    finalOut[i] = norm[i] > 1e-4 ? output[i] / norm[i] : output[i];
  }
  return finalOut;
}

/**
 * Encodes stereo or mono Float32 samples into a valid 16-bit PCM RIFF WAV Blob
 */
export function encodeWavBlob(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Blob {
  const numFrames = left.length;
  const numChannels = 2;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Blob([buffer], { type: "audio/wav" });
}

/**
 * Assembles non-destructive TimelineClip segments from stereo channels
 */
export function assembleTimelineChannels(
  srcLeft: Float32Array,
  srcRight: Float32Array,
  clips: TimelineClip[]
): { left: Float32Array; right: Float32Array } {
  if (clips.length === 0) {
    return { left: new Float32Array(0), right: new Float32Array(0) };
  }
  let maxEndFrame = 0;
  for (const clip of clips) {
    const len = Math.max(0, clip.source_end_frame - clip.source_start_frame);
    const end = clip.timeline_start_frame + len;
    if (end > maxEndFrame) maxEndFrame = end;
  }

  const outL = new Float32Array(maxEndFrame);
  const outR = new Float32Array(maxEndFrame);

  for (const clip of clips) {
    const len = Math.max(0, clip.source_end_frame - clip.source_start_frame);
    if (len === 0) continue;
    const fadeLen = Math.min(32, Math.floor(len / 4));

    for (let i = 0; i < len; i++) {
      const srcIdx = clip.source_start_frame + i;
      const dstIdx = clip.timeline_start_frame + i;
      if (srcIdx >= srcLeft.length || dstIdx >= maxEndFrame) break;

      let env = Math.max(0, Math.min(2, clip.gain));
      if (fadeLen > 0) {
        if (i < fadeLen) env *= i / fadeLen;
        else if (i + fadeLen >= len) env *= (len - 1 - i) / fadeLen;
      }

      outL[dstIdx] = Math.max(-0.999, Math.min(0.999, outL[dstIdx] + srcLeft[srcIdx] * env));
      outR[dstIdx] = Math.max(-0.999, Math.min(0.999, outR[dstIdx] + srcRight[srcIdx] * env));
    }
  }

  return { left: outL, right: outR };
}
