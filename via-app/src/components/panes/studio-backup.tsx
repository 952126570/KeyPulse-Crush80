import {
  transferPair,
  restoreRoute,
  transferWarnings,
} from '../../device/transfer';
import {
  switches,
  switchIndex,
  requiredMask,
  visibleMask,
  boardLayout,
  validMask,
} from './split-layout';
import {TransferPicker} from './transfer-picker';
import {SnapshotShelf} from './snapshot-shelf';
import {drafts} from '../../device/drafts';
import {library} from './key-profiles';
import {contentKey} from '../../library/profile-hub';
import {desktop} from '../../platform/desktop';
import {
  backupValues,
  getCapabilities,
  verifyRestoreSource,
} from 'src/store/features';
import {bindingError, keyRisks} from '../../device/key-safety';
import {mainLight, supportsLightKeys} from '../../device/light-actions';
import {RestoreReview} from './restore-review';
import {
  executeRestore,
  progressText,
  type RestorePlan,
  type RestoreSelection,
} from '../../device/restore';
import {MacroCapacityError} from '../../device/macro-plan';
import {macroStatus, unreadableMacro} from '../../device/macro-journal';
import {snapshots} from './snapshots';
import {lighting, valid, writeScene} from './scenes';
import React, {useState} from 'react';
import {useAppSelector} from 'src/store/hooks';
import {getSelectedKeyboardAPI} from 'src/store/devicesSlice';
import {
  getSelectedDefinition,
  getBasicKeyToByte,
} from 'src/store/definitionsSlice';
import {getSelectedRawLayers} from 'src/store/keymapSlice';
import {
  getSelectedCustomMenuData,
  getCustomCommands,
  updateV3MenuData,
} from 'src/store/menusSlice';
import {getExpressions, saveMacros} from 'src/store/macrosSlice';
import {parseSnapshotKey} from 'src/utils/advanced-keys';
import {getCodeForByte} from 'src/utils/key';
import type {Change} from '../../device/keymap';
import {commitKeys} from '../../store/commitKeys';
import {Props, useAction, effects} from './studio-context';
import {useMacroCheck} from './use-macro-check';
export function Backup(p: Props & {reload: () => void}) {
  const [showTransfer, toggleTransfer] = useState(!!p.startTransfer);
  const [saving, setSaving] = useState(false);
  const [verified, setVerified] = useState<Date | null>(() => new Date());
  const commands = useAppSelector(getCustomCommands);
  const lights = lighting(useAppSelector(getSelectedCustomMenuData), commands);
  const {dev, active, dispatch, run, message, say} = useAction(p, 'restore'),
    api = useAppSelector(getSelectedKeyboardAPI),
    layers = useAppSelector(getSelectedRawLayers),
    def = useAppSelector(getSelectedDefinition),
    macros = useAppSelector(getExpressions),
    {basicKeyToByte, byteToKey} = useAppSelector(getBasicKeyToByte),
    caps = useAppSelector(getCapabilities),
    supported = caps.macros === 'supported';
  const check = useMacroCheck();
  const pair = React.useMemo(
    () =>
      dev
        ? transferPair(dev.vendorProductId, dev.protocol, def?.matrix)
        : undefined,
    [dev, def],
  );
  const [plan, prepare] = useState<(RestorePlan & {id: number}) | null>(null);
  const request = React.useRef(0);
  const keepDialog = React.useRef<HTMLDialogElement>(null);
  React.useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const db = snapshots(dev?.vendorProductId ?? 0);
  const [initial] = useState(() => db.inspectRecovery());
  const [point, setPoint] = useState(initial.record);
  React.useEffect(() => {
    const item = p.quick;
    if (!item || !dev || !api || !def || p.busy) return;
    p.consumed();
    if (!complete || p.staged || drafts.macro.get(dev)) {
      say('请先处理草稿并重新读取设备');
      return;
    }
    try {
      if (!item.current()) throw Error('来源已变化，请重新选择方案');
      if (item.kind === 'snapshot') {
        inspect(item.raw, item.name, item.current);
        return;
      }
      const data = JSON.parse(snapshot(true));
      delete data.macros;
      if (item.kind === 'layout') {
        delete data.lighting;
        data.splits = item.splits;
        const width = def.matrix.cols;
        data.layers.forEach((layer: string[], l: number) => {
          for (const {row, col} of switches.geometry) {
            const i = row * width + col;
            layer[i] = getCodeForByte(
              item.layout[l][i],
              basicKeyToByte,
              byteToKey,
            );
          }
        });
      } else data.lighting = item.lighting;
      inspect(JSON.stringify(data), item.name, item.current);
    } catch (e) {
      say(e instanceof Error ? e.message : '无法打开方案');
    }
  }, [p.quick, p.busy]);
  if (!dev || !api || !def) return null;
  const cols = def.matrix.cols;
  const complete =
    !!verified &&
    (supported || caps.macros === 'unsupported') &&
    (caps.lighting === 'unsupported' ||
      (caps.lighting === 'supported' && valid(lights))) &&
    layers.length > 0 &&
    layers.every(
      (l) => l.isLoaded && l.keymap.length === cols * def.matrix.rows,
    ) &&
    macroStatus(dev) === 'clear' &&
    !p.flushLights.current;
  const snapshot = (local = false) => {
    if (
      !complete ||
      !active() ||
      macroStatus(dev) !== 'clear' ||
      p.flushLights.current
    )
      throw Error('配置未完整读取，请重新读取');
    return JSON.stringify({
      schemaVersion: 1,
      ...(local
        ? {snapshotProtocol: dev.protocol, splits: visibleMask(p.geometry)}
        : {}),
      name: 'Crush 80',
      vendorProductId: dev.vendorProductId,
      layers: layers.map((l) =>
        l.keymap.map((n) => getCodeForByte(n, basicKeyToByte, byteToKey)),
      ),
      macros: supported ? macros : undefined,
      lighting: valid(lights) ? lights : undefined,
      encoders: [],
      created: new Date().toISOString(),
    });
  };
  let liveKey = '';
  if (complete && !p.busy) {
    try {
      liveKey = contentKey(snapshot());
    } catch {
      /* The active session may have changed. */
    }
  }
  async function exportFile(data: string) {
    setSaving(true);
    try {
      if (desktop?.saveExport) {
        say(
          (await desktop.saveExport('layout', data))
            ? 'VIA 文件已保存'
            : '已取消导出',
        );
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(
        new Blob([data], {type: 'application/json'}),
      );
      a.download = 'Crush80-' + Date.now() + '.layout.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (error) {
      say(typeof error === 'string' ? error : '导出失败，请检查文件位置');
    } finally {
      setSaving(false);
    }
  }
  function inspect(raw: string, name: string, sourceCurrent?: () => boolean) {
    const id = ++request.current;
    prepare(null);
    try {
      if (sourceCurrent && !sourceCurrent())
        throw Error('来源配置已变化，请重新打开列表');
      const obj = JSON.parse(raw);
      if (
        !def ||
        !dev ||
        (obj.schemaVersion !== undefined && obj.schemaVersion !== 1) ||
        !Array.isArray(obj.layers) ||
        obj.layers.length !== layers.length ||
        (obj.encoders !== undefined &&
          (!Array.isArray(obj.encoders) || obj.encoders.length))
      )
        throw Error('设备型号、连接模式或层数不匹配');
      const route = restoreRoute(
        obj.vendorProductId,
        dev,
        pair,
        obj.snapshotProtocol,
      );
      const diff: Change[] = [];
      const localBoard = boardLayout(visibleMask(p.geometry));
      layers.forEach((l, layer) => {
        const input = obj.layers[layer];
        if (!Array.isArray(input) || input.length !== l.keymap.length)
          throw Error('矩阵尺寸不匹配');
        input.forEach((code, i) => {
          if (typeof code !== 'string') throw Error('键码格式有误');
          const parsed = parseSnapshotKey(code, basicKeyToByte);
          const to = parsed.value;
          if (to === undefined)
            throw Error(`L${layer} · 第 ${i + 1} 个键码无效，${parsed.error}`);
          const row = Math.floor(i / cols),
            col = i % cols,
            from = l.keymap[i];
          if (to !== from) {
            const problem = bindingError(to, basicKeyToByte, {
              layers: layers.length,
              custom: def.customKeycodes?.length ?? 0,
              macros: supported ? macros.length : 0,
            });
            if (problem)
              throw Error(`L${layer} · 第 ${i + 1} 个键位，${problem}`);
            const idx = switchIndex({row, col});
            if (idx < 0) throw Error('备份修改了不可用的矩阵位置');
            diff.push({
              id: `${layer}:${i}`,
              name: localBoard.labelFor({row, col}) ?? switches.physical(idx),
              layer,
              row,
              col,
              from,
              to,
            });
          }
        });
      });
      const hasMacros =
        obj.macros !== undefined &&
        JSON.stringify(obj.macros) !== JSON.stringify(macros);
      if (hasMacros) {
        const status = macroStatus(dev);
        if (status === 'unavailable') throw Error(unreadableMacro);
        if (status === 'pending')
          throw Error('请先在宏管理中处理上次未确认的写入');
        if (!supported || !Array.isArray(obj.macros))
          throw Error('宏数据不匹配');
        try {
          check(obj.macros);
        } catch (error) {
          // A smaller selection may fit even if the complete bank is too large.
          if (!(error instanceof MacroCapacityError)) throw error;
        }
      }
      if (
        obj.lighting !== undefined &&
        (!valid(obj.lighting) || !valid(lights))
      )
        throw Error('备份灯光参数无效或设备未就绪');
      prepare({
        id,
        name,
        route,
        sourceCurrent,
        splits: validMask(obj.splits) ? obj.splits : undefined,
        baseline: dispatch((_, get) => backupValues(get())),
        diff,
        lights:
          obj.lighting && obj.lighting.join() !== lights.join()
            ? obj.lighting
            : undefined,
        macros: hasMacros ? obj.macros : undefined,
      });
      say('');
    } catch (e) {
      say(e instanceof Error ? e.message : '无法识别此备份');
    }
  }
  const keepCurrent = () =>
    run(async () => {
      if (!point || !complete || !active() || point.stage === '完成')
        return '请重新读取配置';
      request.current++;
      prepare(null);
      const before = dispatch((_, get) => backupValues(get()));
      try {
        const matches = await dispatch(verifyRestoreSource(p.session, before));
        if (!active()) throw Error('设备已切换');
        setVerified(new Date());
        if (!matches) return '键盘配置已变化，请再次核对后确认';
        setPoint(db.keep(point));
        return '已保留当前配置，未写入键盘';
      } catch (error) {
        setVerified(null);
        throw error;
      }
    });
  const restore = (selection: RestoreSelection) =>
    run(async () => {
      if (
        !plan ||
        !complete ||
        point === undefined ||
        p.staged ||
        (selection.macros && !!drafts.macro.get(dev)) ||
        p.flushLights.current ||
        macroStatus(dev) !== 'clear'
      )
        return '请重新读取配置';
      const expired = () => plan.sourceCurrent && !plan.sourceCurrent();
      if (expired()) {
        prepare(null);
        return '来源配置已变化，请重新打开列表';
      }
      if (selection.macros) check(selection.macros);
      if (!active()) throw Error('设备已切换');
      try {
        if (!(await dispatch(verifyRestoreSource(p.session, plan.baseline)))) {
          prepare(null);
          setVerified(new Date());
          return '键盘配置已变化，已更新当前配置。请重新对比，未写入任何内容。';
        }
      } catch (error) {
        setVerified(null);
        prepare(null);
        throw error;
      }
      if (!active()) throw Error('设备已切换');
      if (expired()) {
        prepare(null);
        return '来源配置已变化，请重新打开列表';
      }
      const before = snapshot();
      if (selection.keys.length) {
        const layouts = library(
          dev.vendorProductId,
          dev.protocol,
          layers.length,
          cols * def.matrix.rows,
        );
        const data = layers.map((l) => l.keymap);
        layouts.remember(data, visibleMask(p.geometry));
        layouts.save('恢复前', data, true, visibleMask(p.geometry));
      }
      prepare(null);
      let last = '';
      let expected = point;
      try {
        const progress = await executeRestore(selection, {
          active,
          checkpoint(stage, progress) {
            last = progressText(progress);
            expected = db.checkpoint(before, stage, progress, expected);
            setPoint(expected);
            say('已核对 · ' + last);
          },
          keys: (items, confirmed) =>
            dispatch(commitKeys(p.session, items, confirmed)),
          macros: (values) => dispatch(saveMacros(dev, values)),
          lights: async (values) => {
            const read = async () => {
              if (!active()) throw Error('设备已切换');
              await dispatch(updateV3MenuData(dev));
              if (!active()) throw Error('设备已切换');
              return dispatch((_, get) =>
                lighting(getSelectedCustomMenuData(get()), commands),
              );
            };
            const current = await read();
            if (current.join() !== lights.join())
              throw Error('灯光已变化，已停止写入');
            await writeScene(api, current, values, active);
            if ((await read()).join() !== values.join())
              throw Error('灯光回读不一致');
          },
        });
        setVerified(new Date());
        return '恢复完成 · ' + progressText(progress);
      } catch (e) {
        setVerified(null);
        const reason = e instanceof Error ? e.message : '恢复未完成';
        throw Error(
          reason + (last ? ' · 已核对 ' + last : '') + '，请重新读取后核对',
        );
      } finally {
        prepare(null);
      }
    });
  return (
    <>
      <section className="surface currentSetup">
        <div className="row">
          <h2>当前配置</h2>
          <button
            className="hubOpen"
            disabled={p.busy || saving}
            onClick={p.showProfiles}
          >
            方案库
          </button>
          {verified && (
            <small>
              上次核对 {verified.toLocaleTimeString('zh-CN', {hour12: false})}
            </small>
          )}
          <button className="outline end" disabled={p.busy} onClick={p.reload}>
            重新读取
          </button>
        </div>
        {!complete && !p.busy && (
          <p role="alert">配置尚未核对完整，请重新读取</p>
        )}
        <div className="setupStats">
          <span>
            键盘层<b>{layers.length} 层</b>
          </span>
          <span>
            已用宏槽
            <b>
              {supported
                ? macros.filter(Boolean).length + ' / ' + macros.length
                : '—'}
            </b>
          </span>
          <span>
            背光<b>{valid(lights) ? effects[lights[1]] : '—'}</b>
          </span>
        </div>
        <div className="row backupActions">
          {pair && (
            <button
              className="outline"
              aria-expanded={showTransfer}
              disabled={p.busy || saving}
              onClick={() => toggleTransfer(!showTransfer)}
            >
              从 {pair.from} 复用
            </button>
          )}
          <button
            className="outline"
            disabled={p.busy || !complete || saving}
            onClick={() => {
              try {
                void exportFile(snapshot());
              } catch {
                say('请重新读取配置');
              }
            }}
          >
            导出 VIA 文件
          </button>
          <label className="file end">
            导入并预览
            <input
              disabled={p.busy || !complete}
              hidden
              type="file"
              accept=".json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                const id = ++request.current;
                prepare(null);
                if (f.size > 1048576) return say('文件过大');
                try {
                  const raw = await f.text();
                  if (id === request.current && active()) inspect(raw, f.name);
                } catch {
                  if (id === request.current && active()) say('文件读取失败');
                }
              }}
            />
          </label>
        </div>
        <p role="status">
          {message || (p.staged ? '请先处理键位页的待更改项，再恢复配置' : '')}
        </p>
      </section>
      {showTransfer && pair && (
        <TransferPicker
          pair={pair}
          layers={layers.length}
          inspect={inspect}
          disabled={!complete || p.busy || saving}
          close={() => toggleTransfer(false)}
        />
      )}
      {plan && (
        <RestoreReview
          visible={visibleMask(p.geometry)}
          keyboard={boardLayout(
            visibleMask(p.geometry) |
              (plan.splits ?? 0) |
              requiredMask(plan.diff),
          )}
          key={plan.id}
          plan={plan}
          macros={macros}
          lights={lights}
          keyName={(code) =>
            (supportsLightKeys(dev) ? mainLight(code)?.name : undefined) ??
            getCodeForByte(code, basicKeyToByte, byteToKey)
          }
          check={check}
          risks={(selection) => [
            ...(requiredMask(selection.keys) & ~visibleMask(p.geometry)
              ? ['所选更改包含已合并的分键轴位，请在键盘差异中核对。']
              : []),
            ...(plan.route
              ? transferWarnings(selection, basicKeyToByte, plan.macros, macros)
              : []),
            ...keyRisks(
              layers.map((l) => l.keymap),
              selection.keys,
              p.geometry,
              cols,
              basicKeyToByte,
              selection.macros ?? (supported ? macros : undefined),
              selection.macros ? macros : undefined,
              switches.geometry,
            ),
          ]}
          disabled={p.busy}
          macroDraft={!!drafts.macro.get(dev)}
          preventWrite={!complete || !!p.staged || point === undefined}
          onApply={restore}
          onCancel={() => prepare(null)}
        />
      )}
      <SnapshotShelf
        liveKey={liveKey}
        protocol={dev.protocol}
        db={db}
        busy={p.busy || saving}
        complete={complete}
        capture={() => snapshot(true)}
        inspect={inspect}
        exportFile={exportFile}
        onChange={() => {
          window.dispatchEvent(new Event('kp-profiles'));
          request.current++;
          prepare(null);
          say('');
        }}
      >
        {point === undefined && (
          <div className="setting row restoreRecord">
            {initial.invalid
              ? '恢复记录损坏'
              : '无法读取恢复点，请检查本机存储后重新读取'}
            {initial.invalid && (
              <button
                className="end outline"
                disabled={p.busy}
                onClick={() => {
                  if (
                    !confirm(
                      '仅清除本机损坏的恢复记录？清除后无法再从此记录找回原配置。',
                    )
                  )
                    return;
                  try {
                    db.clearInvalid(initial.source);
                    setPoint(null);
                    say('已清除损坏记录，未写入键盘');
                  } catch {
                    say('无法清除，请检查本机存储并重新读取');
                  }
                }}
              >
                清除损坏记录
              </button>
            )}
          </div>
        )}
        {point && (
          <div className="setting row restoreRecord">
            恢复前快照 ·{' '}
            {point.stage === '完成'
              ? point.accepted
                ? '已保留当前配置'
                : '上次恢复已完成'
              : p.busy
                ? '正在核对配置'
                : point.stage + '阶段中断'}
            {point.progress && (
              <span>已核对 {progressText(point.progress)}</span>
            )}
            <button
              className="end outline"
              disabled={p.busy || !complete}
              onClick={() => inspect(point.raw, '恢复前快照')}
            >
              对比恢复点
            </button>
            {point.stage !== '完成' && (
              <>
                <button
                  disabled={p.busy || !complete}
                  onClick={() => keepDialog.current?.showModal()}
                >
                  保留当前配置
                </button>
                <dialog
                  ref={keepDialog}
                  className="keepRestore"
                  aria-labelledby="keep-restore-title"
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  <h2 id="keep-restore-title">保留当前键盘配置？</h2>
                  <p>
                    重新核对后结束中断提示。原恢复点保留到下次恢复，不会写入键盘。
                  </p>
                  <div className="row">
                    <button onClick={() => keepDialog.current?.close()}>
                      取消
                    </button>
                    <button
                      className="end primary"
                      disabled={p.busy || !complete}
                      onClick={() => {
                        keepDialog.current?.close();
                        void keepCurrent();
                      }}
                    >
                      确认保留
                    </button>
                  </div>
                </dialog>
              </>
            )}
          </div>
        )}
      </SnapshotShelf>
    </>
  );
}
