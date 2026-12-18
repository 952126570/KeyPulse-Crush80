//! Renderer handles are opaque, connection-scoped numbers. OS paths never cross IPC.
use hidapi::{HidApi, HidDevice};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    ffi::{CStr, CString},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, SyncSender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State};
type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    vendor_id: String,
    product_id: String,
    model: String,
    connection: String,
}

#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    id: u32,
    vendor_id: u16,
    product_id: u16,
    product_name: String,
    usb_revision: u16,
    usage_page: u16,
    usage: u16,
}

impl Info {
    fn firmware(&self) -> bool {
        self.usage_page == 0xffef
    }
    fn permits(&self, report: u8, data: &[u8]) -> bool {
        if self.firmware() {
            return report == 5
                && data.len() == 63
                && data[..3] == [1, 0, 0]
                && data[3..32].iter().all(|&b| b == 255)
                && data[32..].iter().all(|&b| b == 0);
        }
        if cfg!(feature = "probe") {
            return report == 0
                && data.len() == 32
                && matches!(data[0], 1 | 2 | 4 | 8 | 12..=14 | 17 | 18 | 20);
        }
        if report != 0 || data.len() != 32 {
            return false;
        }
        if data[0] == 5 {
            // The desktop writes one confirmed switch at a time. The build
            // checks these row masks against the KeyPulse layout generator.
            static MASKS: [u16; 8] = include!("../../definitions/switch-masks.json");
            return data[1] < 4
                && data[3] < 16
                && MASKS
                    .get(data[2] as usize)
                    .is_some_and(|mask| mask & (1 << data[3]) != 0)
                && data[6..].iter().all(|&v| v == 0);
        }
        // No raw whole-layer writes through the renderer.
        matches!(data[0], 1..=4 | 7..=9 | 12..=18 | 20..=22)
    }
}
fn profiles() -> &'static [Profile] {
    static PROFILES: std::sync::OnceLock<Vec<Profile>> = std::sync::OnceLock::new();
    PROFILES.get_or_init(|| {
        serde_json::from_str(include_str!("../../definitions/devices.json"))
            .expect("invalid device profiles")
    })
}
// hidapi's Windows backend populates the initial list in new(). Keep the
// context outside the session registry, so hotplug never stalls a live write.
fn api(refresh: bool) -> Result<std::sync::MutexGuard<'static, Option<HidApi>>> {
    static API: Mutex<Option<HidApi>> = Mutex::new(None);
    let mut guard = API.lock().map_err(|_| "设备服务异常")?;
    match guard.as_mut() {
        Some(api) if refresh => api.refresh_devices().map_err(|_| "无法枚举 HID 设备")?,
        None => *guard = Some(HidApi::new().map_err(|_| "无法初始化 HID 设备")?),
        _ => {}
    }
    Ok(guard)
}
fn profile(vid: u16, pid: u16, page: u16, usage: u16) -> Option<Info> {
    if !matches!((page, usage), (0xff60, 0x61) | (0xffef, 0)) {
        return None;
    }
    let p = profiles().iter().find(|p| {
        u16::from_str_radix(&p.vendor_id, 16) == Ok(vid)
            && u16::from_str_radix(&p.product_id, 16) == Ok(pid)
    })?;
    Some(Info {
        id: 0,
        vendor_id: vid,
        product_id: pid,
        usb_revision: 0,
        product_name: format!("{} {}", p.model, p.connection),
        usage_page: page,
        usage,
    })
}

