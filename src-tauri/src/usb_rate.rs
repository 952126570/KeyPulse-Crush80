//! Read the interrupt IN interval of the active keyboard interface, never VIA's vendor endpoint.
use std::{
    mem::{offset_of, size_of},
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Devices::{DeviceAndDriverInstallation::*, Usb::*},
    Foundation::*,
    Storage::FileSystem::*,
    System::IO::DeviceIoControl,
};

pub fn supported(pid: u16) -> bool {
    matches!(pid, 0x5055 | 0x5088)
}

// Windows interrupt endpoint scheduling, in microseconds (USB_ENDPOINT_DESCRIPTOR).
fn period(speed: u8, interval: u8) -> Option<u32> {
    if interval == 0 {
        return None;
    }
    match speed as i32 {
        s if s == UsbLowSpeed => Some(match interval {
            1..=15 => 8000,
            16..=35 => 16000,
            _ => 32000,
        }),
        s if s == UsbFullSpeed => Some(1000 << u32::from(interval.min(32)).ilog2()),
        s if s == UsbHighSpeed && interval <= 16 => Some(125 << (interval - 1)),
        _ => None,
    }
}

fn keyboard_interval(bytes: &[u8], active: u8, interfaces: &[u8]) -> Option<u8> {
    if bytes.len() < 9 || bytes[0] != 9 || bytes[1] != 2 || bytes[5] != active || active == 0 {
        return None;
    }
    let total = u16::from_le_bytes([bytes[2], bytes[3]]) as usize;
    let mut buf = bytes.get(9..total)?;
    let mut keyboard = None;
    let mut seen = [false; 256];
    let mut found = None;
    while !buf.is_empty() {
        let n = buf[0] as usize;
        if n < 2 || n > buf.len() {
            return None;
        }
        let d = &buf[..n];
        match d[1] {
            4 => {
                keyboard = if n >= 9 && d[3] == 0 && d[5] == 3 && interfaces.contains(&d[2]) {
                    Some(d[2])
                } else {
                    None
                }
            }
            5 if keyboard.is_some() && n >= 7 && d[2] & 0x80 != 0 && d[3] & 3 == 3 => {
                seen[keyboard? as usize] = true;
                if found.is_some_and(|v| v != d[6]) {
                    return None;
                }
                found = Some(d[6]);
            }
            _ => {}
        }
        buf = &buf[n..];
    }
    if interfaces.iter().any(|&id| !seen[id as usize]) {
        return None;
    }
    found
}

struct Hub(HANDLE);
impl Drop for Hub {
    fn drop(&mut self) {
        // SAFETY: exclusively owned handle returned by CreateFileW.
        unsafe {
            CloseHandle(self.0);
        }
    }
}
impl Hub {
    fn query<'a>(&self, code: u32, buf: &'a mut [u8]) -> Option<&'a [u8]> {
        let len = buf.len() as u32;
        let p = buf.as_mut_ptr().cast();
        let mut used = 0;
        // SAFETY: synchronous buffered hub queries, same owned input/output buffer.
        let ok = unsafe { DeviceIoControl(self.0, code, p, len, p, len, &mut used, null_mut()) };
        if ok == 0 {
            return None;
        }
        buf.get(..used as usize)
    }
    fn inspect(&self, port: u32, pid: u16, interfaces: &[u8]) -> Option<u32> {
        type Conn = USB_NODE_CONNECTION_INFORMATION_EX;
        let mut conn = [0u8; size_of::<Conn>() + 30 * size_of::<USB_PIPE_INFO>()];
        conn[..4].copy_from_slice(&port.to_le_bytes());
        let info = self.query(IOCTL_USB_GET_NODE_CONNECTION_INFORMATION_EX, &mut conn)?;
        let offset =
            offset_of!(Conn, DeviceDescriptor) + offset_of!(USB_DEVICE_DESCRIPTOR, idVendor);
        if info.len() < offset_of!(Conn, PipeList)
            || info[offset..offset + 2] != 0x320fu16.to_le_bytes()
            || info[offset + 2..offset + 4] != pid.to_le_bytes()
        {
            return None;
        }
        let active = info[offset_of!(Conn, CurrentConfigurationValue)];
        let speed = info[offset_of!(Conn, Speed)];
        // A composite device may also have mouse, media and vendor pipes at different rates.
        const HEADER: usize = offset_of!(USB_DESCRIPTOR_REQUEST, Data);
        const MAX: u16 = 4096;
        let mut config = [0u8; HEADER + MAX as usize];
        config[..4].copy_from_slice(&port.to_le_bytes());
        config[4..10].copy_from_slice(&[0x80, 6, 0, 2, 0, 0]);
        config[10..12].copy_from_slice(&MAX.to_le_bytes());
        let reply = self.query(IOCTL_USB_GET_DESCRIPTOR_FROM_NODE_CONNECTION, &mut config)?;
        let interval = keyboard_interval(reply.get(HEADER..)?, active, interfaces)?;
        period(speed, interval)
    }
}

