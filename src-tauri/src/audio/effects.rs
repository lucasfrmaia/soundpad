use std::f32::consts::PI;
use crate::settings::ClippingPolicy;

/// Converts a normalized UI slider level (`0.0 ..= 1.0`, i.e. 0%..100%)
/// into a perceptually smooth linear amplitude using a quadratic audio taper (`x^2`).
/// - 0%   -> 0.000 (silence)
/// - 10%  -> 0.010 (-40 dB — genuinely soft/quiet in Discord)
/// - 25%  -> 0.0625 (-24 dB — gentle background level)
/// - 50%  -> 0.250 (-12 dB — comfortable voice-matched level)
/// - 75%  -> 0.5625 (-5 dB — strong & punchy)
/// - 100% -> 1.000 (full clean scale)
#[inline]
pub fn perceptual_volume_gain(slider_level: f32) -> f32 {
    let x = slider_level.clamp(0.0, 1.0);
    if x <= 0.0001 {
        0.0
    } else {
        x * x
    }
}

/// Converts the relative headphone monitor slider level (`0.0 ..= 2.0`, i.e. 0%..200%)
/// into a smooth perceptual multiplier referenced to the sound played into the microphone:
/// - 0%   -> 0.00x (muted)
/// - 50%  -> 0.25x (-12 dB quieter than mic audio)
/// - 100% -> 1.00x (exact normal volume of the audio played into the microphone)
/// - 150% -> 2.25x (+7 dB boost on headphones)
/// - 200% -> 4.00x (+12 dB boost on headphones, protected by the monitor soft limiter)
#[inline]
pub fn monitor_relative_gain(slider_level: f32) -> f32 {
    let x = slider_level.clamp(0.0, 2.0);
    if x <= 0.0001 {
        0.0
    } else {
        x * x
    }
}

/// Broadcast/VoIP headroom calibration for Soundpad audio injected into microphone endpoints
/// (CABLE Input / Capture APO). Keeps 100% volume crisp & punchy (-2.5 dBFS) without
/// overdriving Discord's Opus voice encoder or Windows mic capture gain.
pub const SOUNDPAD_MIC_HEADROOM: f32 = 0.75;

/// Pitch-preserving Time-Stretching using WSOLA (Waveform Similarity Overlap-Add)
/// Operates on interleaved stereo f32 samples (Left, Right).
/// Preserves vocal formants and fundamental frequency across 0.10x ..= 2.00x speed ratios.
pub fn wsola_time_stretch_stereo(
    input: &[f32],
    sample_rate: u32,
    speed_ratio: f32,
) -> Vec<f32> {
    let speed = speed_ratio.clamp(0.10, 2.00);
    if (speed - 1.0).abs() < 0.005 || input.len() < 512 {
        return input.to_vec();
    }

    let in_frames = input.len() / 2;
    // Cap maximum stretched output to 5 minutes at target sample rate to prevent OOM on long songs at 0.10x
    let max_out_frames = (sample_rate.max(8000) as usize) * 300;
    let out_frames = (((in_frames as f64) / (speed as f64)).round() as usize).min(max_out_frames);
    if out_frames == 0 {
        return Vec::new();
    }

    // 20ms Hann window with 50% overlap (10ms synthesis hop)
    let win_frames = ((sample_rate as usize * 20) / 1000).max(128) & !1;
    let half_win = win_frames / 2;
    let search_tolerance = ((sample_rate as usize * 8) / 1000).max(32);

    if in_frames <= win_frames {
        return input.to_vec();
    }

    // Precompute Hann window
    let hann: Vec<f32> = (0..win_frames)
        .map(|n| 0.5 * (1.0 - (2.0 * PI * (n as f32) / (win_frames as f32)).cos()))
        .collect();

    let mut output = vec![0.0f32; (out_frames + win_frames) * 2];
    let mut norm = vec![0.0f32; out_frames + win_frames];

    let mut synth_pos: usize = 0;
    let mut prev_analysis_pos: usize = 0;

    while synth_pos < out_frames {
        let ideal_analysis = ((synth_pos as f64) * (speed as f64)).round() as usize;

        let best_analysis = if synth_pos == 0 {
            0
        } else {
            // Expected continuation from previous grain
            let natural_next = prev_analysis_pos + half_win;
            let min_search = ideal_analysis.saturating_sub(search_tolerance);
            let max_search = (ideal_analysis + search_tolerance)
                .min(in_frames.saturating_sub(win_frames));

            if natural_next + half_win < in_frames && min_search < max_search {
                find_best_overlap_offset(
                    input,
                    natural_next,
                    min_search,
                    max_search,
                    half_win.min(128),
                )
            } else {
                ideal_analysis.min(in_frames.saturating_sub(win_frames))
            }
        };

        let safe_analysis = best_analysis.min(in_frames.saturating_sub(win_frames));

        for i in 0..win_frames {
            let w = hann[i];
            let src_idx = (safe_analysis + i) * 2;
            let dst_frame = synth_pos + i;
            let dst_idx = dst_frame * 2;

            output[dst_idx] += input[src_idx] * w;
            output[dst_idx + 1] += input[src_idx + 1] * w;
            norm[dst_frame] += w;
        }

        prev_analysis_pos = safe_analysis;
        synth_pos += half_win;
    }

    // Normalize overlap-add envelope and trim to exact out_frames
    let final_len = out_frames * 2;
    output.truncate(final_len);
    for f in 0..out_frames {
        let n = norm[f];
        if n > 1e-4 {
            output[f * 2] /= n;
            output[f * 2 + 1] /= n;
        }
    }
    drop(norm);
    output.shrink_to_fit();

    output
}