// Verify the real report layout before exposing the secondary collection.
fn report_caps(path: &CStr, page: u16, usage: u16, report: u8) -> bool {
    use windows_sys::Win32::{
        Devices::HumanInterfaceDevice::*, Foundation::*, Storage::FileSystem::*,
    };
    let Ok(path) = path.to_str() else {
        return false;
    };
    let wide: Vec<_> = path.encode_utf16().chain([0]).collect();
    // SAFETY: the UTF-16 buffer is terminated, both owned resources are released
    // after their final use. HidP receives exactly the capacity allocated below.
    unsafe {
        let handle = CreateFileW(
            wide.as_ptr(),
            0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            0,
            std::ptr::null_mut(),
        );
        if handle == INVALID_HANDLE_VALUE {
            return false;
        }
        let mut pp = 0;
        let ok = HidD_GetPreparsedData(handle, &mut pp);
        CloseHandle(handle);
        if !ok {
            return false;
        }
        let mut caps = HIDP_CAPS::default();
        let valid = HidP_GetCaps(pp, &mut caps) == HIDP_STATUS_SUCCESS
            && caps.UsagePage == page
            && caps.Usage == usage
            && [
                (
                    HidP_Input,
                    caps.NumberInputValueCaps,
                    caps.InputReportByteLength,
                ),
                (
                    HidP_Output,
                    caps.NumberOutputValueCaps,
                    caps.OutputReportByteLength,
                ),
            ]
            .into_iter()
            .all(|(kind, mut count, len)| {
                // FF1C describes an array of usages (button caps), unlike FFEF's
                // byte values. Require the single report-4 array in both directions.
                if (page, usage, report) == (0xff1c, 0x92, 4) {
                    let mut buttons = if kind == HidP_Input {
                        caps.NumberInputButtonCaps
                    } else {
                        caps.NumberOutputButtonCaps
                    };
                    let mut value = HIDP_BUTTON_CAPS::default();
                    return len == 64
                        && count == 0
                        && buttons == 1
                        && HidP_GetButtonCaps(kind, &mut value, &mut buttons, pp)
                            == HIDP_STATUS_SUCCESS
                        && buttons == 1
                        && value.ReportID == 4
                        && value.UsagePage == page
                        && value.IsRange
                        && value.LinkUsage == usage;
                }
                if count == 0 || count > 256 || len < 64 {
                    return false;
                }
                let mut values = vec![HIDP_VALUE_CAPS::default(); count as usize];
                HidP_GetValueCaps(kind, values.as_mut_ptr(), &mut count, pp) == HIDP_STATUS_SUCCESS
                    && values
                        .iter()
                        .take(count as usize)
                        .filter(|v| v.ReportID == report)
                        .map(|v| v.ReportCount as u64 * v.BitSize as u64)
                        .sum::<u64>()
                        == 504
            });
        HidD_FreePreparsedData(pp);
        valid
    }
}
struct SendRequest {
    via: Option<crate::via::Request>,
    bytes: Vec<u8>,
    deadline: Instant,
    ack: SyncSender<Result<u32>>,
}
enum Work {
    Send(SendRequest),
    Activity {
        deadline: Instant,
        reply: SyncSender<Result<bool>>,
    },
    Layer {
        index: u8,
        deadline: Instant,
        reply: SyncSender<crate::layer::Layer>,
    },
}
struct Worker {
    tx: SyncSender<Work>,
    alive: Arc<AtomicBool>,
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.alive.store(false, Ordering::Release);
    }
}
struct Entry {
    info: Info,
    path: CString,
    worker: Option<Worker>,
}
#[derive(Default)]
struct Registry {
    next: u32,
    devices: HashMap<u32, Entry>,
}
#[derive(Default, Clone)]
pub struct Devices(Arc<Mutex<Registry>>);
impl Devices {
    pub fn reset(&self) {
        if let Ok(mut r) = self.0.lock() {
            r.devices.clear()
        }
    }
}
fn scan() -> Result<Vec<(CString, Info)>> {
    #[cfg(feature = "smoke")]
    match crate::smoke::CONNECTION.load(Ordering::SeqCst) {
        1 => return Ok(vec![]),
        2 => return Err("模拟扫描失败".into()),
        3 | 4 => {
            return Ok(vec![
                (
                    CString::new("receiver").unwrap(),
                    Info {
                        usb_revision: 0x0101,
                        ..profile(0x320f, 0x5088, 0xff60, 0x61).unwrap()
                    },
                ),
                (
                    CString::new("receiver-version").unwrap(),
                    Info {
                        usb_revision: 0x0101,
                        ..profile(0x320f, 0x5088, 0xffef, 0).unwrap()
                    },
                ),
            ]);
        }
        _ => {}
    }
    if cfg!(feature = "smoke") {
        return Ok(vec![
            (
                CString::new("mock").unwrap(),
                Info {
                    usb_revision: 0x0108,
                    ..profile(0x320f, 0x5055, 0xff60, 0x61).unwrap()
                },
            ),
            (
                CString::new("version").unwrap(),
                Info {
                    usb_revision: 0x0108,
                    ..profile(0x320f, 0x5055, 0xffef, 0).unwrap()
                },
            ),
        ]);
    }
    let context = api(true)?;
    let api = context.as_ref().ok_or("设备未初始化")?;
    let mut paths = std::collections::HashSet::new();
    Ok(api
        .device_list()
        .filter_map(|d| {
            let mut i = profile(d.vendor_id(), d.product_id(), d.usage_page(), d.usage())?;
            i.usb_revision = d.release_number();
            if !paths.insert(d.path()) || (i.firmware() && !report_caps(d.path(), 0xffef, 0, 5)) {
                return None;
            }
            Some((d.path().to_owned(), i))
        })
        .collect())
}
impl Registry {
    fn refresh(&mut self, list: Vec<(CString, Info)>) -> Vec<Info> {
        self.devices.retain(|_, e| {
            list.iter()
                .any(|(p, i)| p == &e.path && i.usb_revision == e.info.usb_revision)
                && e.worker
                    .as_ref()
                    .is_none_or(|w| w.alive.load(Ordering::Acquire))
        });
        list.into_iter()
            .map(|(path, mut info)| {
                if let Some(e) = self.devices.values().find(|e| e.path == path) {
                    return e.info.clone();
                }
                self.next += 1;
                info.id = self.next;
                self.devices.insert(
                    info.id,
                    Entry {
                        info: info.clone(),
                        path,
                        worker: None,
                    },
                );
                info
            })
            .collect()
    }
}
#[tauri::command]
pub async fn hid_list(devices: State<'_, Devices>) -> Result<Vec<Info>> {
    let devices = devices.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let list = scan()?;
        let mut r = devices.0.lock().map_err(|_| "设备状态异常")?;
        Ok(r.refresh(list))
    })
    .await
    .map_err(|_| "设备扫描失败")?
}
#[derive(Clone, Serialize)]
struct Input {
    ticket: u32,
    id: u32,
    report: u8,
    data: Vec<u8>,
}
fn receive(app: &AppHandle, info: &Info, bytes: &[u8], ticket: u32) {
    let (report, data) = match (info.firmware(), bytes) {
        (true, [5, data @ ..]) if data.len() == 63 => (5, data),
        (false, data) if data.len() == 32 => (0, data),
        _ => return,
    };
    let _ = app.emit_to(
        "main",
        "kp-input",
        Input {
            ticket,
            id: info.id,
            report,
            data: data.into(),
        },
    );
}

