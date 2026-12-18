//! Foreground-only observation of Tao's existing WM_INPUT target. No second
//! registration, keyboard hook, keyboard writes or key log.
use std::{
    collections::VecDeque,
    mem::size_of,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    },
    time::Instant,
};
use tauri::Emitter;
use windows_sys::Win32::{
    Foundation::*,
    UI::{Input::*, Shell::*, WindowsAndMessaging::*},
};

use crate::spectrum::{analyze, Sample, MAX, MIN};

#[derive(Clone, serde::Serialize)]
struct Estimate {
    token: u32,
    samples: usize,
    hz: Option<u32>,
    deviation: Option<u32>,
    peak: Option<f64>,
    power: Option<f64>,
    secondary: Option<f64>,
    secondary_power: Option<f64>,
}

struct Window {
    token: u32,
    data: Vec<Sample>,
}
impl Window {
    fn finish(self) -> Estimate {
        let peak = analyze(&self.data);
        Estimate {
            token: self.token,
            samples: self.data.len(),
            hz: peak.and_then(|p| p.hz),
            deviation: peak.and_then(|p| p.deviation),
            peak: peak.map(|p| p.frequency),
            power: peak.map(|p| p.power),
            secondary: peak.and_then(|p| p.secondary),
            secondary_power: peak.and_then(|p| p.secondary_power),
        }
    }
}

// One active transform plus the newest pending window, never a queue of
// old spectra. The Windows message thread only copies the bounded snapshot.
#[derive(Default)]
struct Work {
    running: bool,
    pending: Option<Window>,
}
static WORK: Mutex<Work> = Mutex::new(Work {
    running: false,
    pending: None,
});
fn submit(window: Window) {
    // Even a progress event must not run WebView IPC inside WM_INPUT.
    {
        let Ok(mut w) = WORK.lock() else { return };
        w.pending = Some(window);
        if w.running {
            return;
        }
        w.running = true;
    }
    tauri::async_runtime::spawn_blocking(|| loop {
        let job = {
            let Ok(mut w) = WORK.lock() else { return };
            match w.pending.take() {
                Some(job) => job,
                None => {
                    w.running = false;
                    return;
                }
            }
        };
        let result = job.finish();
        let current = CAPTURE
            .lock()
            .is_ok_and(|slot| slot.as_ref().is_some_and(|c| c.token == result.token));
        if current {
            publish(result);
        }
    });
}