fn find_best_overlap_offset(
    input: &[f32],
    ref_pos: usize,
    min_pos: usize,
    max_pos: usize,
    corr_frames: usize,
) -> usize {
    let mut best_pos = min_pos;
    let mut best_score = f32::MIN;

    // Normalized cross-correlation prevents amplitude-spike bias and eliminates WSOLA clicks
    let mut ref_energy = 1e-6f32;
    for k in (0..corr_frames).step_by(2) {
        let r_idx = (ref_pos + k) * 2;
        if r_idx + 1 < input.len() {
            let r = input[r_idx] + input[r_idx + 1];
            ref_energy += r * r;
        }
    }

    let mut candidate = min_pos;
    while candidate <= max_pos {
        let mut dot = 0.0f32;
        let mut cand_energy = 1e-6f32;
        for k in (0..corr_frames).step_by(2) {
            let r_idx = (ref_pos + k) * 2;
            let c_idx = (candidate + k) * 2;
            if r_idx + 1 < input.len() && c_idx + 1 < input.len() {
                let ref_mono = input[r_idx] + input[r_idx + 1];
                let cand_mono = input[c_idx] + input[c_idx + 1];
                dot += ref_mono * cand_mono;
                cand_energy += cand_mono * cand_mono;
            }
        }
        let score = dot / (ref_energy * cand_energy).sqrt();
        if score > best_score {
            best_score = score;
            best_pos = candidate;
        }
        candidate += 2;
    }

    best_pos
}

/// Applies anti-clipping protection on a sample according to user's ClippingPolicy (Section 6 & 13)
#[inline]
pub fn apply_clipping_protection(sample: f32, active_voices: usize, policy: &ClippingPolicy) -> f32 {
    match policy {
        ClippingPolicy::SoftLimiter => {
            // Linear up to threshold 0.80, then smooth tanh soft-knee saturation approaching 0.998
            let threshold = 0.80f32;
            let abs_x = sample.abs();
            if abs_x <= threshold {
                sample
            } else {
                let sign = sample.signum();
                let excess = (abs_x - threshold) / (1.0 - threshold);
                let compressed = threshold + (1.0 - threshold) * excess.tanh();
                sign * compressed.min(0.998)
            }
        }
        ClippingPolicy::HardClamp => sample.clamp(-0.998, 0.998),
        ClippingPolicy::AutoNormalize => {
            let scale = if active_voices > 1 {
                1.0 / (active_voices as f32).sqrt()
            } else {
                1.0
            };
            let scaled = sample * scale;
            scaled.clamp(-0.998, 0.998)
        }
    }
}
