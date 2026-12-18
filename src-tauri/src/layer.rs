use crate::via::{Request, Via};
use serde::Serialize;
use std::time::{Duration, Instant};

#[derive(Default, Serialize)]
pub struct Layer {
    bytes: Vec<u8>,
    micros: Vec<u64>,
    error: Option<String>,
}

// Only the four 8 x 16 Crush 80 layers. A single request is in flight.
// The worker owns all reads, including unsolicited VIA menu notifications.
pub fn read(
    index: u8,
    via: &mut Via,
    deadline: Instant,
    active: impl Fn() -> bool,
    mut write: impl FnMut(&[u8; 33]) -> Result<(), String>,
    mut receive: impl FnMut(&mut [u8; 128]) -> Result<usize, String>,
    mut notify: impl FnMut(&[u8]),
) -> Layer {
    let mut layer = Layer::default();
    let result = (|| -> Result<(), String> {
        if index >= 4 || via.waiting(Instant::now()) {
            return Err("键位读取状态无效".into());
        }
        let mut buf = [0; 128];
        for offset in (0..256).step_by(28) {
            if !active() {
                return Err("设备已切换".into());
            }
            let start = Instant::now();
            if start >= deadline {
                return Err("整层读取超时".into());
            }
            let size = 28.min(256 - offset);
            let mut q = [0u8; 33];
            q[1..5].copy_from_slice(&[18, index, offset as u8, size as u8]);
            write(&q)?;
            let ticket = 1 + offset as u32;
            via.begin(Request { ticket, prefix: 4 }, &q[1..], Instant::now());
            let mut refused = None;
            loop {
                let now = Instant::now();
                if !active() {
                    return Err("设备已切换".into());
                }
                if now >= deadline || !via.waiting(now) {
                    return Err("等待键盘响应超时".into());
                }
                if refused.is_some_and(|end| now >= end) {
                    return Err("键盘响应不匹配".into());
                }
                let len = receive(&mut buf)?;
                if len != 32 {
                    continue;
                }
                let data = &buf[..len];
                let end = Instant::now();
                match via.route(data, end) {
                    Some(0) => notify(data),
                    Some(_) if data[0] == 255 => {
                        refused.get_or_insert(end + Duration::from_millis(90));
                    }
                    Some(id) if id == ticket => {
                        if end >= deadline || !active() {
                            return Err("键位读取已过期".into());
                        }
                        layer.micros.push((end - start).as_micros() as u64);
                        layer.bytes.extend_from_slice(&data[4..4 + size]);
                        break;
                    }
                    _ => {}
                }
            }
        }
        Ok(())
    })();
    if let Err(reason) = result {
        layer.bytes.clear();
        layer.error = Some(reason);
        via.abort();
    }
    layer
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    #[test]
    fn validates_offsets_and_filters_stale_and_menu_reports() {
        let mut v = Via::new(true);
        for index in 0..4 {
            let count = Cell::new(0usize);
            let phase = Cell::new(0);
            let notified = Cell::new(0);
            let layer = read(
                index,
                &mut v,
                Instant::now() + Duration::from_secs(1),
                || true,
                |q| {
                    let i = count.get();
                    let offset = i * 28;
                    assert_eq!(
                        &q[..5],
                        &[0, 18, index, offset as u8, (256 - offset).min(28) as u8]
                    );
                    assert!(q[5..].iter().all(|x| *x == 0));
                    count.set(i + 1);
                    phase.set(0);
                    Ok(())
                },
                |buf| {
                    let off = (count.get() - 1) * 28;
                    let n = phase.get();
                    phase.set(n + 1);
                    match n {
                        0 => buf[0] = 22,
                        1 => buf[0] = 255,
                        2 => buf[..4].copy_from_slice(&[18, index, 1, 28]),
                        _ => {
                            buf[..4].copy_from_slice(&[
                                18,
                                index,
                                off as u8,
                                (256 - off).min(28) as u8,
                            ]);
                            for j in 0..28 {
                                buf[4 + j] = (off + j) as u8;
                            }
                        }
                    }
                    Ok(32)
                },
                |_| notified.set(notified.get() + 1),
            );
            assert_eq!(layer.bytes, (0..=255u8).collect::<Vec<_>>());
            assert_eq!(layer.micros.len(), 10);
            assert_eq!(notified.get(), 10);
        }
    }
    #[test]
    fn interruption_discards_partial_data() {
        let mut v = Via::new(false);
        let count = Cell::new(0);
        let layer = read(
            0,
            &mut v,
            Instant::now() + Duration::from_secs(1),
            || true,
            |_| {
                count.set(count.get() + 1);
                Ok(())
            },
            |buf| {
                if count.get() == 2 {
                    return Err("lost".into());
                }
                buf[..4].copy_from_slice(&[18, 0, 0, 28]);
                Ok(32)
            },
            |_| unreachable!(),
        );
        assert!(layer.bytes.is_empty());
        assert_eq!(count.get(), 2);
        assert_eq!(layer.micros.len(), 1);
        assert!(!v.waiting(Instant::now()));
        for (idx, active) in [(4, true), (0, false)] {
            let invalid = read(
                idx,
                &mut v,
                Instant::now() + Duration::from_secs(1),
                || active,
                |_| panic!(),
                |_| panic!(),
                |_| panic!(),
            );
            assert!(invalid.error.is_some());
        }
    }
}