struct Capture {
    token: u32,
    series: u32,
    streams: Vec<(usize, Stream)>,
    presses: crate::latency::Presses,
}
// Retain only the short, anonymous spectrum window across a foreground pause.
// Never retain key codes, held states, a clock origin or a cross-pause gap.
struct History {
    series: u32,
    streams: Vec<(usize, VecDeque<Sample>)>,
}
static HISTORY: Mutex<Option<History>> = Mutex::new(None);
struct Stream {
    held: [bool; 512],
    last: Option<Instant>,
    gaps: VecDeque<Sample>,
    updates: usize,
}
impl Capture {
    fn new(token: u32, handles: Vec<usize>) -> Self {
        Self {
            token,
            series: token,
            presses: crate::latency::Presses::new(),
            streams: handles.into_iter().map(|h| (h, Stream::new())).collect(),
        }
    }
    fn pause(self) -> History {
        History {
            series: self.series,
            streams: self.streams.into_iter().map(|(h, s)| (h, s.gaps)).collect(),
        }
    }
    fn resume(&mut self, history: History, now: Instant) -> Option<Window> {
        if history.series != self.series
            || history.streams.len() != self.streams.len()
            || !history
                .streams
                .iter()
                .all(|(h, _)| self.streams.iter().any(|(id, _)| id == h))
        {
            return None;
        }
        for (id, gaps) in history.streams {
            if gaps
                .front()
                .is_some_and(|s| now.saturating_duration_since(s.at).as_secs_f64() <= 60.)
            {
                let (_, stream) = self.streams.iter_mut().find(|(h, _)| *h == id)?;
                stream.updates = gaps.len();
                stream.gaps = gaps;
            }
        }
        let (_, best) = self.streams.iter().max_by_key(|(_, s)| s.gaps.len())?;
        (!best.gaps.is_empty()).then(|| Window {
            token: self.token,
            data: best.gaps.iter().copied().collect(),
        })
    }
    fn sample(&mut self, device: usize, code: u16, flags: u16, now: Instant) -> Option<Window> {
        if let Some(index) = scan(code, flags) {
            if flags & 1 == 0 {
                let selected = self.streams.iter().find(|(h, _)| *h == device);
                if !selected.is_some_and(|(_, s)| s.held[index]) {
                    self.presses.edge(index, now, selected.is_some());
                }
            }
        }
        let token = self.token;
        let largest = self
            .streams
            .iter()
            .map(|(_, s)| s.gaps.len())
            .max()
            .unwrap_or(0);
        let (_, stream) = self.streams.iter_mut().find(|(h, _)| *h == device)?;
        stream
            .sample(token, code, flags, now)
            .filter(|r| r.data.len() >= largest)
    }
}
fn scan(code: u16, flags: u16) -> Option<usize> {
    if flags & 4 != 0 {
        // E1 Pause has no ordinary break sequence. Do not infer timing.
        return None;
    }
    (code > 0 && code < 255).then_some(code as usize + if flags & 2 != 0 { 256 } else { 0 })
}
impl Stream {
    fn new() -> Self {
        Self {
            held: [false; 512],
            last: None,
            gaps: VecDeque::with_capacity(MAX),
            updates: 0,
        }
    }
    fn sample(&mut self, token: u32, code: u16, flags: u16, now: Instant) -> Option<Window> {
        let index = scan(code, flags)?;
        let down = flags & 1 == 0;
        if self.held[index] == down {
            return None;
        }
        self.held[index] = down;
        let Some(prev) = self.last else {
            self.last = Some(now);
            return None;
        };
        let us = now.checked_duration_since(prev)?.as_micros();
        // Several keys from one report can be dispatched back-to-back.
        if us < 500 {
            return None;
        }
        self.last = Some(now);
        if us > 250_000 {
            return None;
        }
        if self
            .gaps
            .front()
            .is_some_and(|s| now.saturating_duration_since(s.at).as_secs_f64() > 60.)
        {
            self.gaps.clear();
            self.updates = 0;
        }
        if self.gaps.len() == MAX {
            self.gaps.pop_front();
        }
        self.gaps.push_back(Sample {
            at: now,
            gap_us: us as u32,
        });
        self.updates += 1;
        if self.updates > MIN && self.updates % 16 != 0 {
            return None;
        }
        Some(Window {
            token,
            data: self.gaps.iter().copied().collect(),
        })
    }
}

static CAPTURE: Mutex<Option<Capture>> = Mutex::new(None);
static ACTIVE: AtomicBool = AtomicBool::new(false);
static TARGET: OnceLock<usize> = OnceLock::new();

pub fn reset() {
    if let Ok(mut slot) = CAPTURE.lock() {
        ACTIVE.store(false, Ordering::Release);
        *slot = None;
        if let Ok(mut history) = HISTORY.lock() {
            *history = None;
        }
    }
}

