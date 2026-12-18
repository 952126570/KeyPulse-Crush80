// One consumable timestamp per scan code, scoped to the foreground capture.
// Windows std::time::Instant uses QueryPerformanceCounter. Use the same
// Instant for the rate estimator and the renderer timing handshake.
use std::time::{Duration, Instant};

pub struct Presses {
    origin: Instant,
    pending: [Option<Instant>; 512],
}
impl Presses {
    pub fn new() -> Self {
        Self {
            origin: Instant::now(),
            pending: [None; 512],
        }
    }
    pub fn ms(&self, at: Instant) -> Option<f64> {
        Some(at.checked_duration_since(self.origin)?.as_secs_f64() * 1000.)
    }
    pub fn edge(&mut self, index: usize, at: Instant, selected: bool) {
        // A different keyboard using the same code invalidates a pending
        // match. No data from that keyboard is saved.
        if let Some(slot) = self.pending.get_mut(index) {
            *slot = selected.then_some(at);
        }
    }
    pub fn take(&mut self, index: usize, at: Instant) -> Option<f64> {
        let t = self.pending.get_mut(index)?.take()?;
        if at.checked_duration_since(t)? > Duration::from_millis(250) {
            return None;
        }
        self.ms(t)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn timestamps_are_single_use_bounded_and_isolated() {
        let mut p = Presses::new();
        let start = p.origin;
        let at = |us| start + Duration::from_micros(us);
        p.edge(30, at(1300), true);
        p.edge(286, at(2000), true);
        assert_eq!(p.take(30, at(4600)), Some(1.3));
        assert!(p.take(30, at(4700)).is_none());
        assert_eq!(p.take(286, at(5000)), Some(2.0));
        p.edge(30, at(5500), true);
        p.edge(30, at(5600), false);
        assert!(p.take(30, at(5700)).is_none());
        p.edge(30, at(5800), true);
        assert!(p.take(30, at(300000)).is_none());
        assert!(p.take(512, at(300000)).is_none());
        assert!(Presses::new().take(30, Instant::now()).is_none());
    }
}
