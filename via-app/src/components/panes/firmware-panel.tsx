import React from 'react';
import {firmwareSlice} from 'src/store/firmwareSlice';
import {useAppDispatch, useAppSelector} from 'src/store/hooks';
import {getSelectedConnectedDevice} from 'src/store/devicesSlice';
import {devices, profileFor} from '../../device/profiles';
import {
  firmwareMatch,
  firmwarePorts,
  identify,
  readFirmware,
  type Identity,
} from './firmware-info';
import {desktop} from '../../platform/desktop';
import type {Props} from './studio-context';

const empty: readonly HIDDevice[] = [];
function subscribe(update: () => void) {
  const hid = window.pulseHid;
  hid?.addEventListener('inventory', update);
  return () => hid?.removeEventListener('inventory', update);
}
function snapshot() {
  return window.pulseHid?.inventory?.() ?? empty;
}

export function FirmwarePanel(p: Props) {
  const ports = React.useSyncExternalStore(subscribe, snapshot);
  const selected = profileFor(useAppSelector(getSelectedConnectedDevice));
  const failed = useAppSelector((s) => s.devices.scanFailed);
  if (failed || p.settingsCategory[0] !== 1) return null;
  return (
    <>
      {devices.map((profile) => {
        const pid = profile.productId;
        const matches = firmwarePorts(ports, pid);
        const current = selected === profile;
        if (!matches.length && !current) return null;
        return (
          <IdentityCard
            key={pid}
            profile={profile}
            port={matches[0]}
            duplicate={matches.length > 1}
            current={current}
            p={p}
          />
        );
      })}
    </>
  );
}
function IdentityCard({
  profile,
  port,
  duplicate,
  current,
  p,
}: {
  profile: (typeof devices)[number];
  port?: HIDDevice;
  duplicate: boolean;
  current: boolean;
  p: Props;
}) {
  const dispatch = useAppDispatch();
  const pid = profile.productId;
  const [attempt, retry] = React.useReducer((n) => n + 1, 0);
  const [result, set] = React.useState<{
    port?: HIDDevice;
    attempt: number;
    info?: Identity;
    error?: string;
  }>();
  const manual = React.useRef(false);
  const state =
    result?.port === port && result?.attempt === attempt ? result : undefined;
  const unavailable = duplicate || (!port && !!window.pulseHid?.inventory);
  const loading = !unavailable && !state && (!!port || attempt > 0);
  React.useEffect(() => {
    if (unavailable || (!port && !attempt)) return;
    let alive = true;
    const status = (value: 'loading' | 'failed' | 'supported') => {
      if (alive && current && p.session.active())
        dispatch(firmwareSlice.actions.query(value));
    };
    const force = manual.current;
    manual.current = false;
    status('loading');
    const request = port ? identify(port, force) : readFirmware(pid);
    request.then(
      (info) => {
        if (!alive) return;
        set({port, attempt, info});
        status('supported');
      },
      () => {
        if (!alive) return;
        set({port, attempt, error: '未读到固件信息'});
        status('failed');
      },
    );
    return () => {
      alive = false;
    };
  }, [
    port,
    duplicate,
    unavailable,
    pid,
    attempt,
    current,
    p.session,
    dispatch,
  ]);
  const info = unavailable ? undefined : state?.info;
  const error = duplicate
    ? '检测到多个同型号接口，请只保留一个'
    : unavailable
      ? '未检测到固件接口'
      : state?.error;
  return (
    <section className="surface firmwarePanel" data-target={pid.toString(16)}>
      <div className="row">
        <h2>{profile.connection === 'USB' ? 'USB 键盘本体' : '2.4G 接收器'}</h2>
        <button
          className="end outline"
          disabled={unavailable || loading || p.busy}
          onClick={() => {
            manual.current = true;
            retry();
          }}
        >
          {loading ? '读取中…' : info ? '重新查询' : '查询固件'}
        </button>
      </div>
      {error && <p role="status">{error}</p>}
      {pid === 0x5088 &&
        info?.crc === 'E0CA87D4' &&
        desktop?.receiverActivity && (
          <RadioActivity busy={p.busy} read={desktop.receiverActivity} />
        )}
      {info && (
        <>
          <div className="row setting">
            固件 CRC<b className="end identityCrc">{info.crc}</b>
          </div>
          <div className="row setting">
            匹配的固件包<b className="end">{firmwareMatch(pid, info.crc)}</b>
          </div>
          {info.version !== '00000000' && (
            <div className="row setting">
              设备报告版本<b className="end">0x{info.version}</b>
            </div>
          )}
        </>
      )}
    </section>
  );
}
function RadioActivity({
  busy,
  read,
}: {
  busy: boolean;
  read: () => Promise<boolean>;
}) {
  const [pending, setPending] = React.useState(false);
  const [sample, show] = React.useState('');
  async function check() {
    setPending(true);
    show('');
    try {
      const value = await read();
      const time = new Date().toLocaleTimeString('zh-CN', {hour12: false});
      show(time + ' · ' + (value ? '近期收到无线数据' : '近期未收到无线数据'));
    } catch (e) {
      show(
        typeof e === 'string'
          ? e
          : e instanceof Error
            ? e.message
            : '无线检测失败',
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="row setting radioCheck">
      {sample ? <output>{sample}</output> : <span>无线活动</span>}
      <button
        className="end outline"
        disabled={busy || pending}
        onClick={check}
      >
        {pending ? '检测中…' : '检测无线活动'}
      </button>
    </div>
  );
}