fn keyboard_interface(path: &str, pid: u16) -> Option<u8> {
    if !crate::usb_rate::supported(pid) {
        return None;
    }
    let name = path.to_ascii_uppercase();
    let id = name
        .split('#')
        .nth(1)?
        .strip_prefix(&format!("VID_320F&PID_{pid:04X}&MI_"))?
        .split('&')
        .next()?;
    if id.len() != 2 {
        return None;
    }
    u8::from_str_radix(id, 16).ok()
}
pub fn keyboards(pid: u16) -> Vec<(usize, u8)> {
    let mut devices = [RAWINPUTDEVICELIST::default(); 256];
    let mut count = devices.len() as u32;
    // SAFETY: both buffers are sized in the units expected by user32.
    unsafe {
        let n = GetRawInputDeviceList(
            devices.as_mut_ptr(),
            &mut count,
            size_of::<RAWINPUTDEVICELIST>() as u32,
        );
        if n as usize > devices.len() {
            return vec![];
        }
        let mut result = Vec::new();
        for d in devices
            .iter()
            .take(n as usize)
            .filter(|d| d.dwType == RIM_TYPEKEYBOARD)
        {
            let mut path = [0u16; 512];
            let mut size = path.len() as u32;
            let len = GetRawInputDeviceInfoW(
                d.hDevice,
                RIDI_DEVICENAME,
                path.as_mut_ptr().cast(),
                &mut size,
            ) as usize;
            if len > path.len() {
                continue;
            }
            if let Some(mi) = keyboard_interface(&String::from_utf16_lossy(&path[..len]), pid) {
                // Duplicate interfaces from identical units are ambiguous. Don't mix them.
                if result.iter().any(|&(_, existing)| existing == mi) {
                    return vec![];
                }
                result.push((d.hDevice as usize, mi));
            }
        }
        result
    }
}

#[tauri::command]
pub fn rate_capture(pid: u16, token: u32, series: u32, enabled: bool) -> bool {
    let Ok(mut slot) = CAPTURE.lock() else {
        return false;
    };
    if !enabled {
        if slot.as_ref().is_some_and(|c| c.token == token) {
            ACTIVE.store(false, Ordering::Release);
            let saved = slot.take().map(Capture::pause);
            if let Ok(mut history) = HISTORY.lock() {
                *history = saved;
            }
        }
        return true;
    }
    ACTIVE.store(false, Ordering::Release);
    *slot = None;
    if !crate::usb_rate::supported(pid) || TARGET.get().is_none() {
        return false;
    }
    let ids = if cfg!(feature = "smoke") {
        vec![1]
    } else {
        keyboards(pid).into_iter().map(|(h, _)| h).collect()
    };
    if ids.is_empty() {
        return false;
    }
    let mut capture = Capture::new(token, ids);
    capture.series = series;
    let restored = HISTORY
        .lock()
        .ok()
        .and_then(|mut h| h.take())
        .and_then(|h| capture.resume(h, Instant::now()));
    *slot = Some(capture);
    ACTIVE.store(true, Ordering::Release);
    submit(restored.unwrap_or(Window {
        token,
        data: vec![],
    }));
    true
}

#[tauri::command]
pub fn input_clock(token: u32, sequence: u32) -> Option<f64> {
    let stamp = {
        let slot = CAPTURE.lock().ok()?;
        let c = slot.as_ref().filter(|c| c.token == token)?;
        c.presses.ms(Instant::now())?
    };
    // The event and RPC response take different return paths. Use the
    // earlier receipt as a tighter upper bound. Never hold the input lock.
    if let Some(app) = crate::windows::APP.get() {
        let _ = app.emit_to("main", "kp-clock", (token, sequence, stamp));
    }
    Some(stamp)
}

#[tauri::command]
pub fn take_press(token: u32, scan: usize) -> Option<f64> {
    let mut slot = CAPTURE.lock().ok()?;
    let c = slot.as_mut().filter(|c| c.token == token)?;
    c.presses.take(scan, Instant::now())
}
fn publish(result: Estimate) {
    if let Some(app) = crate::windows::APP.get() {
        let _ = app.emit_to("main", "kp-rate", result);
    }
}