// One owner per handle. A single bounded slot, no backlog after timeout.
// Waiting for unsolicited input never sends traffic to the receiver.
fn run(
    app: AppHandle,
    info: Info,
    device: Option<HidDevice>,
    rx: mpsc::Receiver<Work>,
    alive: Arc<AtomicBool>,
) {
    let mut buf = [0; 128];
    let mut waiting = Instant::now();
    let mut via = crate::via::Via::new(info.product_id == 0x5088);
    while alive.load(Ordering::Acquire) {
        let active = via.waiting(Instant::now()) || Instant::now() < waiting;
        match rx.recv_timeout(Duration::from_millis(if active { 0 } else { 200 })) {
            Ok(Work::Activity { deadline, reply }) => {
                // The receiver shares a buffer with VIA. Never interrupt a pending report.
                let allowed = || {
                    alive.load(Ordering::Acquire)
                        && Instant::now() < deadline
                        && !app.state::<crate::desktop::Desktop>().paused()
                };
                let result = if via.waiting(Instant::now()) || !allowed() {
                    Err("接收器忙，请稍后重试".into())
                } else {
                    read_activity(allowed)
                };
                let _ = reply.send(result);
            }
            Ok(Work::Layer {
                index,
                deadline,
                reply,
            }) => {
                let active = || {
                    alive.load(Ordering::Acquire)
                        && !app.state::<crate::desktop::Desktop>().paused()
                };
                #[cfg(feature = "smoke")]
                let packet = std::cell::RefCell::new(Vec::new());
                let layer = crate::layer::read(
                    index,
                    &mut via,
                    deadline,
                    active,
                    |q| {
                        #[cfg(feature = "smoke")]
                        crate::smoke::reply(info.product_id, q, |data| {
                            packet.replace(data.to_vec());
                        });
                        if let Some(dev) = &device {
                            dev.write(q).map_err(|_| "设备写入失败")?;
                        }
                        Ok(())
                    },
                    |buf| {
                        #[cfg(feature = "smoke")]
                        {
                            let b = packet.borrow();
                            buf[..b.len()].copy_from_slice(&b);
                            return Ok(b.len());
                        }
                        #[cfg(not(feature = "smoke"))]
                        device
                            .as_ref()
                            .ok_or("设备已断开")?
                            .read_timeout(buf, 16)
                            .map_err(|_| "设备读取失败".into())
                    },
                    |data| receive(&app, &info, data, 0),
                );
                let _ = reply.send(layer);
            }
            Ok(Work::Send(req)) => {
                if !alive.load(Ordering::Acquire) || Instant::now() >= req.deadline {
                    let _ = req.ack.send(Err("指令已过期".into()));
                    continue;
                }
                if let Some(dev) = &device {
                    if dev.write(&req.bytes).is_err() {
                        let _ = req.ack.send(Err("设备写入失败".into()));
                        break;
                    }
                }
                let budget = if let Some(r) = req.via {
                    via.begin(r, &req.bytes[1..], Instant::now())
                } else {
                    waiting = Instant::now() + Duration::from_millis(1800);
                    1800
                };
                #[cfg(feature = "smoke")]
                crate::smoke::reply(info.product_id, &req.bytes, |data| {
                    if info.firmware() {
                        receive(&app, &info, data, 0);
                    } else if let Some(ticket) = via.route(data, Instant::now()) {
                        receive(&app, &info, data, ticket);
                    }
                });
                let _ = req.ack.send(Ok(budget));
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => return,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if let Some(dev) = &device {
            match dev.read_timeout(
                &mut buf,
                if via.waiting(Instant::now()) || Instant::now() < waiting {
                    16
                } else {
                    0
                },
            ) {
                Ok(0) => {}
                Ok(n) => {
                    if info.firmware() {
                        if n == 64 && buf[0] == 5 {
                            receive(&app, &info, &buf[..n], 0);
                            waiting = Instant::now();
                        }
                    } else if let Some(ticket) = via.route(&buf[..n], Instant::now()) {
                        receive(&app, &info, &buf[..n], ticket);
                    }
                }
                Err(_) => break,
            }
        }
    }
    if alive.swap(false, Ordering::AcqRel) {
        let _ = app.emit_to("main", "kp-devices", ());
    }
}
#[tauri::command]
pub async fn hid_open(id: u32, app: AppHandle, devices: State<'_, Devices>) -> Result<()> {
    let devices = devices.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = {
            let r = devices.0.lock().map_err(|_| "设备状态异常")?;
            let e = r.devices.get(&id).ok_or("设备已断开")?;
            if e.worker.is_some() {
                return Err("接口正在使用".into());
            }
            e.path.clone()
        };
        // Never hold the registry while opening a potentially sleeping endpoint.
        let device = if cfg!(feature = "smoke") {
            None
        } else {
            Some(
                api(false)?
                    .as_ref()
                    .ok_or("设备未初始化")?
                    .open_path(&path)
                    .map_err(|_| "无法打开设备，请关闭其他驱动")?,
            )
        };
        let mut r = devices.0.lock().map_err(|_| "设备状态异常")?;
        let e = r.devices.get_mut(&id).ok_or("设备已断开")?;
        if e.worker.is_some() {
            return Err("接口正在使用".into());
        }
        let (tx, rx) = mpsc::sync_channel(1);
        let alive = Arc::new(AtomicBool::new(true));
        let flag = alive.clone();
        let info = e.info.clone();
        thread::Builder::new()
            .name(format!("hid-{id}"))
            .spawn(move || run(app, info, device, rx, flag))
            .map_err(|_| "无法启动设备线程")?;
        e.worker = Some(Worker { tx, alive });
        Ok(())
    })
    .await
    .map_err(|_| "设备打开失败")?
}
#[tauri::command]
pub async fn hid_send(
    id: u32,
    report: u8,
    data: Vec<u8>,
    ticket: Option<u32>,
    prefix: Option<usize>,
    devices: State<'_, Devices>,
) -> Result<u32> {
    let devices = devices.inner().clone();
    let deadline = Instant::now() + Duration::from_millis(500);
    tauri::async_runtime::spawn_blocking(move || {
        let (ack, rx) = mpsc::sync_channel(1);
        {
            let r = devices.0.lock().map_err(|_| "设备状态异常")?;
            let e = r.devices.get(&id).ok_or("设备已断开")?;
            if !e.info.permits(report, &data) {
                return Err("不支持的设备指令".into());
            }
            let worker = e.worker.as_ref().ok_or("设备未打开")?;
            let via = if e.info.firmware() {
                None
            } else {
                let prefix = prefix.unwrap_or(1);
                if !(1..=32).contains(&prefix) {
                    return Err("无效指令长度".into());
                }
                Some(crate::via::Request {
                    ticket: ticket.unwrap_or(0),
                    prefix,
                })
            };
            let bytes = [&[report][..], &data].concat();
            worker
                .tx
                .try_send(Work::Send(SendRequest {
                    via,
                    bytes,
                    deadline,
                    ack,
                }))
                .map_err(|_| "设备忙或已断开")?;
        }
        rx.recv_timeout(Duration::from_millis(1300))
            .map_err(|_| "设备未响应")?
    })
    .await
    .map_err(|_| "设备通信异常")?
}
#[tauri::command]
pub async fn hid_read_layer(
    id: u32,
    index: u8,
    devices: State<'_, Devices>,
) -> Result<crate::layer::Layer> {
    if index >= 4 {
        return Err("无效键位层".into());
    }
    let devices = devices.inner().clone();
    let deadline = Instant::now() + Duration::from_secs(6);
    tauri::async_runtime::spawn_blocking(move || {
        let (reply, rx) = mpsc::sync_channel(1);
        {
            let r = devices.0.lock().map_err(|_| "设备状态异常")?;
            let e = r.devices.get(&id).ok_or("设备已断开")?;
            if e.info.firmware() || !e.info.permits(0, &[18; 32]) {
                return Err("不支持的设备接口".into());
            }
            e.worker
                .as_ref()
                .ok_or("设备未打开")?
                .tx
                .try_send(Work::Layer {
                    index,
                    deadline,
                    reply,
                })
                .map_err(|_| "设备忙或已断开")?;
        }
        rx.recv_timeout(Duration::from_secs(8))
            .map_err(|_| "设备未响应".into())
    })
    .await
    .map_err(|_| "设备通信异常")?
}
// FF1C is never listed as a general-purpose port. The renderer can ask for
// one boolean on the existing receiver worker, never specify a packet or path.
fn parse_activity(b: &[u8]) -> Result<bool> {
    match b {
        [4, 1, 0, 0xaa, _, 0, 0, _, first @ (0 | 255), 0 | 255, ..] if b.len() == 64 => {
            Ok(*first == 255)
        }
        _ => Err("无线活动回复不匹配".into()),
    }
}
#[cfg(feature = "smoke")]
fn read_activity(_: impl Fn() -> bool) -> Result<bool> {
    let mut packet = [0; 64];
    packet[..4].copy_from_slice(&[4, 1, 0, 0xaa]);
    if crate::smoke::CONNECTION.load(Ordering::SeqCst) == 4 {
        packet[8] = 255;
    }
    parse_activity(&packet)
}
#[cfg(not(feature = "smoke"))]
fn read_activity(allowed: impl Fn() -> bool) -> Result<bool> {
    let dev = {
        let context = api(false)?;
        let api = context.as_ref().ok_or("设备未初始化")?;
        let mut ports = api.device_list().filter(|d| {
            d.vendor_id() == 0x320f
                && d.product_id() == 0x5088
                && d.usage_page() == 0xff1c
                && d.usage() == 0x92
        });
        let endpoint = ports.next().ok_or("未找到活动接口")?;
        if ports.next().is_some()
            || endpoint.release_number() != 0x0101
            || !report_caps(endpoint.path(), 0xff1c, 0x92, 4)
        {
            return Err("活动接口不匹配".into());
        }
        api.open_path(endpoint.path())
            .map_err(|_| "无法打开活动接口")?
    };
    if !allowed() {
        return Err("检测已取消".into());
    }
    let mut q = [0u8; 64];
    q[..4].copy_from_slice(&[4, 1, 0, 0xaa]);
    if !matches!(dev.write(&q), Ok(64)) {
        return Err("无法查询无线活动".into());
    }
    let mut b = [0u8; 65];
    let n = dev
        .read_timeout(&mut b, 300)
        .map_err(|_| "无法读取无线活动")?;
    if !allowed() || n == 0 {
        return Err("未收到活动回复".into());
    }
    parse_activity(&b[..n])
}
#[tauri::command]
pub async fn receiver_activity(id: u32, devices: State<'_, Devices>) -> Result<bool> {
    let devices = devices.inner().clone();
    let deadline = Instant::now() + Duration::from_millis(600);
    tauri::async_runtime::spawn_blocking(move || {
        let (reply, rx) = mpsc::sync_channel(1);
        {
            let r = devices.0.lock().map_err(|_| "设备状态异常")?;
            let mut matches = r.devices.values().filter(|e| {
                e.info.vendor_id == 0x320f
                    && e.info.product_id == 0x5088
                    && e.info.usage_page == 0xff60
                    && e.info.usage == 0x61
            });
            let entry = matches.next().ok_or("未检测到接收器")?;
            if matches.next().is_some() || entry.info.id != id || entry.info.usb_revision != 0x0101
            {
                return Err("接收器不匹配".into());
            }
            entry
                .worker
                .as_ref()
                .ok_or("接收器未就绪")?
                .tx
                .try_send(Work::Activity { deadline, reply })
                .map_err(|_| "接收器忙，请稍后重试")?;
        }
        rx.recv_timeout(Duration::from_millis(750))
            .map_err(|_| "活动查询超时")?
    })
    .await
    .map_err(|_| "活动查询失败")?
}
#[tauri::command]
pub async fn hid_close(id: u32, devices: State<'_, Devices>) -> Result<()> {
    let devices = devices.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut r = devices.0.lock().map_err(|_| "设备状态异常")?;
        if let Some(e) = r.devices.get_mut(&id) {
            e.worker = None
        }
        Ok(())
    })
    .await
    .map_err(|_| "设备关闭失败")?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "reads local Windows HID descriptors only"]
    fn enumerate_connected() {
        let list = scan().unwrap();
        assert_eq!(
            list.len(),
            list.iter()
                .map(|(p, _)| p)
                .collect::<std::collections::HashSet<_>>()
                .len()
        );
        println!("Crush 80 endpoints: {}", list.len());
        for (_, info) in list {
            if !info.firmware() {
                println!(
                    "Matched raw keyboard interfaces: {:?}",
                    crate::rate::keyboards(info.product_id)
                        .into_iter()
                        .map(|(_, mi)| mi)
                        .collect::<Vec<_>>()
                );
                println!(
                    "USB keyboard interval (us): {:?}",
                    crate::usb_rate::read(info.product_id)
                );
            }
            println!(
                "{:04X}:{:04X} REV_{:04X} usage {:04X}/{:02X}",
                info.vendor_id, info.product_id, info.usb_revision, info.usage_page, info.usage
            )
        }
    }
    #[test]
    fn restrict_interfaces() {
        assert!(profile(0x320f, 0x5088, 0xff60, 0x61).is_some());
        assert!(profile(0x320f, 0x5088, 1, 6).is_none());
        assert!(profile(0x320f, 0x9999, 0xff60, 0x61).is_none());
        let i = profile(0x320f, 0x5055, 0xff60, 0x61).unwrap();
        assert!(i.permits(0, &[1; 32]));
        for cmd in [0, 6, 10, 11, 23, 255] {
            assert!(!i.permits(0, &[cmd; 32]))
        }
        assert!(!i.permits(0, &[1; 31]));
    }
    #[test]
    fn mapping_only_accepts_the_reviewed_switches() {
        let info = profile(0x320f, 0x5088, 0xff60, 0x61).unwrap();
        let mut data = [0; 32];
        data[0] = 5;
        for layer in 0..=4 {
            data[1] = layer;
            let mut count = 0;
            for row in 0..=8 {
                data[2] = row;
                for col in 0..=16 {
                    data[3] = col;
                    count += usize::from(info.permits(0, &data));
                }
            }
            assert_eq!(count, if layer < 4 { 92 } else { 0 });
        }
        data[..4].copy_from_slice(&[5, 0, 5, 4]);
        assert!(info.permits(0, &data));
        data[6] = 1;
        assert!(!info.permits(0, &data));
        data.fill(0);
        data[0] = 19;
        assert!(!info.permits(0, &data));
    }
    #[test]
    fn activity_is_binary_and_receiver_only() {
        assert!(profile(0x320f, 0x5088, 0xff1c, 0x92).is_none());
        let mut b = [0; 64];
        b[..4].copy_from_slice(&[4, 1, 0, 0xaa]);
        assert_eq!(parse_activity(&b), Ok(false));
        b[8] = 255;
        assert_eq!(parse_activity(&b), Ok(true));
        for i in [0, 1, 2, 3, 5, 6, 8, 9] {
            let mut bad = b;
            bad[i] ^= 1;
            assert!(parse_activity(&bad).is_err());
        }
        assert!(parse_activity(&b[..63]).is_err());
    }
    #[test]
    fn only_fixed_version_request() {
        let f = profile(0x320f, 0x5088, 0xffef, 0).unwrap();
        let mut query = [0; 63];
        query[0] = 1;
        query[3..32].fill(255);
        assert!(f.permits(5, &query));
        assert!(!f.permits(0, &query));
        for i in 0..63 {
            let mut bad = query;
            bad[i] ^= 1;
            assert!(!f.permits(5, &bad))
        }
    }
    #[test]
    fn unplug_invalidates_ids() {
        let mut r = Registry::default();
        let list = vec![(
            CString::new("a").unwrap(),
            profile(0x320f, 0x5055, 0xff60, 0x61).unwrap(),
        )];
        let first = r.refresh(list.clone());
        assert_eq!(r.refresh(list.clone()), first);
        r.refresh(vec![]);
        let replugged = r.refresh(list.clone());
        assert_ne!(replugged, first);
        let mut updated = list;
        updated[0].1.usb_revision = 0x0108;
        let refreshed = r.refresh(updated);
        assert_ne!(refreshed[0].id, replugged[0].id);
        assert_eq!(refreshed[0].usb_revision, 0x0108);
    }
}
