use ::windows::{
    core::GUID,
    Devices::{
        Bluetooth::{
            BluetoothCacheMode, BluetoothConnectionStatus, BluetoothLEDevice,
            GenericAttributeProfile::{
                GattCharacteristicProperties as Props, GattCommunicationStatus,
            },
        },
        Enumeration::{DeviceInformation, DeviceInformationKind},
    },
    Storage::Streams::DataReader,
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

// Only these two fixed reads are exposed. No pairing, notification subscription,
// arbitrary address/UUID, update characteristic or write operation.
const BATTERY: (GUID, GUID) = (
    GUID::from_u128(0x0000180f_0000_1000_8000_00805f9b34fb),
    GUID::from_u128(0x00002a19_0000_1000_8000_00805f9b34fb),
);
const IDENTITY: (GUID, GUID) = (
    GUID::from_u128(0x00010203_0405_0607_0809_0a0b0c0d1912),
    GUID::from_u128(0x6971656b_676e_6179_6971_656b676e6179),
);
const LIVE: BluetoothConnectionStatus = BluetoothConnectionStatus::Connected;
const FRESH: BluetoothCacheMode = BluetoothCacheMode::Uncached;

#[derive(Clone, Debug, serde::Serialize, PartialEq)]
pub struct Reading {
    slot: u8,
    battery: Option<u8>,
    crc: Option<String>,
}
struct Sample {
    id: String,
    at: Instant,
    reading: Reading,
}
static LAST: Mutex<Option<Sample>> = Mutex::new(None);

fn slot(name: &str) -> Option<u8> {
    match name {
        "Crush 80-1" => Some(1),
        "Crush 80-2" => Some(2),
        "Crush 80-3" => Some(3),
        _ => None,
    }
}
fn crc(bytes: [u8; 8]) -> Option<String> {
    let value = u32::from_le_bytes(bytes[..4].try_into().ok()?);
    // Bytes 4..8 are reserved for a version, all zero on the verified board.
    (!matches!(value, 0 | u32::MAX)).then(|| format!("{value:08X}"))
}
fn connected(device: &BluetoothLEDevice) -> bool {
    device.ConnectionStatus().ok() == Some(LIVE)
}
fn read<const N: usize>(
    device: &BluetoothLEDevice,
    (service, field): (GUID, GUID),
    properties: Props,
) -> Option<[u8; N]> {
    if !connected(device) {
        return None;
    }
    let found = device
        .GetGattServicesForUuidWithCacheModeAsync(service, FRESH)
        .ok()?
        .join()
        .ok()?;
    if found.Status().ok()? != GattCommunicationStatus::Success {
        return None;
    }
    let services = found.Services().ok()?;
    if services.Size().ok()? != 1 {
        return None;
    }
    let svc = services.GetAt(0).ok()?;
    let result = (|| {
        if svc.Uuid().ok()? != service || !connected(device) {
            return None;
        }
        let chars = svc
            .GetCharacteristicsForUuidWithCacheModeAsync(field, FRESH)
            .ok()?
            .join()
            .ok()?;
        if chars.Status().ok()? != GattCommunicationStatus::Success {
            return None;
        }
        let list = chars.Characteristics().ok()?;
        if list.Size().ok()? != 1 {
            return None;
        }
        let ch = list.GetAt(0).ok()?;
        if ch.Uuid().ok()? != field
            || ch.CharacteristicProperties().ok()? != properties
            || !connected(device)
        {
            return None;
        }
        let reply = ch.ReadValueWithCacheModeAsync(FRESH).ok()?.join().ok()?;
        if reply.Status().ok()? != GattCommunicationStatus::Success || !connected(device) {
            return None;
        }
        let buf = reply.Value().ok()?;
        if buf.Length().ok()? != N as u32 {
            return None;
        }
        let mut bytes = [0; N];
        DataReader::FromBuffer(&buf)
            .ok()?
            .ReadBytes(&mut bytes)
            .ok()?;
        Some(bytes)
    })();
    let _ = svc.Close();
    result
}
fn find() -> Option<(String, u8, BluetoothLEDevice)> {
    let selector = BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(LIVE).ok()?;
    let items = DeviceInformation::FindAllAsyncWithKindAqsFilterAndAdditionalProperties(
        &selector,
        None,
        DeviceInformationKind::AssociationEndpoint,
    )
    .ok()?
    .join()
    .ok()?;
    let mut target = None;
    for i in 0..items.Size().ok()? {
        let item = items.GetAt(i).ok()?;
        let Some(n) = slot(&item.Name().ok()?.to_string()) else {
            continue;
        };
        if !item.Pairing().ok()?.IsPaired().ok()? {
            continue;
        }
        if target.is_some() {
            return None;
        }
        target = Some((item.Id().ok()?, n));
    }
    let (id, n) = target?;
    let device = BluetoothLEDevice::FromIdAsync(&id).ok()?.join().ok()?;
    if !connected(&device) || device.Name().ok().and_then(|s| slot(&s.to_string())) != Some(n) {
        let _ = device.Close();
        return None;
    }
    Some((id.to_string(), n, device))
}
fn reusable(last: &Sample, id: &str, force: bool) -> bool {
    !force && last.id == id && last.at.elapsed() < Duration::from_secs(60)
}
fn sample(last: Option<Sample>, force: bool) -> Option<Sample> {
    let (id, slot, device) = find()?;
    let next = if let Some(previous) = last.filter(|s| reusable(s, &id, force)) {
        previous
    } else {
        let battery = read::<1>(&device, BATTERY, Props::Read | Props::Notify)
            .map(|b| b[0])
            .filter(|b| *b <= 100);
        let crc = read(&device, IDENTITY, Props::Read).and_then(crc);
        Sample {
            id,
            at: Instant::now(),
            reading: Reading { slot, battery, crc },
        }
    };
    let online = connected(&device);
    let _ = device.Close();
    online.then_some(next)
}
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}
fn poll(force: bool) -> Option<Reading> {
    // Keep the gate on the blocking worker even if its UI deadline expires.
    let mut last = LAST.try_lock().ok()?;
    let old = last.take();
    unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.ok()?;
    let _apartment = Apartment;
    let start = Instant::now();
    let next = sample(old, force)?;
    if start.elapsed() >= DEADLINE {
        return None;
    }
    let reading = next.reading.clone();
    *last = Some(next);
    Some(reading)
}
const DEADLINE: Duration = Duration::from_secs(12);
pub fn probe_enabled() -> bool {
    cfg!(feature = "probe")
        && std::env::var_os("KEYPULSE_BLE_PROBE").as_deref() == Some(std::ffi::OsStr::new("1"))
}
#[tauri::command]
pub async fn ble_status(force: bool) -> Option<Reading> {
    if cfg!(feature = "smoke") || (cfg!(feature = "probe") && !probe_enabled()) {
        return None;
    }
    tokio::time::timeout(
        DEADLINE,
        tauri::async_runtime::spawn_blocking(move || poll(force)),
    )
    .await
    .ok()?
    .ok()?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identity_and_slots() {
        assert_eq!(
            crc([0xdc, 0x85, 0x2d, 0xca, 0, 0, 0, 0]).as_deref(),
            Some("CA2D85DC")
        );
        assert_eq!(crc([0; 8]), None);
        assert_eq!(crc([255; 8]), None);
        assert_eq!(slot("Crush 80-1"), Some(1));
        assert_eq!(slot("Crush 80-1 copy"), None);
        assert_eq!(slot("Crush 80-4"), None);
    }
    #[test]
    fn only_reuse_recent_same_device_samples() {
        let mut sample = Sample {
            id: "a".into(),
            at: Instant::now(),
            reading: Reading {
                slot: 1,
                battery: Some(0),
                crc: None,
            },
        };
        assert!(reusable(&sample, "a", false));
        assert!(!reusable(&sample, "b", false));
        assert!(!reusable(&sample, "a", true));
        sample.at -= Duration::from_secs(61);
        assert!(!reusable(&sample, "a", false));
    }
    #[test]
    #[ignore = "needs one connected, paired Crush 80"]
    fn compare_selectors() {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.unwrap();
        let _apartment = Apartment;
        for i in 1..=4 {
            let (_, _, before) = find().expect("no active endpoint at start");
            let selector = BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(LIVE).unwrap();
            let plain = DeviceInformation::FindAllAsyncAqsFilter(&selector)
                .and_then(|op| op.join())
                .map(|items| {
                    (0..items.Size().unwrap())
                        .filter(|i| {
                            let item = items.GetAt(*i).unwrap();
                            slot(&item.Name().unwrap().to_string()).is_some()
                                && item.Pairing().and_then(|p| p.IsPaired()).unwrap_or(false)
                        })
                        .count()
                });
            let after = find();
            println!("round={i} endpoint_before=true default_matches={plain:?} endpoint_after={} link_still_live={}",after.is_some(),connected(&before));
            let _ = before.Close();
            let _ = after.unwrap().2.Close();
        }
    }
    #[test]
    #[ignore = "needs one connected, paired Crush 80"]
    fn connected_keyboard() {
        let value = poll(true).expect("no unique connected Crush 80");
        println!("live: {value:?}");
        assert!(value.battery.is_some() && value.crc.is_some());
        assert_eq!(poll(false), Some(value));
    }
}
