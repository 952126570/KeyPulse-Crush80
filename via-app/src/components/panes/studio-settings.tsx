import {AboutPanel} from './about-panel';
import {LibraryPanel} from './library-panel';
import {getCapabilities} from 'src/store/features';
import {stateLabels} from '../../device/capabilities';
import {profileFor} from '../../device/profiles';
import {Bluetooth, bluetoothLabel} from './bluetooth';
import {firmwareMatch} from './firmware-info';
import {LinkCheck} from './link-check';
import {FirmwarePanel} from './firmware-panel';
import {DesktopSettings, WindowSettings} from './desktop-settings';
import React, {useState} from 'react';
import {useAppSelector} from 'src/store/hooks';
import {
  commandStats,
  linkStats,
  commandBreakdown,
} from '../../utils/command-logger';
import {
  getInvalidProtocolDeviceWarning,
  getSelectedConnectedDevice,
} from 'src/store/devicesSlice';
import {preferences, themes, themeNames} from '../../library/preferences';
import {Props} from './studio-context';
declare const __KEYPULSE_VERSION__: string;
export function Settings(p: Props) {
  const caps = useAppSelector(getCapabilities);
  const dev = useAppSelector(getSelectedConnectedDevice),
    prefs = React.useSyncExternalStore(preferences.subscribe, preferences.get);
  const waiting = useAppSelector(getInvalidProtocolDeviceWarning);
  const [category, choose] = p.settingsCategory;
  const [report, showReport] = useState('');
  const [feedback, notify] = useState('');
  const failed = useAppSelector((s) => s.devices.scanFailed);
  const profile = profileFor(dev);
  const {reading: ble, refreshing, refresh} = React.useContext(Bluetooth);
  const connection =
    !dev && ble
      ? bluetoothLabel(ble)
      : failed
        ? '检测失败，正在重试'
        : (profile?.connection ??
          (waiting
            ? profileFor(waiting)?.connection === '2.4G'
              ? '2.4G 接收器已连接，等待键盘响应'
              : 'USB 键盘暂未响应'
            : '未连接'));
  const revision =
    dev?.usbRevision && profile
      ? [profile.firmwareTarget + ' USB 修订号', hex(dev.usbRevision)]
      : undefined;
  function hex(value: number) {
    return value.toString(16).padStart(4, '0').toUpperCase();
  }
  function snapshot() {
    const stats = commandStats();
    const details = (['USB', '2.4G'] as const).flatMap((name) => {
      const s = linkStats(name);
      if (!s.attempts && !s.cancelled) return [];
      return [
        '',
        name +
          '  ·  匹配 ' +
          s.matched +
          ' / ' +
          s.attempts +
          '    超时 ' +
          s.timeout +
          '    失败 ' +
          s.failed +
          '    不匹配 ' +
          s.mismatch +
          '    取消 ' +
          s.cancelled,
        s.samples
          ? '最近 ' +
            s.samples +
            ' 次匹配  ·  处理耗时中位数 ' +
            s.median!.toFixed(1) +
            ' ms    P95 ' +
            s.p95!.toFixed(1) +
            ' ms    最长排队 ' +
            s.maxWait!.toFixed(1) +
            ' ms'
          : '暂无匹配响应',
        ...commandBreakdown(name).map(
          (row) =>
            '0x' +
            row.command.toString(16).padStart(2, '0').toUpperCase() +
            '    匹配 ' +
            row.matched +
            '/' +
            row.attempts +
            '    P95 ' +
            (row.p95 === null ? '—' : row.p95.toFixed(1) + ' ms') +
            '    超时 ' +
            row.timeout +
            '    失败 ' +
            row.failed +
            '    不匹配 ' +
            row.mismatch,
        ),
      ];
    });
    notify('');
    showReport(
      [
        'KeyPulse ' + __KEYPULSE_VERSION__ + ' · Windows',
        '当前连接  ' + connection + (dev ? ' · VIA ' + dev.protocol : ''),
        ...(revision ? [revision.join('  ')] : []),
        '本次运行 · 全部设备',
        'VIA 请求  ' + stats.attempts + '    响应匹配  ' + stats.matched,
        '超时  ' + stats.timeout + '    通信失败  ' + stats.failed,
        '响应不匹配  ' + stats.mismatch + '    排队取消  ' + stats.cancelled,
        ...details,
      ].join('\n'),
    );
  }
  return (
    <div className="settingsGrid" data-category={category}>
      <nav className="settingsNav" aria-label="设置分类">
        {['常规', '设备与诊断', '资料与联动', '关于'].map((name, i) => (
          <button
            key={name}
            className={i === category ? 'on' : ''}
            aria-pressed={i === category}
            onClick={() => choose(i)}
          >
            {name}
          </button>
        ))}
      </nav>
      <WindowSettings />
      <section className="surface appearanceSettings">
        <h2>外观与编辑</h2>
        <div className="setting themeSetting">
          <div id="themeLabel">界面主题</div>
          <div
            className="themePicker"
            role="group"
            aria-labelledby="themeLabel"
          >
            {themes.map((id) => (
              <button
                type="button"
                key={id}
                data-palette={id}
                aria-pressed={prefs.theme === id}
                onClick={() => preferences.set('theme', id)}
              >
                <span className="themeSample" aria-hidden="true">
                  <i />
                </span>
                {themeNames[id]}
              </button>
            ))}
          </div>
        </div>
        <label className="row setting">
          改键功能名称
          <select
            className="end"
            value={prefs.language}
            onChange={(e) => {
              preferences.set(
                'language',
                e.target.value === 'en' ? 'en' : 'zh',
              );
            }}
          >
            <option value="zh">中文</option>
            <option value="en">英文键名</option>
          </select>
        </label>
        <label className="row setting">
          录制宏时保留按键间隔
          <input
            className="end"
            type="checkbox"
            checked={prefs.delays}
            onChange={(e) => preferences.set('delays', e.target.checked)}
          />
        </label>
      </section>
      <LibraryPanel />
      <section className="surface deviceInfo">
        <div className="row">
          <h2>设备信息</h2>
          {(!dev || failed) && !ble && (
            <button
              type="button"
              className="outline"
              disabled={p.busy}
              onClick={() => window.dispatchEvent(new Event('kp-retry'))}
            >
              重新检测
            </button>
          )}
          <button
            type="button"
            className="end outline"
            aria-expanded={!!report}
            aria-controls="linkReport"
            onClick={() => (report ? showReport('') : snapshot())}
          >
            {report ? '收起诊断' : '通信诊断'}
          </button>
        </div>
        <div id="linkReport" hidden={!report}>
          <pre>{report}</pre>
          <div className="row">
            <span role="status">{feedback}</span>
            <button type="button" className="end outline" onClick={snapshot}>
              刷新
            </button>
            <button
              type="button"
              className="primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(report);
                  notify('已复制');
                } catch {
                  notify('可选中文字手动复制');
                }
              }}
            >
              复制诊断信息
            </button>
          </div>
        </div>
        <div className="row setting">
          连接方式<b className="end">{connection}</b>
        </div>
        {category === 1 && dev && !failed && <LinkCheck {...p} />}
        {ble && (
          <div className="bleInfo">
            <div className="row setting">
              <b>蓝牙 {ble.slot} · 键盘本体</b>
              <button
                className="end outline"
                disabled={refreshing}
                onClick={refresh}
              >
                {refreshing ? '读取中…' : '刷新蓝牙'}
              </button>
            </div>
            <div className="row setting">
              电量
              <b className="end">
                {ble.battery === null ? '未读到' : ble.battery + '%'}
              </b>
            </div>
            <div className="row setting">
              固件 CRC<b className="end">{ble.crc ?? '未读到'}</b>
            </div>
            {ble.crc && (
              <div className="row setting">
                匹配的固件包
                <b className="end">{firmwareMatch(0x5055, ble.crc)}</b>
              </div>
            )}
          </div>
        )}
        {dev && (
          <details className="deviceDetails">
            <summary>协议与设备能力</summary>
            {[
              [
                '设备标识',
                dev ? `${hex(dev.vendorId)} : ${hex(dev.productId)}` : '—',
              ],
              ...(revision ? [revision] : []),
              ['VIA 协议', dev ? String(dev.protocol) : '—'],
              ...(dev
                ? [
                    ['宏管理', stateLabels[caps.macros]],
                    ['硬件灯光', stateLabels[caps.lighting]],
                    [
                      '键盘固件查询',
                      caps.receiverFirmware !== 'unsupported'
                        ? '请切换至 USB 有线或蓝牙'
                        : stateLabels[caps.keyboardFirmware],
                    ],
                    ...(caps.receiverFirmware === 'unsupported'
                      ? []
                      : [
                          [
                            '接收器固件查询',
                            stateLabels[caps.receiverFirmware],
                          ],
                        ]),
                    ['当前接口电量', '请切换至蓝牙'],
                    ['单键 RGB', stateLabels[caps.perKeyRGB]],
                  ]
                : []),
            ].map(([k, v]) => (
              <div key={k} className="row setting">
                {k}
                <b className="end">{v}</b>
              </div>
            ))}
          </details>
        )}
      </section>
      <FirmwarePanel {...p} />
      <DesktopSettings />
      <AboutPanel />
    </div>
  );
}
