import React, {useRef, useState} from 'react';
import {
  lightFields,
  restoreGroups,
  selectRestore,
  type RestorePlan,
  type RestoreSelection,
} from '../../device/restore';
import {requiredMask} from './split-layout';
import {KeyWarnings} from './key-warnings';
import {effects} from './studio-context';
import './restore-review.css';
import {Board} from './studio-board';
import type {Props} from './studio-context';

function lightValue(field: number, v: number[]) {
  if (field === 1) return effects[v[0]];
  if (field === 3)
    return (
      <>
        <i
          style={{
            background: `hsl(${(v[0] * 360) / 255} ${(v[1] * 100) / 255}% ${100 - (v[1] * 50) / 255}%)`,
          }}
        />{' '}
        {v.join(' / ')}
      </>
    );
  return `${v[0]} / ${field === 0 ? 9 : 4}`;
}
function GroupCheck({
  count,
  ids,
  disabled,
  toggle,
  name,
}: {
  count: number;
  ids: string[];
  disabled: boolean;
  toggle: (ids: string[]) => void;
  name: string;
}) {
  return (
    <label className="restoreGroup">
      <input
        type="checkbox"
        aria-label={name}
        checked={count === ids.length}
        ref={(el) => {
          if (el) el.indeterminate = !!count && count < ids.length;
        }}
        disabled={disabled}
        onChange={() => toggle(ids)}
      />
      <b>
        {name}{' '}
        <span>
          {count}/{ids.length}
        </span>
      </b>
      <span>键盘当前</span>
      <span aria-hidden="true" />
      <span>备份内容</span>
    </label>
  );
}
export function RestoreReview({
  macroDraft,
  visible,
  keyboard,
  plan,
  macros,
  lights,
  keyName,
  check,
  risks,
  disabled,
  preventWrite,
  onCancel,
  onApply,
}: {
  macroDraft: boolean;
  visible: number;
  keyboard: Pick<Props, 'geometry' | 'printed'>;
  plan: RestorePlan;
  macros: string[];
  lights: number[];
  keyName: (code: number) => string;
  check: (values: string[]) => number;
  risks: (selection: RestoreSelection) => string[];
  disabled: boolean;
  preventWrite: boolean;
  onCancel: () => void;
  onApply: (selection: RestoreSelection) => void;
}) {
  // Freeze the preview while the store is refreshed during the final recheck.
  const [source] = useState(() => ({
    groups: restoreGroups(plan, macros, lights),
    macros,
    lights,
  }));
  const {groups} = source;
  const all = groups.flatMap((g) => g.items.map((i) => i.id));
  const [chosen, choose] = useState(
    () =>
      new Set<string>(
        plan.route
          ? []
          : groups.flatMap((g) =>
              g.items
                .filter(
                  (item) =>
                    item.kind !== 'key' ||
                    !(requiredMask([item.key]) & ~visible),
                )
                .map((item) => item.id),
            ),
      ),
  );
  const [filter, filterBy] = useState<'all' | 'key' | 'macro' | 'light'>('all');
  const kinds = [
    ['all', '全部'],
    ['key', '键位'],
    ['macro', '宏'],
    ['light', '灯光'],
  ] as const;
  const available = kinds.filter(
    ([kind]) => kind === 'all' || groups.some((g) => g.items[0]?.kind === kind),
  );
  const shown = groups.filter(
    (g) => filter === 'all' || g.items[0]?.kind === filter,
  );
  const shownIds = shown.flatMap((g) => g.items.map((i) => i.id));
  const [layer, setLayer] = useState(plan.diff[0]?.layer ?? 0);
  const layers = [...new Set(plan.diff.map((k) => k.layer))];
  const [show, reveal] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    panel.current?.scrollIntoView({block: 'nearest'});
  }, []);
  const selection = selectRestore(groups, chosen, source.macros, source.lights);
  const {keys, slots, fields} = selection;
  let issue = '';
  try {
    if (selection.macros) check(selection.macros);
  } catch (e) {
    issue = e instanceof Error ? e.message : '无法恢复所选宏';
  }
  if (selection.macros && macroDraft) issue = '请先处理宏草稿，或取消选择宏';
  const blocked = disabled || preventWrite || !!issue || !chosen.size;
  const warnings = risks(selection);
  function toggle(ids: string[]) {
    const next = new Set(chosen);
    const remove = ids.every((id) => chosen.has(id));
    for (const id of ids)
      if (remove) next.delete(id);
      else next.add(id);
    choose(next);
  }
  return (
    <section ref={panel} className="surface restoreReview">
      <div className="row restoreTop">
        {plan.route && <strong className="transferRoute">{plan.route}</strong>}
        <h2 title={plan.name}>{plan.name}</h2>
        {all.length > 0 && (
          <button
            className="end"
            disabled={disabled}
            onClick={() => toggle(shownIds)}
          >
            {shownIds.every((id) => chosen.has(id))
              ? filter === 'all'
                ? '清空选择'
                : '清空本类'
              : filter === 'all'
                ? '全选'
                : '全选本类'}
          </button>
        )}
        {plan.macros && (
          <button aria-pressed={show} onClick={() => reveal(!show)}>
            {show ? '隐藏宏内容' : '查看宏内容'}
          </button>
        )}
      </div>
      {available.length > 2 && (
        <nav className="row restoreFilters" aria-label="按类型查看差异">
          {available.map(([kind, title]) => (
            <button
              key={kind}
              className={filter === kind ? 'on' : ''}
              aria-pressed={filter === kind}
              onClick={() => filterBy(kind)}
            >
              {title}
            </button>
          ))}
        </nav>
      )}
      {!!layers.length && (filter === 'all' || filter === 'key') && (
        <details
          className="diffBoard"
          open={!!(requiredMask(plan.diff) & ~visible)}
        >
          <summary>键盘差异 · {plan.diff.length} 键</summary>
          <nav>
            {layers.map((l) => (
              <button
                key={l}
                aria-pressed={l === layer}
                className={l === layer ? 'on' : ''}
                onClick={() => setLayer(l)}
              >
                L{l}
              </button>
            ))}
          </nav>
          <Board
            p={keyboard}
            mapping={(i) => {
              const {row, col} = keyboard.geometry[i];
              const k = plan.diff.find(
                (k) => k.layer === layer && k.row === row && k.col === col,
              );
              const id = 'key:' + k?.id;
              const name = keyboard.printed[i];
              return {
                legend: name,
                disabled: disabled || !k,
                title: k
                  ? name + ' · ' + keyName(k.from) + ' → ' + keyName(k.to)
                  : name,
                className: k ? 'changedCap' : '',
                'aria-pressed': !!k && chosen.has(id),
                onClick: () => toggle([id]),
              };
            }}
          />
        </details>
      )}
      <div className="reviewList">
        {!groups.length && <p>这份配置与键盘一致</p>}
        {shown.map(({name, items}) => {
          const ids = items.map((i) => i.id);
          return (
            <div key={name}>
              <GroupCheck
                count={ids.filter((id) => chosen.has(id)).length}
                ids={ids}
                disabled={disabled}
                toggle={toggle}
                name={name}
              />
              {items.map((item) => {
                const label =
                  item.kind === 'key'
                    ? item.key.name
                    : item.kind === 'macro'
                      ? `M${item.slot}`
                      : lightFields[item.field];
                const macro = (raw: string) =>
                  raw ? (show ? raw : '已配置') : '空闲';
                const before =
                  item.kind === 'key'
                    ? keyName(item.key.from)
                    : item.kind === 'macro'
                      ? macro(source.macros[item.slot])
                      : lightValue(
                          item.field,
                          source.lights.slice(
                            item.field,
                            item.field + item.value.length,
                          ),
                        );
                const after =
                  item.kind === 'key'
                    ? keyName(item.key.to)
                    : item.kind === 'macro'
                      ? macro(item.value)
                      : lightValue(item.field, item.value);
                return (
                  <label className="restoreLine" key={item.id}>
                    <input
                      type="checkbox"
                      data-restore={item.id}
                      aria-label={`${name} · ${label}`}
                      disabled={disabled}
                      checked={chosen.has(item.id)}
                      onChange={() => toggle([item.id])}
                    />
                    <b>{label}</b>
                    <span>{before}</span>
                    <span aria-hidden="true">→</span>
                    <span>{after}</span>
                  </label>
                );
              })}
            </div>
          );
        })}
      </div>
      {issue && <p role="alert">{issue}</p>}
      <KeyWarnings items={warnings} />
      <div className="row restoreFooter">
        <b>
          已选 {chosen.size} / {all.length}
        </b>
        <button className="end" disabled={disabled} onClick={onCancel}>
          取消
        </button>
        <button
          className="primary"
          disabled={blocked}
          onClick={() => dialog.current?.showModal()}
        >
          核对恢复
        </button>
      </div>
      <dialog
        ref={dialog}
        className="restoreConfirm"
        aria-labelledby="restore-title"
        onKeyDown={(e) => e.stopPropagation()}
      >
        <h2 id="restore-title">恢复选中的 {chosen.size} 项？</h2>
        {plan.route && (
          <p className="transferTarget">
            <b>{plan.route}</b>　请确认当前连接的是目标键盘
            <bdi>{plan.name}</bdi>
          </p>
        )}
        <div className="restoreScope">
          {!!keys.length && (
            <div>
              键位　
              {Array.from(new Set(keys.map((k) => k.layer)))
                .map(
                  (l) => `L${l} × ${keys.filter((k) => k.layer === l).length}`,
                )
                .join('、')}
            </div>
          )}
          {!!slots.length && (
            <div>宏　{slots.map((i) => `M${i}`).join('、')}</div>
          )}
          {!!fields.length && (
            <div>灯光　{fields.map((i) => lightFields[i]).join('、')}</div>
          )}
        </div>
        {!!slots.length && <p>键盘会重写整个宏区，未选槽位保留原有内容。</p>}
        <KeyWarnings items={warnings} />
        <div className="row restoreFooter">
          <button onClick={() => dialog.current?.close()}>返回选择</button>
          <button
            className="primary end"
            disabled={blocked}
            onClick={() => {
              dialog.current?.close();
              onApply(selection);
            }}
          >
            确认恢复
          </button>
        </div>
      </dialog>
    </section>
  );
}