pub fn read(pid: u16) -> Option<u32> {
    if !supported(pid) {
        return None;
    }
    let interfaces: Vec<_> = crate::rate::keyboards(pid)
        .into_iter()
        .map(|(_, mi)| mi)
        .collect();
    if interfaces.is_empty() {
        return None;
    }
    let mut size = 0;
    let guid = &GUID_DEVINTERFACE_USB_HUB;
    // SAFETY: obtain the required WCHAR count before passing a bounded buffer.
    let paths = unsafe {
        if CM_Get_Device_Interface_List_SizeW(
            &mut size,
            guid,
            null(),
            CM_GET_DEVICE_INTERFACE_LIST_PRESENT,
        ) != CR_SUCCESS
            || !(2..=1_048_576).contains(&size)
        {
            return None;
        }
        let mut list = vec![0u16; size as usize];
        if CM_Get_Device_Interface_ListW(
            guid,
            null(),
            list.as_mut_ptr(),
            size,
            CM_GET_DEVICE_INTERFACE_LIST_PRESENT,
        ) != CR_SUCCESS
        {
            return None;
        }
        list
    };
    let mut result = None;
    for path in paths
        .split_inclusive(|v| *v == 0)
        .filter(|s| s.len() > 1 && s.last() == Some(&0))
    {
        // SAFETY: each path includes its terminator. No write access or endpoint handle.
        let handle = unsafe {
            CreateFileW(
                path.as_ptr(),
                0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                null(),
                OPEN_EXISTING,
                0,
                null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            continue;
        }
        let hub = Hub(handle);
        let mut node = [0u8; size_of::<USB_NODE_INFORMATION>()];
        let Some(data) = hub.query(IOCTL_USB_GET_NODE_INFORMATION, &mut node) else {
            continue;
        };
        let Some(&ports) = data.get(
            offset_of!(USB_NODE_INFORMATION, u) + offset_of!(USB_HUB_DESCRIPTOR, bNumberOfPorts),
        ) else {
            continue;
        };
        for port in 1..=u32::from(ports) {
            if let Some(interval) = hub.inspect(port, pid, &interfaces) {
                if result.is_some_and(|p| p != interval) {
                    return None;
                }
                result = Some(interval);
            }
        }
    }
    result
}

#[tauri::command]
pub async fn usb_period(pid: u16) -> Option<u32> {
    if cfg!(feature = "smoke") {
        return supported(pid).then_some(1000);
    }
    tauri::async_runtime::spawn_blocking(move || read(pid))
        .await
        .ok()
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn usb_speed_changes_polling_units() {
        assert_eq!(period(1, 1), Some(1000));
        assert_eq!(period(1, 7), Some(4000));
        assert_eq!(period(2, 1), Some(125));
        assert_eq!(period(2, 4), Some(1000));
        assert_eq!(period(2, 17), None);
        assert_eq!(period(1, 0), None);
        assert_eq!(period(0, 10), Some(8000));
        assert_eq!(period(99, 1), None);
    }
    #[test]
    fn ignore_vendor_and_out_endpoints_and_bad_lengths() {
        let mut bytes = [
            9, 2, 48, 0, 2, 1, 0, 0, 0, 9, 4, 1, 0, 1, 3, 0, 0, 0, 7, 5, 0x82, 3, 32, 0, 8, 9, 4,
            0, 0, 2, 3, 1, 1, 0, 7, 5, 1, 3, 8, 0, 4, 7, 5, 0x81, 3, 8, 0, 1,
        ];
        assert_eq!(keyboard_interval(&bytes, 1, &[0]), Some(1));
        assert_eq!(keyboard_interval(&bytes, 2, &[0]), None);
        for end in 0..bytes.len() {
            assert_eq!(keyboard_interval(&bytes[..end], 1, &[0]), None);
        }
        bytes[15] = 1;
        bytes[16] = 1; // VIA can advertise the same class as a keyboard.
        assert_eq!(keyboard_interval(&bytes, 1, &[0]), Some(1));
        assert_eq!(keyboard_interval(&bytes, 1, &[0, 1]), None);
        assert_eq!(keyboard_interval(&bytes, 1, &[0, 2]), None);
        bytes[9] = 0;
        assert_eq!(keyboard_interval(&bytes, 1, &[0]), None);
    }
}
