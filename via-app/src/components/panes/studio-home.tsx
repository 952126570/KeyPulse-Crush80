import {preferences, nextTheme, themeNames} from '../../library/preferences';
import {Bluetooth, bluetoothLabel, useBluetooth} from './bluetooth';
import {desktop} from 'src/platform/desktop';
import {drafts, compareDraft} from '../../device/drafts';
import {createSession} from '../../device/session';
import {transferPair} from '../../device/transfer';
import {profileFor} from '../../device/profiles';
import {
  isZoneLight,
  mainLight,
  mainLights,
  supportsLightKeys,
} from '../../device/light-actions';
import {historyOf, stepHistory, historyShortcut} from './edit-history';
import {actions, library, diffBoard} from './key-profiles';
import {ProfilePicker} from './profile-picker';
import {ProfileHub} from './profile-hub';
import type {RequestProfile} from '../../library/profile-hub';
import {available} from '../../device/capabilities';
import {keyRisks, macroIndex, bindingError} from '../../device/key-safety';
import {macroStatus, unreadableMacro} from '../../device/macro-journal';
import {getCapabilities, prepareFeatures} from 'src/store/features';
import {KeyWarnings} from './key-warnings';
import {getExpressions, getMacroCount} from 'src/store/macrosSlice';
import {LineIcon, useRules} from './desktop-settings';
import React, {useState} from 'react';
import {createPortal} from 'react-dom';
import {StudioPage} from './studio-pages';
import {useTranslation} from 'react-i18next';
import {FontAwesomeIcon as Icon} from '@fortawesome/react-fontawesome';
import {
  faKeyboard,
  faLightbulb,
  faCode,
  faBoxArchive,
  faGear,
  faStethoscope,
  faSun,
  faMoon,
  faPalette,
  faRotateLeft,
  faMagnifyingGlass,
  faSliders,
  faLayerGroup,
} from '@fortawesome/free-solid-svg-icons';
import {useAppDispatch, useAppSelector} from 'src/store/hooks';
import {
  getDeviceGeneration,
  getSelectedConnectedDevice,
} from 'src/store/devicesSlice';
import {getInvalidProtocolDeviceWarning} from 'src/store/devicesSlice';
import {
  getSelectedDefinition,
  getBasicKeyToByte,
} from 'src/store/definitionsSlice';
import {
  getNumberOfLayers,
  getSelectedLayerIndex,
  setLayer,
  getSelectedRawLayers,
  ensureLayers,
} from 'src/store/keymapSlice';
import {getLabelForByte, getCodeForByte} from 'src/utils/key';
import {AdvancedKeyDialog} from './advanced-key-dialog';
import './studio-home.css';
import {Board} from './studio-board';
import {KeyLocator} from './key-capture';
import {usePointerDrop} from './use-pointer-drop';
import {editPhysical, macroNames, type KeySource} from './studio-edits';
import './studio-edit.css';
import './studio-design.css';
import {CloseDialog} from './close-dialog';
import type {Props as StudioContext} from './studio-context';

import {boardLayout, requiredMask, switches} from './split-layout';
interface StudioProps {
  sections: string[];
  openSection: (index: number) => void;
  preview?: boolean;
}
import {advancedStringToKeycode, decodeAdvanced} from 'src/utils/advanced-keys';
import type {Change} from '../../device/keymap';
import {commitKeys} from '../../store/commitKeys';
const categories: Record<string, string[]> = {
  常用: ['ESC', 'LCTL', 'BSPC', 'DEL', 'ENT', 'SPC', 'CAPS', 'TRNS', 'NO'],
  多媒体: ['MPLY', 'MPRV', 'MNXT', 'MUTE', 'VOLU', 'VOLD'],
  快捷键: ['C(C)', 'C(V)', 'C(X)', 'C(Z)', 'C(A)', 'C(S)', 'C(F)'],
  基础键: [
    ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890',
    ...Array.from({length: 12}, (_, i) => 'F' + (i + 1)),
    ...'TAB LSFT LALT LGUI RCTL RSFT RALT RGUI HOME END PGUP PGDN INS LEFT RGHT UP DOWN'.split(
      ' ',
    ),
  ],
};
const names: Record<string, string> = {
  ESC: 'Esc',
  LCTL: '左 Ctrl',
  BSPC: '退格',
  DEL: 'Delete',
  ENT: '回车',
  SPC: '空格',
  CAPS: '大写锁定',
  TRNS: '透明层',
  NO: '禁用',
  MPLY: '播放 / 暂停',
  MPRV: '上一曲',
  MNXT: '下一曲',
  MUTE: '静音',
  VOLU: '音量 +',
  VOLD: '音量 −',
  'C(C)': '复制',
  'C(V)': '粘贴',
  'C(X)': '剪切',
  'C(Z)': '撤销输入',
  'C(A)': '全选',
  'C(S)': '保存',
  'C(F)': '查找',
  LSFT: '左 Shift',
  LALT: '左 Alt',
  LGUI: '左 Win',
  RSFT: '右 Shift',
  RCTL: '右 Ctrl',
  RALT: '右 Alt',
  RGUI: '右 Win',
  LEFT: '←',
  RGHT: '→',
  UP: '↑',
  DOWN: '↓',
};
export function StudioHome(props: StudioProps) {
  const dev = useAppSelector(getSelectedConnectedDevice);
  const generation = useAppSelector(getDeviceGeneration);
  // Navigation belongs to this window. The keyed child still owns every
  // device-bound operation, editor, subscription and pending confirmation.
  const [page, go] = useState('键位映射');
  const settingsCategory = useState(0);
  const testPaused = useState(false);
  const bluetooth = useBluetooth();
  return (
    <Bluetooth.Provider value={bluetooth}>
      <StudioBoard
        key={`${generation}:${dev?.path}:${props.preview}`}
        {...props}
        page={page}
        go={go}
        settingsCategory={settingsCategory}
        testPaused={testPaused}
      />
    </Bluetooth.Provider>
  );
}
type BoardProps = StudioProps &
  Pick<StudioContext, 'page' | 'settingsCategory' | 'testPaused'> & {
    go: (next: string) => void;
  };
