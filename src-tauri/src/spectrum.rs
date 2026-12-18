//! Nonuniform event train spectrum. Times are measured directly from a
//! monotonic origin, never reconstructed by adding rounded or filtered gaps.
use std::f64::consts::TAU;
use std::time::Instant;

pub const MIN: usize = 48;
pub const MAX: usize = 192;
#[derive(Clone, Copy)]
pub struct Sample {
    pub at: Instant,
    pub gap_us: u32,
}
#[derive(Debug, Clone, Copy)]
pub struct Peak {
    pub hz: Option<u32>,
    pub frequency: f64,
    pub power: f64,
    pub secondary: Option<f64>,
    pub secondary_power: Option<f64>,
    pub deviation: Option<u32>,
}

#[derive(Default, Clone, Copy)]
struct Phasor {
    re: f64,
    im: f64,
}
impl Phasor {
    fn phase(turns: f64) -> Self {
        let (im, re) = (TAU * turns).sin_cos();
        Self { re, im }
    }
    fn power(self, n: usize) -> f64 {
        (self.re * self.re + self.im * self.im) / n as f64
    }
    fn advance(&mut self, step: Self) {
        *self = Self {
            re: self.re * step.re - self.im * step.im,
            im: self.im * step.re + self.re * step.im,
        };
    }
}
fn sum(times: &[f64], hz: f64) -> Phasor {
    let mut total = Phasor::default();
    for &t in times {
        let x = Phasor::phase(hz * t);
        total.re += x.re;
        total.im += x.im;
    }
    total
}

// Scan 50..1100 Hz inclusive. Each timestamp rotates by a constant angle
// between adjacent bins, avoiding a trig call per sample per bin.
fn sweep(times: &[f64], bins: usize) -> (f64, f64) {
    let mut states: Vec<_> = times
        .iter()
        .map(|&t| (Phasor::phase(t * 50.), Phasor::phase(t / bins as f64)))
        .collect();
    let mut best = (0., 0.);
    for i in 0..=1050 * bins {
        let mut z = Phasor::default();
        for (v, step) in &mut states {
            z.re += v.re;
            z.im += v.im;
            v.advance(*step);
        }
        let power = z.power(times.len());
        if power > best.1 {
            best = (50. + i as f64 / bins as f64, power);
        }
    }
    best
}

// Compare events that fall on even and odd ticks after fitting the phase.
// A pure 500 Hz train also produces a strong 1 kHz peak, but occupies
// only one parity of that faster clock. Discard boundary events because
// rounding them to a tick is unreliable under delivery jitter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Coverage {
    Single,
    Both,
    Unclear,
}

fn coverage(times: &[f64], frequency: f64) -> Coverage {
    let vector = sum(times, frequency);
    let phase = vector.im.atan2(vector.re) / TAU;
    let mut bins = [[0usize; 2]; 2];
    for (i, &t) in times.iter().enumerate() {
        let cycles = t * frequency - phase;
        let tick = cycles.round();
        if (cycles - tick).abs() <= 0.30 {
            bins[usize::from(i >= times.len() / 2)][(tick as i64 & 1) as usize] += 1;
        }
    }
    // Do not classify a clock from just a handful of well-aligned events.
    if bins.iter().any(|[a, b]| (a + b) * 4 < times.len()) {
        return Coverage::Unclear;
    }
    let [a, b] = [bins[0][0] + bins[1][0], bins[0][1] + bins[1][1]];
    if a.min(b) * 20 <= a + b {
        return Coverage::Single;
    }
    if bins.iter().all(|&[a, b]| a.min(b) * 7 >= a + b) {
        Coverage::Both
    } else {
        Coverage::Unclear
    }
}

#[derive(Debug, Clone, Copy)]
struct Line {
    hz: u32,
    frequency: f64,
    power: f64,
    halves: [f64; 2],
    coverage: Coverage,
}

impl Line {
    fn aligned(self, other: Self, step: f64) -> bool {
        let (fast, slow) = if self.hz > other.hz {
            (self, other)
        } else {
            (other, self)
        };
        let ratio = fast.hz as f64 / slow.hz as f64;
        (fast.frequency - slow.frequency * ratio).abs() <= step * (1. + ratio)
    }
}

