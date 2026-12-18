//! One instance per open VIA interface. Host tickets distinguish delayed IPC
//! events only. They are never placed in the keyboard report.
use std::time::{Duration, Instant};

#[derive(Clone, Copy)]
pub struct Request {
    pub ticket: u32,
    pub prefix: usize,
}

struct Flight {
    ticket: u32,
    prefix: Vec<u8>,
    start: Instant,
    deadline: Instant,
    read: bool,
}

pub struct Via {
    flight: Option<Flight>,
    radio: bool,
    timings: [u32; 32],
    samples: usize,
}

impl Via {
    pub fn new(radio: bool) -> Self {
        Self {
            flight: None,
            radio,
            timings: [0; 32],
            samples: 0,
        }
    }

    // Do not shorten discovery, writes, or the first few reads after a stall.
    fn budget(&self, read: bool) -> u32 {
        if !read || self.samples < 12 {
            return 1800;
        }
        let mut times = self.timings;
        let times = &mut times[..self.samples.min(32)];
        times.sort_unstable();
        let p95 = times[(times.len() * 95 - 1) / 100];
        (p95 * 6 + 120).clamp(if self.radio { 950 } else { 550 }, 1800)
    }

    pub fn begin(&mut self, request: Request, data: &[u8], now: Instant) -> u32 {
        if self.flight.take().is_some() {
            self.samples = 0;
        }
        let read = matches!(data[0], 2 | 4 | 8 | 12..=14 | 17 | 18 | 20);
        let budget = self.budget(read);
        self.flight = Some(Flight {
            ticket: request.ticket,
            prefix: data[..request.prefix].to_vec(),
            start: now,
            deadline: now + Duration::from_millis(budget.into()),
            read,
        });
        budget
    }

    pub fn abort(&mut self) {
        self.flight = None;
        self.samples = 0;
    }
    pub fn waiting(&mut self, now: Instant) -> bool {
        if self.flight.as_ref().is_some_and(|f| now >= f.deadline) {
            self.flight = None;
            self.samples = 0;
        }
        self.flight.is_some()
    }

    pub fn route(&mut self, data: &[u8], now: Instant) -> Option<u32> {
        if data.len() != 32 {
            return None;
        }
        if data[0] == 0x16 {
            return Some(0);
        }
        if !self.waiting(now) {
            return None;
        }
        let f = self.flight.as_ref()?;
        // A generic negative reply cannot identify the request. Keep reading
        // through the renderer's short grace window for a positive match.
        if data[0] == 0xff {
            return Some(f.ticket);
        }
        if !data.starts_with(&f.prefix) {
            return None;
        }
        let f = self.flight.take()?;
        if f.read {
            self.timings[self.samples % 32] = now.duration_since(f.start).as_millis() as u32;
            self.samples += 1;
        }
        Some(f.ticket)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unrelated_reports_do_not_end_a_read() {
        let mut v = Via::new(true);
        let t = Instant::now();
        let mut b = [0; 32];
        b[..3].copy_from_slice(&[8, 3, 4]);
        v.begin(
            Request {
                ticket: 33,
                prefix: 3,
            },
            &b,
            t,
        );
        assert_eq!(v.route(&[22; 32], t), Some(0));
        assert_eq!(v.route(&[255; 32], t), Some(33));
        assert_eq!(v.route(&[8; 32], t), None);
        assert_eq!(v.route(&b[..3], t), None);
        assert!(v.waiting(t));
        assert_eq!(v.route(&b, t), Some(33));
        assert_eq!(v.route(&b, t), None);
        assert!(!v.waiting(t));
    }
    #[test]
    fn deadlines_are_per_link_and_recover_after_timeout() {
        for (radio, floor) in [(false, 550), (true, 950)] {
            let mut v = Via::new(radio);
            let t = Instant::now();
            let r = Request {
                ticket: 1,
                prefix: 1,
            };
            for _ in 0..12 {
                assert_eq!(v.begin(r, &[18], t), 1800);
                assert_eq!(v.route(&[18; 32], t + Duration::from_millis(6)), Some(1));
            }
            assert_eq!(v.budget(false), 1800);
            assert_eq!(v.begin(r, &[18], t), floor);
            assert_eq!(
                v.route(&[18; 32], t + Duration::from_millis(floor.into())),
                None
            );
            assert_eq!(v.begin(r, &[18], t), 1800);
            assert_eq!(v.begin(r, &[5], t), 1800);
        }
    }
}