function StudioBoard({
  sections,
  openSection,
  preview,
  page: requested,
  go,
  settingsCategory,
  testPaused,
}: BoardProps) {
  const dispatch = useAppDispatch(),
    {t} = useTranslation();
  const dev = useAppSelector(getSelectedConnectedDevice),
    generation = useAppSelector(getDeviceGeneration),
    definition = useAppSelector(getSelectedDefinition);
  const labels = sections.map((s, i) =>
    i === 0
      ? '键位映射'
      : /light|灯/i.test(s)
        ? '灯光效果'
        : /macro/i.test(s)
          ? '宏管理'
          : /save/i.test(s)
            ? '配置备份'
            : t(s),
  );
  const localPage = requested === '设置' || requested === '按键测试';
  const page =
    preview || localPage || labels.includes(requested) ? requested : '键位映射';
  const waitingForDevice = preview && !localPage && page !== '键位映射';
  const [quick, requestProfile] = useState<RequestProfile>();
  const [hub, showHub] = useState(false);
  const [startTransfer, setStartTransfer] = useState(false);
  const dirty = React.useRef(false);
  const [playing, setPlaying] = useState('');
  const flushLights: StudioContext['flushLights'] = React.useRef(null);
  function switchPage(
    next: string,
    transfer = false,
    profile?: RequestProfile,
  ) {
    if (busy) return;
    if (page === next) {
      if (profile) requestProfile(profile);
      return;
    }
    const enter = () => {
      // A late light flush must not redirect a replacement session.
      if (!preview && !session.active()) return;
      if (page === '设置') settingsCategory[1](0);
      if (page === '按键测试') testPaused[1](false);
      requestProfile(profile);
      go(next);
    };
    setStartTransfer(transfer);
    // Macro drafts survive navigation. No write or recording resumes automatically.
    dirty.current = false;
    if (flushLights.current && (!playing || next === '配置备份')) {
      flushLights.current(enter);
      return;
    }
    enter();
  }
  const waiting = useAppSelector(getInvalidProtocolDeviceWarning);
  const scanFailed = useAppSelector((s) => s.devices.scanFailed);
  const unresolved = useAppSelector(
    (s) => Object.keys(s.devices.unresolvedDefinitionDevicePaths).length > 0,
  );
  const {reading} = React.useContext(Bluetooth);
  const ble = !dev && preview ? reading : null;
  const hint = ble
    ? '修改配置请使用 USB 或 2.4G'
    : scanFailed
      ? '无法检测设备，正在重试'
      : unresolved && !dev
        ? '当前协议与本地键盘定义不匹配'
        : dev
          ? '正在读取键位'
          : profileFor(waiting)?.connection === '2.4G'
            ? '已识别 2.4G 接收器，请按键唤醒键盘'
            : waiting
              ? 'USB 键盘暂未响应'
              : '请接入 USB 线或 2.4G 接收器';
  const rawLayers = useAppSelector(getSelectedRawLayers),
    layer = useAppSelector(getSelectedLayerIndex),
    count = useAppSelector(getNumberOfLayers);
  const {basicKeyToByte, byteToKey} = useAppSelector(getBasicKeyToByte);
  const prefs = React.useSyncExternalStore(
    preferences.subscribe,
    preferences.get,
  );
  const dark = prefs.theme === 'dark';
  const next = nextTheme(prefs.theme);
  const switchLabel = '切换到' + themeNames[next];
  const {geometry, printed, physical, labelFor} = React.useMemo(
    () => boardLayout(prefs.splits),
    [prefs.splits],
  );
  const [selected, setSelected] = useState(geometry[printed.indexOf('Caps')]),
    [tab, setTab] = useState('常用'),
    [query, search] = useState('');
  const selectedIndex = geometry.findIndex(
    (k) => k.row === selected.row && k.col === selected.col,
  );
  const pos =
    selectedIndex >= 0
      ? selectedIndex
      : geometry.findIndex((k) => k.bit === selected.bit && k.primary);
  const select = (i: number) => {
    mark([]);
    setSelected(geometry[i]);
  };
  const [session] = useState(() =>
    createSession(
      () =>
        !!dev &&
        !preview &&
        dispatch((_, get) => {
          const state = get();
          return (
            getDeviceGeneration(state) === generation &&
            getSelectedConnectedDevice(state)?.path === dev.path
          );
        }),
    ),
  );
  const busy = React.useSyncExternalStore(session.subscribe, session.busy);
  const [message, notify] = useState(''),
    [editing, edit] = useState(false),
    [edits, updateEdits] = React.useReducer(
      stepHistory<Change[]>,
      historyOf<Change[]>([]),
    );
  const {current: changes, past: history, future} = edits;
  const [multi, mark] = useState<number[]>([]);
  const pushChanges = (value: Change[]) => updateEdits({kind: 'push', value});
  const travel = (kind: 'undo' | 'redo') => {
    updateEdits({kind});
    notify('');
    mark([]);
  };
  const dialog = React.useRef<HTMLDialogElement>(null);
  const cellValue = (row: number, col: number) =>
    rawLayers[layer]?.isLoaded
      ? rawLayers[layer].keymap[row * cols + col]
      : undefined;
  const matrix = definition?.matrix,
    cols = matrix?.cols ?? 0;
  const {row, col} = geometry[pos],
    original = cellValue(row, col);
  const id = `${layer}:${row}:${col}`,
    pending = changes.find((c) => c.id === id),
    value = pending?.to ?? original;
  const macroCount = useAppSelector(getMacroCount);
  const peer = dev && transferPair(dev.vendorProductId, dev.protocol, matrix);
  const layouts = library(
    dev?.vendorProductId ?? 0,
    dev?.protocol ?? 0,
    count,
    cols * (matrix?.rows ?? 0),
  );
  const loaded =
    !!cols &&
    count > 0 &&
    rawLayers.length === count &&
    rawLayers.every(
      (l) => l.isLoaded && l.keymap.length === cols * matrix!.rows,
    );
  const layerReady = !!rawLayers[layer]?.isLoaded;
  async function prepareLayers(only?: number) {
    if (!session.active()) return false;
    if (loaded || (only !== undefined && rawLayers[only]?.isLoaded))
      return true;
    const release = session.begin('read');
    if (!release) return false;
    try {
      notify('正在读取键位…');
      await dispatch(ensureLayers(session.active, only));
      if (!session.active()) return false;
      notify('');
      return true;
    } catch (e) {
      if (session.active()) notify(e instanceof Error ? e.message : '读取失败');
      return false;
    } finally {
      release();
    }
  }
  function capture(includeChanges = false) {
    if (!loaded) throw Error('键位尚未读完');
    const data = rawLayers.map((l) => l.keymap.slice());
    if (includeChanges)
      for (const c of changes) data[c.layer][c.row * cols + c.col] = c.to;
    return data;
  }
  const caps = useAppSelector(getCapabilities);
  const expressions = useAppSelector(getExpressions);
  const journal = React.useMemo(
    () => macroStatus(dev),
    [dev, busy, prefs, page],
  );
  const pendingMacro = journal !== 'clear';
  const macroNotice =
    journal === 'unavailable'
      ? unreadableMacro
      : '请先在宏管理中核对未确认的写入';
  const macroReady = caps.macros === 'supported' && !pendingMacro;
  const readSlots = () => {
    if (
      !available(caps.macros) ||
      macroReady ||
      pendingMacro ||
      busy ||
      preview
    )
      return;
    notify('');
    void dispatch(prepareFeatures(session, 'macros')).catch((e) => {
      if (session.active()) notify(e.message);
    });
  };
  async function review(next: Change[]) {
    if (!loaded && !(await prepareLayers())) return;
    if (next.some((c) => macroIndex(c.to, basicKeyToByte) !== undefined))
      readSlots();
    dialog.current?.showModal();
  }
  const warnings = React.useMemo(
    () =>
      loaded
        ? keyRisks(
            rawLayers.map((l) => l.keymap),
            changes,
            geometry,
            cols,
            basicKeyToByte,
            macroReady ? expressions : undefined,
          )
        : [],
    [
      rawLayers,
      changes,
      geometry,
      cols,
      basicKeyToByte,
      macroReady,
      expressions,
      loaded,
    ],
  );
  function loadLayout(data: number[][], showReview = false, mask?: number) {
    const next = diffBoard(capture(), data);
    if (mask !== undefined) preferences.set('splits', mask);
    mark([]);
    if (next.length || changes.length) pushChanges(next);
    notify('');
    if (showReview && next.length) review(next);
    return next.length;
  }
  const vendor = definition?.customKeycodes;
  const lightKeys = supportsLightKeys(dev) && basicKeyToByte.RGB_TOG === 0x7820;
  const factory =
    vendor?.length === 16 &&
    dev?.protocol === 11 &&
    basicKeyToByte._QK_KB === 0x7f00
      ? actions.map(([name, short], i) => ({
          group: 'Crush 80',
          key: vendor[i].name,
          code: 'CUSTOM(' + i + ')',
          n: 0x7f00 + i,
          name,
          short,
        }))
      : [];
  const namesBySlot = React.useMemo(
    () => (dev ? macroNames(dev.vendorProductId, dev.protocol).read() : []),
    [dev, page],
  );
  const slots = Array.from({length: macroReady ? macroCount : 0}, (_, i) => ({
    group: '宏',
    key: 'MACRO(' + i + ')',
    code: 'M' + i,
    n: basicKeyToByte._QK_MACRO + i,
    name: 'M' + i + (namesBySlot[i] ? ' · ' + namesBySlot[i] : ''),
  }));
  const english = prefs.language === 'en';
  const label = (n: number, size = 700) => {
    const light = lightKeys && mainLight(n);
    if (light)
      return size < 500 ? light.short : english ? light.en : light.name;
    const special = factory[n - 0x7f00];
    if (special)
      return size < 500 ? special.short : english ? special.key : special.name;
    const slot = slots[n - basicKeyToByte._QK_MACRO];
    if (slot) return size < 500 ? slot.code : slot.name;
    if (size < 500 && n > 255) {
      const binding = decodeAdvanced(n, basicKeyToByte, byteToKey);
      if (binding?.action === 'combo') {
        const prefix = ['C', 'S', 'A', 'W']
          .filter((_, i) => binding.mask & (1 << i))
          .join('');
        return prefix + '+' + binding.main!.replace(/^KC_/, '').slice(0, 4);
      }
      if (binding && ['MT', 'LT', 'LM', 'OSM'].includes(binding.action))
        return (
          binding.action +
          (binding.main
            ? '·' + binding.main.replace(/^KC_/, '').slice(0, 3)
            : '')
        );
    }
    return (
      getLabelForByte(n, size, basicKeyToByte, byteToKey) ||
      getCodeForByte(n, basicKeyToByte, byteToKey) ||
      `0x${n.toString(16)}`
    );
  };
  const choices = Object.entries(categories)
    .flatMap(([group, codes]) =>
      codes.map((code) => {
        const combo = code.startsWith('C('),
          key = combo ? `LCTL(KC_${code[2]})` : `KC_${code}`,
          n = combo
            ? advancedStringToKeycode(key, basicKeyToByte)
            : basicKeyToByte[key];
        return {group, code, key, n, name: names[code] || code};
      }),
    )
    .filter(
      (c) => Number.isInteger(c.n) && (!c.code.startsWith('C(') || c.n > 0),
    );
  const order = [13, 5, 15, 6, 4, 0, 1, 2, 3, 7, 8, 9, 10, 11, 12, 14];
  if (lightKeys) choices.push(...mainLights);
  if (factory.length) choices.push(...order.map((i) => factory[i]));
  choices.push(...slots);
  const groups = [
    ...Object.keys(categories),
    ...(lightKeys ? ['灯光'] : []),
    ...(factory.length ? ['Crush 80'] : []),
    ...(available(caps.macros) ? ['宏'] : []),
  ];
  const q = query
      .toLowerCase()
      .trim()
      .replace(/^0x(?=[a-f0-9])/, ''),
    results = choices.filter((c) => {
      const alsoLight = lightKeys && isZoneLight(c.n);
      return q
        ? `${c.name} ${c.key} ${c.code} ${c.n.toString(16)} ${label(c.n)} ${c.group} ${alsoLight ? '灯光' : ''}`
            .toLowerCase()
            .includes(q)
        : c.group === tab || (tab === '灯光' && alsoLight);
    });
  const showMacroStatus =
    available(caps.macros) &&
    !macroReady &&
    (!q ? tab === '宏' : /^(m\d+|macro|宏)/i.test(q));
  function stage(to: number) {
    if (
      preview ||
      busy ||
      original === undefined ||
      !Number.isInteger(to) ||
      to < 0 ||
      to > 65535
    )
      return;
    const targets = multi.length ? multi : [pos];
    editLayer(
      {paste: targets.map(() => to)},
      targets.map((i) => positions[i]),
      true,
    );
  }
  const invalid = changes
    .map((c) =>
      bindingError(c.to, basicKeyToByte, {
        layers: count,
        custom: vendor?.length ?? 0,
        macros: macroReady ? macroCount : undefined,
      }),
    )
    .find(Boolean);
  async function apply() {
    if (invalid) return;
    if (!loaded || !changes.length) return;
    const release = session.begin('keymap');
    if (!release) return;
    let completed = 0;
    try {
      try {
        const before = capture();
        layouts.remember(before, prefs.splits);
        layouts.save('改键前', before, true, prefs.splits);
      } catch {
        notify('无法确认改键备份，未写入键盘。请检查本地存储后重试');
        return;
      }
      updateEdits({kind: 'reset', value: changes});
      await dispatch(
        commitKeys(session, changes, () => {
          completed++;
          updateEdits({kind: 'reset', value: changes.slice(completed)});
        }),
      );
      notify(`已写入并核对 ${completed} 处键位`);
    } catch (e) {
      notify(
        `已核对 ${completed} 处，剩余修改未确认。${e instanceof Error ? e.message : '请检查连接'}`,
      );
    } finally {
      release();
      dialog.current?.close();
    }
  }
  React.useEffect(() => {
    desktop?.activity(!!playing, busy);
  }, [playing, busy]);
  React.useEffect(() => () => desktop?.activity(false, false), []);
  const [held, hold] = useState(() =>
    !preview ? drafts.keys.get(dev) : undefined,
  );
  const [locating, locate] = useState(false);
  const [clipboard, copyLayer] = useState<{
    layer: number;
    values: number[];
    positions: number[];
  }>();
  const positions = geometry.map((k) => k.row * cols + k.col);
  const editable =
    layerReady && !held && !preview && !busy && page === '键位映射' && !editing;
  React.useEffect(() => {
    if (!editable) locate(false);
  }, [editable]);
  function toggleSplit(bit: number) {
    if (!editable || locating || !session.active()) return;
    const mask = prefs.splits ^ bit;
    select(geometry.findIndex((k) => k.bit === bit && k.primary));

    preferences.set('splits', mask);
  }
  function currentLayer() {
    const values = rawLayers[layer].keymap.slice();
    for (const c of changes)
      if (c.layer === layer) values[c.row * cols + c.col] = c.to;
    return values;
  }
  function editLayer(
    operation: Parameters<typeof editPhysical>[2],
    addresses = positions,
    fromDialog = false,
  ) {
    if (
      (!editable &&
        !(fromDialog && editing && !held && layerReady && !preview && !busy)) ||
      !session.active()
    )
      return;
    try {
      const before = currentLayer(),
        after = editPhysical(before, addresses, operation);
      if (after.every((v, i) => v === before[i])) {
        notify('键位没有变化');
        return;
      }
      const local = diffBoard([rawLayers[layer].keymap], [after]);
      pushChanges([
        ...changes.filter((c) => c.layer !== layer),
        ...local.map((c) => ({
          ...c,
          layer,
          id: [layer, c.row, c.col].join(':'),
        })),
      ]);
      notify('');
    } catch (e) {
      notify((e as Error).message);
    }
  }
  React.useEffect(() => {
    if (!editable || locating) return;
    const key = (event: KeyboardEvent) => {
      if (
        document.querySelector('dialog[open]') ||
        (event.target instanceof Element &&
          event.target.closest('input,textarea,select,[contenteditable]'))
      )
        return;
      const command = historyShortcut(event);
      if (!command) return;
      event.preventDefault();
      travel(command);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [editable, locating]);
  React.useLayoutEffect(() => mark([]), [layer, prefs.splits, page]);
  const drag = usePointerDrop<KeySource>(
    '.keyboard .c80-board button:enabled',
    editable && !locating,
    (from, target, copy) => {
      editLayer({from, target, copy});
      select(target);
    },
  );
  const comparison =
    held && loaded ? compareDraft(held, rawLayers, matrix!.rows, cols) : null;
  React.useLayoutEffect(() => {
    if (!held && dev && matrix && layerReady && session.active()) {
      drafts.keys.put(
        dev,
        changes.length
          ? {rows: matrix.rows, cols, layers: count, changes}
          : undefined,
      );
    }
  }, [dev, held, changes, layerReady, count, cols, matrix, session]);
  React.useEffect(() => {
    if (!held || loaded || preview || page !== '键位映射') return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void prepareLayers();
    });
    return () => {
      cancelled = true;
    };
  }, [held, preview, loaded, page]);
  function resumeKeys() {
    if (!comparison || !session.active() || busy) return;
    const {conflicts, edits} = comparison;
    if (
      conflicts.length &&
      !window.confirm(
        '以下键位在断开期间发生了变化，请确认是原键盘。\n' +
          conflicts.join('、') +
          '\n要按当前键位重新生成待审核的更改吗？',
      )
    )
      return;
    hold(undefined);
    updateEdits({kind: 'reset', value: edits});
    if (edits.length) review(edits);
    else notify('键盘已与草稿一致');
  }
  const blockedProfile = () =>
    !!(held || changes.length || dirty.current || drafts.macro.get(dev));
  const openHub = () => {
    if (
      !document.querySelector('dialog[open]') &&
      layerReady &&
      !preview &&
      !busy
    )
      showHub(true);
  };
  const latestHub = React.useRef(openHub);
  latestHub.current = openHub;
  React.useEffect(() => desktop?.onProfiles?.(() => latestHub.current()), []);
  const ruleStatus = useRules(
    hub ||
      locating ||
      busy ||
      editing ||
      preview ||
      page === '按键测试' ||
      page === '配置备份' ||
      !!playing ||
      (page === '灯光效果' && !!flushLights.current) ||
      !!held ||
      !!changes.length ||
      dirty.current,
    session,
    () => !!flushLights.current || dirty.current,
  );
  React.useEffect(() => {
    if (!prefs.unavailable && !prefs.unsaved)
      void desktop?.set('dark', dark).catch(() => {});
  }, [dark, prefs.unavailable, prefs.unsaved]);
  const connectionHint = preview ? (
    <footer className="surface hint">
      <Icon icon={faKeyboard} /> {hint}
      {(drafts.keys.any() || drafts.macro.any()) && (
        <span className="draftMark">草稿已暂存</span>
      )}
      {ble ? (
        <button
          onClick={() => {
            settingsCategory[1](1);
            switchPage('设置');
          }}
        >
          设备信息
        </button>
      ) : (
        <button onClick={() => window.dispatchEvent(new Event('kp-retry'))}>
          重试
        </button>
      )}
    </footer>
  ) : null;
  return createPortal(
    <div className={'c80' + (dark ? ' dark' : '')} data-theme={prefs.theme}>
      {desktop && !window.pulseHid && (
        <div className="kpBar">
          KeyPulse　·　键脉
          <button
            type="button"
            title="收起到系统托盘，单击托盘图标恢复"
            onClick={async () => {
              const hidden = await desktop?.hideToTray().catch(() => false);
              if (!hidden) window.alert('无法创建托盘图标，窗口已保留。');
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3v11m-4-4 4 4 4-4M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
            </svg>
            收起到托盘
          </button>
        </div>
      )}
      <div className="studio-shell">
        {desktop?.onClose && <CloseDialog flushLights={flushLights} />}
        <aside aria-label="主导航">
          <div className="brand">
            <img width="30" height="30" src="/keypulse.svg" alt="" />
            KeyPulse
          </div>
          {sections.map((s, i) => {
            const kind = labels[i];
            return (
              <button
                disabled={busy || (!!preview && i !== 0)}
                key={s}
                aria-current={page === kind ? 'page' : undefined}
                className={page === kind ? 'on' : ''}
                onClick={() =>
                  ['键位映射', '灯光效果', '宏管理', '配置备份'].includes(kind)
                    ? switchPage(kind)
                    : openSection(i)
                }
              >
                <LineIcon name={kind} />
                {kind}
                {kind === '宏管理' &&
                  drafts.macro.get(dev) &&
                  page !== kind && (
                    <i className="draftDot" title="有未保存的宏草稿" />
                  )}
              </button>
            );
          })}
          <button
            disabled={busy}
            aria-current={page === '按键测试' ? 'page' : undefined}
            className={page === '按键测试' ? 'on' : ''}
            onClick={() => switchPage('按键测试')}
          >
            <LineIcon name="按键测试" />
            按键测试
          </button>
          <button
            aria-current={page === '设置' ? 'page' : undefined}
            className={'bottom ' + (page === '设置' ? 'on' : '')}
            disabled={busy}
            onClick={() => switchPage('设置')}
          >
            <LineIcon name="设置" />
            设置
          </button>
        </aside>
        <main>
          <header>
            <h1>{page}</h1>
            {playing && page !== '灯光效果' && (
              <button
                className="playingLight"
                disabled={busy}
                title="停止动态灯效"
                onClick={() => flushLights.current?.(() => {})}
              >
                ■　{playing}
              </button>
            )}
            {ruleStatus && <small>{ruleStatus}</small>}
            {(prefs.unavailable || prefs.unsaved) && (
              <button
                className="storageRetry"
                disabled={busy}
                onClick={() => {
                  preferences.refresh();
                  window.dispatchEvent(new Event('kp-library'));
                }}
              >
                {prefs.unavailable ? '存储不可用' : '偏好未保存'} · 重试
              </button>
            )}
            {dev && layerReady && !preview && (
              <ProfileHub
                id={dev.vendorProductId}
                protocol={dev.protocol}
                count={count}
                size={cols * matrix!.rows}
                disabled={busy}
                blocked={blockedProfile}
                open={hub}
                close={showHub}
                preview={(item) => switchPage('配置备份', false, item)}
                manage={() => switchPage('配置备份')}
              />
            )}
            <div className="deviceIdentity">
              <strong className="crumb">Crush 80</strong>
              <span
                className={
                  'c80-status' +
                  (!ble && (preview || scanFailed) ? ' wait' : '')
                }
                role="status"
              >
                <i />
                {ble
                  ? bluetoothLabel(ble)
                  : scanFailed
                    ? '检测失败，正在重试'
                    : preview
                      ? dev
                        ? '正在读取键位'
                        : waiting
                          ? profileFor(waiting)?.connection === '2.4G'
                            ? '接收器在线 · 等待键盘'
                            : 'USB · 等待响应'
                          : '正在自动检测'
                      : (profileFor(dev)?.connection ?? '未连接')}
              </span>
            </div>
            <button
              className="end theme"
              aria-label={switchLabel}
              title={switchLabel}
              onClick={() => preferences.set('theme', next)}
            >
              <Icon
                icon={
                  next === 'light'
                    ? faSun
                    : next === 'dark'
                      ? faMoon
                      : faPalette
                }
              />
            </button>
          </header>
          {waitingForDevice ? (
            connectionHint
          ) : (
            <StudioPage
              settingsCategory={settingsCategory}
              testPaused={testPaused}
              hubOpen={hub}
              quick={quick}
              consumed={() => requestProfile(undefined)}
              showProfiles={openHub}
              openMapping={(slot, i, l) => {
                if (busy || held || dirty.current) return;
                if (i !== undefined) {
                  const cap = switches.geometry[i];
                  if (!cap) return;
                  preferences.set('splits', prefs.splits | requiredMask([cap]));
                  mark([]);
                  setSelected(cap);
                }
                if (l !== undefined) dispatch(setLayer(l));
                setTab('宏');
                search('MACRO(' + slot + ')');
                switchPage('键位映射');
              }}
              setPlaying={setPlaying}
              page={page}
              startTransfer={startTransfer}
              geometry={geometry}
              printed={printed}
              session={session}
              busy={busy}
              dirty={dirty}
              flushLights={flushLights}
              staged={held?.changes.length ?? changes.length}
            />
          )}
          {page !== '键位映射' ? null : (
            <>
              <section className="surface keyboard">
                <div className="row">
                  <b className="layerLabel">
                    <Icon icon={faLayerGroup} /> 键盘层
                  </b>
                  <nav className="c80-tools">
                    {!preview &&
                      Array.from({length: count}, (_, l) => (
                        <button
                          key={l}
                          disabled={busy}
                          aria-pressed={l === layer}
                          className={
                            (l === layer ? 'on ' : '') +
                            (changes.some((c) => c.layer === l) ? 'dirty' : '')
                          }
                          onClick={async () => {
                            if (await prepareLayers(l)) dispatch(setLayer(l));
                          }}
                        >
                          L{l}
                        </button>
                      ))}
                  </nav>
                  {!preview && (
                    <div
                      className="layerActions"
                      title="键帽互拖交换，按住 Ctrl 拖动可复制"
                    >
                      <button disabled={!editable} onClick={() => locate(true)}>
                        定位按键
                      </button>
                      <button
                        disabled={!editable}
                        onClick={() => {
                          const data = currentLayer();
                          copyLayer({
                            layer,
                            positions,
                            values: positions.map((i) => data[i]),
                          });
                          notify('已复制 L' + layer);
                        }}
                      >
                        复制本层
                      </button>
                      {clipboard && (
                        <button
                          disabled={!editable}
                          onClick={() =>
                            editLayer(
                              {paste: clipboard.values},
                              clipboard.positions,
                            )
                          }
                        >
                          粘贴 L{clipboard.layer}
                        </button>
                      )}
                    </div>
                  )}
                  {editable && locating && (
                    <KeyLocator
                      positions={positions}
                      finish={(i, error) => {
                        locate(false);
                        if (i !== undefined) select(i);
                        notify(error || '');
                      }}
                    />
                  )}
                  {!preview && (
                    <ProfilePicker
                      db={layouts}
                      splits={prefs.splits}
                      transfer={
                        peer
                          ? {
                              from: peer.from,
                              open: () => switchPage('配置备份', true),
                            }
                          : undefined
                      }
                      current={() => capture(true)}
                      load={loadLayout}
                      layer={layer}
                      position={row * cols + col}
                      keyName={physical(pos)}
                      staged={!!changes.length}
                      prepare={prepareLayers}
                      disabled={busy || !layerReady || !!held}
                    />
                  )}
                  {preview && <small className="end">配列预览</small>}
                </div>
                <Board
                  p={{geometry, printed}}
                  mapping={(i) => {
                    const {row, col, w, bit} = geometry[i];
                    const change = changes.find(
                      (c) => c.id === `${layer}:${row}:${col}`,
                    );
                    const n = change?.to ?? cellValue(row, col);
                    const canSplit = !!bit && editable && !locating;
                    const text = preview
                      ? printed[i]
                      : n === undefined
                        ? '—'
                        : n === 1
                          ? '▽'
                          : n === 0
                            ? '禁用'
                            : label(n, w * 100);
                    return {
                      legend: text,
                      title:
                        physical(i) +
                        ' · ' +
                        (preview || n === undefined
                          ? '未读取'
                          : label(n) +
                            (canSplit
                              ? bit & prefs.splits
                                ? ' · 右键合并'
                                : ' · 右键分键'
                              : '') +
                            ' · Ctrl 单击多选，拖动交换，Ctrl 拖动复制'),
                      'aria-pressed':
                        !preview &&
                        (multi.length ? multi.includes(i) : pos === i),
                      disabled: busy || preview || n === undefined,
                      className:
                        (change ? 'dirty ' : '') +
                        (text.length > 5 ? 'long' : ''),
                      onPointerDown: drag({key: i}),
                      onContextMenu: (event) => {
                        event.preventDefault();
                        if (canSplit && !(event.buttons & 1)) toggleSplit(bit);
                      },
                      'aria-keyshortcuts': canSplit ? 'Shift+Enter' : undefined,
                      onKeyDown: (event) => {
                        if (
                          canSplit &&
                          event.shiftKey &&
                          event.key === 'Enter'
                        ) {
                          event.preventDefault();
                          if (!event.repeat) toggleSplit(bit);
                        }
                      },
                      onClick: (event) => {
                        if (!event.ctrlKey || !editable) return select(i);
                        const current = multi.length ? multi : [pos];
                        const next = current.includes(i)
                          ? current.filter((v) => v !== i)
                          : [...current, i];
                        setSelected(geometry[next[next.length - 1] ?? i]);
                        mark(next.length > 1 ? next : []);
                      },
                    };
                  }}
                />
              </section>
              {preview ? (
                connectionHint
              ) : held ? (
                <footer className="surface row draftPrompt" role="status">
                  <div>
                    <h2>有 {held.changes.length} 处改键草稿</h2>
                    {comparison ? (
                      <span>
                        请确认已连接原键盘 · {comparison.edits.length} 处待核对
                        {comparison.applied > 0 &&
                          ' · ' + comparison.applied + ' 处已一致'}
                        {comparison.conflicts.length > 0 &&
                          ' · ' + comparison.conflicts.length + ' 处冲突'}
                      </span>
                    ) : (
                      <span>
                        {loaded
                          ? '键盘布局不一致，已保留草稿'
                          : message || '正在核对键位…'}
                      </span>
                    )}
                  </div>
                  <button
                    className="end"
                    disabled={busy}
                    onClick={() => {
                      if (confirm('放弃这份未应用的改键草稿？'))
                        hold(undefined);
                    }}
                  >
                    放弃草稿
                  </button>
                  <button
                    className="primary"
                    data-resume="keys"
                    disabled={busy || (loaded && !comparison)}
                    onClick={() =>
                      loaded ? resumeKeys() : void prepareLayers()
                    }
                  >
                    {comparison && !comparison.edits.length
                      ? '确认一致'
                      : '核对更改'}
                  </button>
                </footer>
              ) : (
                <footer className="surface">
                  <div className="edit">
                    <div className="selection">
                      <h2>
                        {multi.length
                          ? '已选 ' + multi.length + ' 键'
                          : physical(pos) === 'Caps'
                            ? 'Caps Lock'
                            : physical(pos)}
                      </h2>
                      <div className="caption">
                        {multi.length
                          ? '批量改键'
                          : original === undefined
                            ? '未读取'
                            : pending
                              ? `${label(original)} → ${label(pending.to)}`
                              : `当前功能 · ${label(original)}`}
                      </div>
                    </div>
                    <div>
                      <div className="tabs">
                        {groups.map((c) => (
                          <button
                            key={c}
                            className={!q && tab === c ? 'on' : ''}
                            onClick={() => {
                              if (c === '宏') readSlots();
                              setTab(c);
                              search('');
                            }}
                          >
                            {c}
                          </button>
                        ))}
                        <label className="end">
                          <Icon icon={faMagnifyingGlass} />
                          <input
                            type="search"
                            placeholder="搜索键名或功能"
                            value={query}
                            onChange={(e) => {
                              const v = e.target.value;
                              search(v);
                              if (
                                /^(m\d+|macro|宏)/i.test(v.trim()) &&
                                caps.macros === 'unverified'
                              )
                                readSlots();
                            }}
                          />
                        </label>
                      </div>
                      <div className="choices" key={tab + query}>
                        {showMacroStatus &&
                          (pendingMacro ? (
                            <span>{macroNotice}</span>
                          ) : (
                            <button disabled={busy} onClick={readSlots}>
                              {caps.macros === 'loading'
                                ? '正在读取宏区…'
                                : '重新读取宏区'}
                            </button>
                          ))}
                        {results.map((c) => (
                          <button
                            key={c.code}
                            disabled={busy || original === undefined}
                            title={
                              c.name +
                              ' · ' +
                              c.key +
                              ' · 0x' +
                              c.n.toString(16).toUpperCase()
                            }
                            className={
                              (c.group === 'Crush 80' ? 'vendorChoice ' : '') +
                              (c.n === value ? 'on' : '')
                            }
                            onPointerDown={drag({code: c.n})}
                            onClick={() => stage(c.n)}
                          >
                            {english ? label(c.n) : c.name}
                          </button>
                        ))}
                        {!results.length && !showMacroStatus && (
                          <small>无匹配项</small>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="row foot">
                    <button
                      disabled={busy || original === undefined}
                      className="openBinding"
                      onClick={() => edit(true)}
                    >
                      <Icon icon={faSliders} />
                      高级改键
                    </button>
                    <small role="status">
                      {message ||
                        (changes.length ? `${changes.length} 处待应用` : '')}
                    </small>
                    <button
                      className="end undo"
                      disabled={!history.length || busy}
                      title="撤销 Ctrl+Z"
                      onClick={() => travel('undo')}
                    >
                      <Icon icon={faRotateLeft} /> 撤销
                    </button>
                    <button
                      className="redo"
                      title="重做 Ctrl+Y"
                      disabled={!future.length || busy}
                      onClick={() => travel('redo')}
                    >
                      重做
                    </button>
                    <button
                      className="primary review"
                      disabled={!changes.length || busy}
                      onClick={() => review(changes)}
                    >
                      查看更改{changes.length ? ` (${changes.length})` : ''}
                    </button>
                  </div>
                </footer>
              )}
            </>
          )}
        </main>
        <dialog
          ref={dialog}
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
        >
          <h2>确认键位更改</h2>
          {!!(requiredMask(changes) & ~prefs.splits) && (
            <button
              disabled={busy}
              onClick={() => {
                preferences.set('splits', prefs.splits | requiredMask(changes));
                dialog.current?.close();
              }}
            >
              包含已合并的轴位 · 展开查看
            </button>
          )}
          <KeyWarnings items={invalid ? [invalid, ...warnings] : warnings} />
          <div className="reviewList">
            {changes.map((c) => (
              <div className="row" key={c.id}>
                <b>
                  L{c.layer} · {labelFor(c) ?? c.name}
                </b>
                <span className="end">
                  {label(c.from)} → {label(c.to)}
                </span>
              </div>
            ))}
          </div>
          <div className="row">
            <button disabled={busy} onClick={() => dialog.current?.close()}>
              返回编辑
            </button>
            <button
              className="primary end"
              disabled={busy || !loaded || !!invalid || !changes.length}
              onClick={apply}
            >
              {busy
                ? caps.macros === 'loading'
                  ? '正在核对宏…'
                  : '正在写入…'
                : '应用到键盘'}
            </button>
          </div>
        </dialog>
        {editing && !preview && value !== undefined && (
          <AdvancedKeyDialog
            key={id}
            current={value}
            position={
              multi.length
                ? '批量改键 · ' + multi.length + ' 键'
                : `L${layer} · ${physical(pos)}`
            }
            keys={basicKeyToByte}
            reverse={byteToKey}
            limits={{
              layers: count,
              custom: vendor?.length ?? 0,
              macros: macroReady ? macroCount : undefined,
            }}
            busy={busy}
            custom={factory.map((item) => item.name)}
            lightKeys={lightKeys}
            macroStatus={
              pendingMacro
                ? macroNotice
                : !available(caps.macros)
                  ? '当前设备不支持宏'
                  : caps.macros === 'loading'
                    ? '正在读取宏槽位…'
                    : caps.macros === 'failed'
                      ? '宏槽位读取失败'
                      : '宏槽位尚未读取'
            }
            readSlots={
              !pendingMacro && available(caps.macros) ? readSlots : undefined
            }
            onExit={() => edit(false)}
            onConfirm={(n) => {
              stage(n);
              edit(false);
            }}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}