// Rank by measured power, independent of enumeration order. A line on
// only one parity is redundant if a verified slower clock explains it.
// Otherwise, conflicting halves or close competitors stay unresolved.
fn resolve(lines: &mut [Line], step: f64) -> Option<(Line, Option<Line>, bool)> {
    lines.sort_by(|a, b| b.power.total_cmp(&a.power).then(a.hz.cmp(&b.hz)));
    let redundant = |line: &Line| {
        line.coverage == Coverage::Single
            && lines
                .iter()
                .any(|&other| other.hz < line.hz && other.aligned(*line, step))
    };
    let mut independent = lines.iter().copied().filter(|p| !redundant(p));
    let best = independent.next()?;
    let rival = independent.next();
    let clear = best.coverage == Coverage::Both
        && rival.into_iter().chain(independent).all(|other| {
            best.aligned(other, step)
                && best.power >= 1.5 * other.power
                && (0..2).all(|i| best.halves[i] > 1.1 * other.halves[i])
        });
    let secondary = rival.or_else(|| lines.iter().copied().find(|p| p.hz != best.hz));
    Some((best, secondary, clear))
}

pub fn analyze(samples: &[Sample]) -> Option<Peak> {
    let n = samples.len();
    if !(MIN..=MAX).contains(&n) {
        return None;
    }
    let mut bins = [false; 251];
    let mut times = Vec::with_capacity(n);
    for s in samples {
        bins[(s.gap_us / 1000).min(250) as usize] = true;
        times.push(s.at.checked_duration_since(samples[0].at)?.as_secs_f64());
    }
    // Fixed rhythms give many equally strong aliases. A long interruption
    // starts a new window in the sampler and cannot inflate computation.
    let span = times[n - 1];
    if bins.iter().filter(|b| **b).count() < 8 || !(0.2..=60.).contains(&span) {
        return None;
    }
    let resolution = (span * 2.).ceil().max(8.) as usize;
    let (dominant, global) = sweep(&times, resolution);
    let step = 1. / resolution as f64;
    let mut lines = Vec::with_capacity(4);
    for hz in [125, 250, 500, 1000] {
        // Refine each candidate on a finer grid to tolerate host clock drift.
        let center = hz as f64;
        let radius = (center * 0.0005).max(step);
        let mut peak = (center, 0.);
        for k in -((radius / step).ceil() as i32)..=(radius / step).ceil() as i32 {
            let f = center + k as f64 * step;
            let z = sum(&times, f).power(n);
            if z > peak.1 {
                peak = (f, z);
            }
        }
        let coarse = peak.0;
        for k in -8..=8 {
            let f = coarse + k as f64 * step / 16.;
            let z = sum(&times, f).power(n);
            if z > peak.1 {
                peak = (f, z);
            }
        }
        let (f, z) = peak;
        if (f - center).abs() > radius || z < 16. || z < global * 0.30 {
            continue;
        }
        // A sudden phase jump can split one line into two near-equal peaks.
        // Refitting the frequency alone masks the jump between the halves.
        // Exclude the main lobe (one Rayleigh width on either side).
        if (-48i32..=48)
            .any(|i| i.abs() >= 16 && sum(&times, f + i as f64 / (16. * span)).power(n) >= 0.8 * z)
        {
            continue;
        }
        let (a, b) = times.split_at(n / 2);
        let x = sum(a, f);
        let y = sum(b, f);
        if x.power(a.len()) < 5. || y.power(b.len()) < 5. || x.re * y.re + x.im * y.im <= 0. {
            continue;
        }
        lines.push(Line {
            hz,
            frequency: f,
            power: z,
            halves: [x.power(a.len()), y.power(b.len())],
            coverage: coverage(&times, f),
        });
    }
    let (best, secondary, clear) = resolve(&mut lines, step)?;
    // A stronger unrelated spectral peak invalidates a standard-rate fit.
    let multiple = (dominant / best.frequency).round().max(1.);
    if (dominant - best.frequency * multiple).abs() > step * (1. + multiple)
        && global > best.power * 0.92
    {
        return None;
    }
    let deviation = clear.then(|| {
        let period = 1_000_000. / best.frequency;
        let mut offsets: Vec<_> = samples
            .iter()
            .map(|s| {
                let r = s.gap_us as f64 % period;
                r.min(period - r).round() as u32
            })
            .collect();
        *offsets.select_nth_unstable(n / 2).1
    });
    Some(Peak {
        hz: clear.then_some(best.hz),
        frequency: best.frequency,
        power: best.power,
        secondary: secondary.map(|p| p.frequency),
        secondary_power: secondary.map(|p| p.power),
        deviation,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(hz: f64, n: usize, spread: u64, seed: u32) -> Vec<Sample> {
        let mut state = seed;
        let mut next = || {
            state = state.wrapping_mul(1664525).wrapping_add(1013904223);
            (state >> 8) as u64
        };
        let start = Instant::now();
        let mut ticks = 0;
        let mut last = 0;
        (0..n)
            .map(|_| {
                let delta = 8000 + next() % 192000;
                ticks += if hz == 0. {
                    delta
                } else {
                    (delta as f64 * hz / 1e6).round().max(1.) as u64
                };
                let us = if hz == 0. {
                    ticks
                } else {
                    (ticks as f64 * 1e6 / hz).round() as u64
                } + next() % (spread * 2 + 1);
                let gap_us = (us - last) as u32;
                last = us;
                Sample {
                    at: start + std::time::Duration::from_micros(us),
                    gap_us,
                }
            })
            .collect()
    }
    #[test]
    fn drift_and_delivery_jitter_survive_where_adjacent_gaps_fail() {
        let v = fixture(999.975, 192, 300, 216);
        let old = v
            .iter()
            .map(|s| (s.gap_us as f64 * TAU / 1000.).cos())
            .sum::<f64>()
            / 192.;
        assert!(old < 0.6);
        let start = Instant::now();
        let peak = analyze(&v).unwrap();
        println!(
            "192 samples, old score {old:.3}, {peak:?}, elapsed {:?}",
            start.elapsed()
        );
        assert_eq!(peak.hz, Some(1000));
        assert!((peak.frequency - 999.975).abs() < 0.02);
    }
    #[test]
    fn reject_fixed_rhythms_off_grid_and_nonstationary_input() {
        assert!(analyze(&fixture(1000., 47, 20, 1)).is_none());
        assert!(analyze(&fixture(333., 192, 5, 2)).is_none());
        let mut v = fixture(1000., 192, 50, 42);
        for s in &mut v[96..] {
            s.at += std::time::Duration::from_micros(500);
        }
        assert!(analyze(&v).is_none());
        for s in &mut v {
            s.gap_us = 50_000;
        }
        assert!(analyze(&v).is_none());
    }
    #[test]
    fn missing_ticks_do_not_force_the_slower_clock() {
        // Biased 1 ms input. Four of five events fall on even ticks. The
        // old algorithm always picked the first qualifying peak (500 Hz).
        let mut v = fixture(500., MAX, 60, 32);
        let offset = std::time::Duration::from_millis(1);
        for i in (1..MAX - 1).step_by(5) {
            v[i].at += offset;
            v[i].gap_us += 1000;
            v[i + 1].gap_us -= 1000;
        }
        for n in (MIN..=MAX).step_by(16) {
            let peak = analyze(&v[..n]).unwrap();
            assert_eq!(peak.hz, Some(1000), "{n}: {peak:?}");
            assert!((peak.secondary.unwrap() - 500.).abs() < 0.02);
        }
    }
    #[test]
    fn pure_slow_clock_and_uncertain_ticks() {
        for hz in [125, 250, 500] {
            let v = fixture(hz as f64, MAX, 25, 14);
            let peak = analyze(&v).unwrap();
            assert_eq!(peak.hz, Some(hz));
            assert!(peak.secondary.unwrap() > peak.frequency);
        }
        let mut v = fixture(500., MAX, 50, 14);
        for i in (1..MAX - 1).step_by(10) {
            v[i].at += std::time::Duration::from_millis(1);
            v[i].gap_us += 1000;
            v[i + 1].gap_us -= 1000;
        }
        let p = analyze(&v).unwrap();
        assert_eq!((p.hz, p.deviation), (None, None));
        assert!(p.secondary.is_some());
    }
    #[test]
    fn competing_clocks_require_consistent_halves_in_any_order() {
        let slow = Line {
            hz: 500,
            frequency: 499.99,
            power: 36.,
            halves: [16., 20.],
            coverage: Coverage::Both,
        };
        let fast = Line {
            hz: 1000,
            frequency: 999.98,
            power: 60.,
            halves: [30., 30.],
            coverage: Coverage::Both,
        };
        for mut lines in [[slow, fast], [fast, slow]] {
            let (p, _, clear) = resolve(&mut lines, 0.025).unwrap();
            assert!(clear && p.hz == 1000);
        }
        for other in [
            Line { power: 40., ..fast },
            Line {
                halves: [45., 15.],
                ..fast
            },
            Line {
                coverage: Coverage::Unclear,
                ..fast
            },
        ] {
            assert!(!resolve(&mut [other, slow], 0.025).unwrap().2);
        }
    }
    #[test]
    fn elapsed_time_includes_idle_gaps() {
        let mut v = fixture(500., 192, 80, 17);
        for s in &mut v[72..] {
            s.at += std::time::Duration::from_secs(12);
        }
        assert_eq!(analyze(&v).unwrap().hz, Some(500));
    }
    #[test]
    fn varied_cadences_and_unclocked_controls() {
        for hz in [125, 250, 500, 1000, 0] {
            let mut matched = 0;
            for seed in 1..=100 {
                let samples = fixture(hz as f64, MIN, 100, seed);
                if analyze(&samples).and_then(|p| p.hz).unwrap_or(0) == hz {
                    matched += 1;
                }
            }
            println!("Synthetic {hz} Hz (0 = no grid): {matched}/100");
            assert!(matched >= 99);
        }
    }
}