unsafe extern "system" fn observe(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    main: usize,
) -> LRESULT {
    if msg == WM_NCDESTROY {
        RemoveWindowSubclass(hwnd, Some(observe), id);
        reset();
    } else if msg == WM_INPUT
        && wparam == 0
        && !cfg!(any(feature = "smoke", feature = "probe"))
        && ACTIVE.load(Ordering::Acquire)
        && GetForegroundWindow() as usize == main
    {
        let now = Instant::now();
        let result = CAPTURE.lock().ok().and_then(|mut slot| {
            let cap = slot.as_mut()?;
            let mut data = RAWINPUT::default();
            let mut size = size_of::<RAWINPUT>() as u32;
            let header = size_of::<RAWINPUTHEADER>() as u32;
            // SAFETY: read only a complete foreground RAWKEYBOARD. Tao still receives WM_INPUT.
            let read = GetRawInputData(
                lparam as _,
                RID_INPUT,
                (&mut data as *mut RAWINPUT).cast(),
                &mut size,
                header,
            );
            if read == u32::MAX
                || read < header + size_of::<RAWKEYBOARD>() as u32
                || data.header.dwType != RIM_TYPEKEYBOARD
            {
                return None;
            }
            let k = data.data.keyboard;
            if k.VKey == 255 {
                return None;
            }
            cap.sample(data.header.hDevice as usize, k.MakeCode, k.Flags, now)
        });
        if let Some(value) = result {
            submit(value);
        }
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}
pub fn install(main: HWND) {
    let mut devices = [RAWINPUTDEVICE::default(); 32];
    let mut count = devices.len() as u32;
    // SAFETY: called on the window's UI thread. Only subclass an existing
    // per-process registration; no changes to Tao's device or focus policy.
    unsafe {
        let n = GetRegisteredRawInputDevices(
            devices.as_mut_ptr(),
            &mut count,
            size_of::<RAWINPUTDEVICE>() as u32,
        );
        if n as usize > devices.len() {
            return;
        }
        if let Some(d) = devices[..n as usize]
            .iter()
            .find(|d| d.usUsagePage == 1 && d.usUsage == 6 && !d.hwndTarget.is_null())
        {
            if SetWindowSubclass(d.hwndTarget, Some(observe), 2, main as usize) != 0 {
                let _ = TARGET.set(d.hwndTarget as usize);
            }
        }
    }
}

#[cfg(feature = "smoke")]
pub fn simulate_press() -> bool {
    let Ok(mut slot) = CAPTURE.lock() else {
        return false;
    };
    let Some(c) = slot.as_mut() else {
        return false;
    };
    c.sample(1, 30, 0, Instant::now());
    true
}

#[cfg(feature = "smoke")]
pub fn simulate() -> bool {
    let result = CAPTURE.lock().ok().and_then(|mut slot| {
        let cap = slot.as_mut()?;
        let mut t = Instant::now();
        let mut result = None;
        for i in 0..=MIN {
            t += std::time::Duration::from_millis(11 + (i % 20) as u64);
            result = cap.sample(1, 30, (i % 2) as u16, t);
        }
        result
    });
    if let Some(e) = result {
        submit(e);
        true
    } else {
        false
    }
}

#[cfg(feature = "smoke")]
pub fn simulate_uncertain() -> bool {
    let Some(token) = CAPTURE
        .lock()
        .ok()
        .and_then(|c| c.as_ref().map(|s| s.token))
    else {
        return false;
    };
    // A 2 ms train with occasional intervening ticks. Neither clock has
    // enough evidence to report one rate or a single period deviation.
    let mut at = Instant::now();
    let mut last = at;
    let data = (0..MAX)
        .map(|i| {
            at += std::time::Duration::from_millis(12 + 2 * (i % 23) as u64);
            let t = at + std::time::Duration::from_millis(u64::from(i % 10 == 1));
            let gap_us = (t - last).as_micros() as u32;
            last = t;
            Sample { at: t, gap_us }
        })
        .collect();
    submit(Window { token, data });
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn window_bounded_and_sessions_independent() {
        let mut c = Capture::new(5, vec![10]);
        let mut t = Instant::now();
        for i in 0..=MAX * 3 {
            t += std::time::Duration::from_millis(5 + (i % 43) as u64);
            c.sample(10, 30, (i % 2) as u16, t);
        }
        assert_eq!(c.streams[0].1.gaps.len(), MAX);
        assert_eq!(
            analyze(c.streams[0].1.gaps.make_contiguous()).unwrap().hz,
            Some(1000)
        );
        assert!(Capture::new(6, vec![10]).streams[0].1.gaps.is_empty());
    }
    #[test]
    fn resume_preserves_only_fresh_intervals_on_the_same_device() {
        let t = Instant::now();
        let at = |ms| t + std::time::Duration::from_millis(ms);
        let saved = || {
            let mut c = Capture::new(1, vec![10]);
            c.sample(10, 30, 0, t);
            c.sample(10, 30, 1, at(10));
            c.sample(10, 30, 0, at(20));
            c.pause()
        };
        let mut c = Capture::new(2, vec![10]);
        assert!(c.resume(saved(), at(50)).is_none());
        c.series = 1;
        assert!(c.resume(saved(), at(61000)).is_none());
        let mut other = Capture::new(1, vec![11]);
        assert!(other.resume(saved(), at(50)).is_none());
        let w = c.resume(saved(), at(50)).unwrap();
        assert_eq!((w.token, w.data.len()), (2, 2));
        assert!(c.presses.take(30, at(51)).is_none());
        assert!(c.sample(10, 30, 0, at(60)).is_none());
        let next = c.sample(10, 30, 1, at(72)).unwrap();
        assert_eq!(
            next.data.iter().map(|s| s.gap_us).collect::<Vec<_>>(),
            [10000, 10000, 12000]
        );
    }
    #[test]
    fn separate_sources_and_merge_chords() {
        let mut c = Capture::new(1, vec![10, 11]);
        let t = Instant::now();
        let at = |us| t + std::time::Duration::from_micros(us);
        c.sample(10, 30, 0, t);
        c.sample(10, 30, 0, at(5000));
        c.sample(12, 30, 0, at(7000));
        c.sample(10, 31, 0, at(7100));
        c.sample(10, 32, 0, at(7200));
        c.sample(10, 30, 1, at(10000));
        assert_eq!(
            c.streams[0]
                .1
                .gaps
                .iter()
                .map(|s| s.gap_us)
                .collect::<Vec<_>>(),
            [7100, 2900]
        );
        c.sample(10, 31, 1, at(3000000));
        assert_eq!(c.streams[0].1.gaps.len(), 2);
        c.sample(11, 31, 0, at(3000020));
        assert!(c.streams[1].1.gaps.is_empty());
        assert_eq!(c.streams[0].1.gaps.len(), 2);
    }
    #[test]
    fn press_timing_is_device_scoped_and_not_rate_filtered() {
        let mut c = Capture::new(44, vec![10]);
        let t = Instant::now();
        let at = |us| t + std::time::Duration::from_micros(us);
        c.sample(10, 30, 0, t);
        c.sample(10, 31, 0, at(80));
        c.sample(10, 30, 0, at(1500));
        c.sample(10, 30, 1, at(3000));
        let a = c.presses.take(30, at(3100)).unwrap();
        let b = c.presses.take(31, at(3100)).unwrap();
        assert!((b - a - 0.08).abs() < 0.001);
        c.sample(10, 30, 0, at(4000));
        c.sample(20, 30, 0, at(4050));
        assert!(c.presses.take(30, at(4500)).is_none());
        assert!(scan(0, 0).is_none());
        assert_eq!(scan(29, 2), Some(285));
    }
    #[test]
    fn vid_pid_must_match() {
        let path = r"\\?\HID#VID_320F&PID_5088&MI_00#abc";
        assert_eq!(keyboard_interface(path, 0x5088), Some(0));
        assert_eq!(
            keyboard_interface(&path.replace("MI_00", "MI_02&Col01"), 0x5088),
            Some(2)
        );
        assert_eq!(keyboard_interface(path, 0x5055), None);
        assert_eq!(
            keyboard_interface(&path.replace("320F", "7777"), 0x5088),
            None
        );
    }
}
