pub mod apo_bridge;
pub mod apo_installer;
pub mod app_capture;
pub mod decoder;
pub mod effects;
pub mod engine;
pub mod mixer;
pub mod output;
pub mod playback;

#[cfg(test)]
mod tests {
    use super::effects::{
        apply_clipping_protection, monitor_relative_gain, perceptual_volume_gain,
        wsola_time_stretch_stereo,
    };
    use super::mixer::AudioMixer;
    use super::playback::ActiveVoice;
    use crate::settings::ClippingPolicy;
    use std::f32::consts::PI;
    use std::sync::Arc;

    #[test]
    fn test_wsola_speed_changes_duration_accurately() {
        let sample_rate = 48000u32;
        let frames = 48000usize; // 1.0 second stereo sine wave at 440 Hz
        let mut stereo = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let s = (2.0 * PI * 440.0 * (n as f32) / (sample_rate as f32)).sin() * 0.5;
            stereo.push(s);
            stereo.push(s);
        }

        // 1.50x speed -> duration should be ~0.666s (32000 frames)
        let fast = wsola_time_stretch_stereo(&stereo, sample_rate, 1.50);
        let fast_frames = fast.len() / 2;
        assert!(
            (fast_frames as i64 - 32000).abs() <= 10,
            "Expected ~32000 frames at 1.50x, got {}",
            fast_frames
        );

        // 0.50x speed -> duration should be 2.0s (96000 frames)
        let slow = wsola_time_stretch_stereo(&stereo, sample_rate, 0.50);
        let slow_frames = slow.len() / 2;
        assert!(
            (slow_frames as i64 - 96000).abs() <= 10,
            "Expected ~96000 frames at 0.50x, got {}",
            slow_frames
        );

        // 0.10x speed -> duration should be 10.0s (480000 frames)
        let ultra_slow = wsola_time_stretch_stereo(&stereo, sample_rate, 0.10);
        let ultra_slow_frames = ultra_slow.len() / 2;
        assert!(
            (ultra_slow_frames as i64 - 480000).abs() <= 10,
            "Expected ~480000 frames at 0.10x, got {}",
            ultra_slow_frames
        );
    }

    #[test]
    fn test_perceptual_volume_taper_keeps_10_percent_genuinely_quiet() {
        assert_eq!(perceptual_volume_gain(0.0), 0.0);
        assert!((perceptual_volume_gain(0.10) - 0.01).abs() < 1e-5);
        assert!((perceptual_volume_gain(0.50) - 0.25).abs() < 1e-5);
        assert_eq!(perceptual_volume_gain(1.0), 1.0);
        assert_eq!(perceptual_volume_gain(2.5), 1.0);
    }

    #[test]
    fn test_monitor_relative_gain_centers_100_percent_and_boosts_to_200() {
        assert_eq!(monitor_relative_gain(0.0), 0.0);
        assert!((monitor_relative_gain(0.50) - 0.25).abs() < 1e-5);
        assert_eq!(monitor_relative_gain(1.0), 1.0);
        assert!((monitor_relative_gain(1.50) - 2.25).abs() < 1e-5);
        assert_eq!(monitor_relative_gain(2.0), 4.0);
        assert_eq!(monitor_relative_gain(3.0), 4.0);
    }

    #[test]
    fn test_soft_limiter_prevents_clipping_at_300_percent_gain() {
        let boosted_sample = 2.85f32; // Near 300% gain
        let out = apply_clipping_protection(boosted_sample, 2, &ClippingPolicy::SoftLimiter);
        assert!(out > 0.80 && out <= 0.999, "Limiter output {} out of safe bounds", out);

        let neg_sample = -2.85f32;
        let out_neg = apply_clipping_protection(neg_sample, 2, &ClippingPolicy::SoftLimiter);
        assert!(out_neg < -0.80 && out_neg >= -0.999);
    }

    #[test]
    fn test_playback_limits_gain_to_100_and_speed_to_010_200() {
        let source = Arc::new(vec![0.25f32; 4800 * 2]);
        let mut voice = ActiveVoice::new("v1".into(), "s1".into(), source.clone(), 48000, 3.0, 3.0);
        assert_eq!(voice.status().volume_gain, 1.0);
        assert_eq!(voice.status().speed_ratio, 2.0);
        voice.set_gain(4.0);
        assert_eq!(voice.status().volume_gain, 1.0);
        voice.set_gain(-1.0);
        assert_eq!(voice.status().volume_gain, 0.0);
        let mut slow_voice = ActiveVoice::new("v2".into(), "s2".into(), source.clone(), 48000, 0.5, 0.01);
        assert_eq!(slow_voice.status().volume_gain, 0.5);
        assert_eq!(slow_voice.status().speed_ratio, 0.10);
        slow_voice.set_speed(3.0, source);
        assert_eq!(slow_voice.status().speed_ratio, 2.0);
    }

    #[test]
    fn test_mixer_concurrent_vs_exclusive_playback() {
        let sr = 48000;
        let buf = Arc::new(vec![0.4f32; 4800 * 2]); // 100ms

        let mut mixer = AudioMixer::new();
        mixer.allow_concurrent = false;

        let v1 = ActiveVoice::new("v1".into(), "s1".into(), buf.clone(), sr, 1.0, 1.0);
        mixer.add_voice(v1);
        assert_eq!(mixer.active_statuses().len(), 1);

        // Adding second voice when allow_concurrent == false triggers smooth stop on v1
        let v2 = ActiveVoice::new("v2".into(), "s2".into(), buf.clone(), sr, 1.0, 1.0);
        mixer.add_voice(v2);
        let statuses = mixer.active_statuses();
        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].sound_id, "s2");

        // Now enable concurrent playback
        mixer.allow_concurrent = true;
        let v3 = ActiveVoice::new("v3".into(), "s3".into(), buf, sr, 1.5, 1.0);
        mixer.add_voice(v3);
        assert_eq!(mixer.active_statuses().len(), 2);
    }
}
