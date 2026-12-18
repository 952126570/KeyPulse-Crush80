import React, {useState} from 'react';
import {
  changeShelf,
  sameScene,
  type Presets,
  type Rules,
} from '../../library/lighting-store';
import {
  Modal,
  saveLocal,
  SceneInfo,
  ShelfNotice,
  ShelfPages,
  useShelf,
} from './lighting-library';
import {desktop} from '../../platform/desktop';

type Edit = {book: Rules; presets: Presets; index?: number};
function RuleDialog({task, close}: {task: Edit; close: () => void}) {
  const {book, index, presets} = task;
  const old = index === undefined ? undefined : book.items[index];
  const options = presets.items
    .map((scene, i) => ({scene, i}))
    .filter((x) => x.scene.program === undefined);
  const [exe, type] = useState(old?.exe ?? '');
  const [chosen, pick] = useState(() =>
    old
      ? (options.find((x) => sameScene(x.scene, old.scene))?.i ?? -1)
      : (options[0]?.i ?? -1),
  );
  const [error, warn] = useState('');
  const [remove, ask] = useState(false);
  const name = exe.trim().toLowerCase();
  const duplicate = book.items.some((r, i) => i !== index && r.exe === name);
  const scene = presets.items[chosen];
  const valid = /^[^\\/:*?"<>|]+\.exe$/i.test(name) && name.length <= 255;
  const disabled =
    !!book.issue ||
    duplicate ||
    !scene ||
    !valid ||
    (!!old && name === old.exe && sameScene(old.scene, scene));
  const message = error || (duplicate ? '该应用已有规则，请编辑原规则' : '');
  return (
    <Modal
      kind="ruleEdit"
      title={remove ? '移除规则？' : old ? '编辑联动' : '添加联动'}
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (remove || disabled) return;
          if (
            saveLocal(
              book,
              () =>
                changeShelf(book, {
                  kind: 'assign',
                  index,
                  exe: name,
                  presets,
                  preset: chosen,
                }),
              warn,
            )
          )
            close();
        }}
      >
        {remove ? (
          <p>移除「{old?.exe}」的联动规则？本地预设会保留。</p>
        ) : (
          <>
            <label>
              应用文件名
              <input
                autoFocus
                aria-label="应用文件名"
                maxLength={255}
                placeholder="例如 Code.exe"
                value={exe}
                onChange={(e) => {
                  type(e.target.value);
                  warn('');
                }}
              />
            </label>
            <label>
              内置灯效
              <select
                aria-label="联动方案"
                value={chosen}
                onChange={(e) => {
                  pick(+e.target.value);
                  warn('');
                }}
              >
                {chosen < 0 && (
                  <option value={-1} disabled>
                    {options.length ? '选择预设' : '暂无内置灯效预设'}
                  </option>
                )}
                {options.map(({scene, i}) => (
                  <option key={i} value={i}>
                    {scene.name}
                  </option>
                ))}
              </select>
            </label>
            {(scene || old) && <SceneInfo scene={scene ?? old!.scene} />}
            <p>
              {old?.enabled === false
                ? '保存后仍保持暂停。'
                : '启用后，KeyPulse 会在本机匹配前台应用名。'}
            </p>
          </>
        )}
        {message && <p role="alert">{message}</p>}
        <div className="row actions">
          {old && !remove && (
            <button
              type="button"
              className="danger"
              onClick={() => {
                warn('');
                ask(true);
              }}
            >
              移除
            </button>
          )}
          <button
            type="button"
            className="end"
            onClick={() => (remove ? ask(false) : close())}
          >
            {remove ? '返回' : '取消'}
          </button>
          {remove ? (
            <button
              type="button"
              key="remove"
              className="danger"
              onClick={() => {
                if (
                  saveLocal(
                    book,
                    () => changeShelf(book, {kind: 'remove', index: index!}),
                    warn,
                  )
                )
                  close();
              }}
            >
              确认移除
            </button>
          ) : (
            <button
              key="save"
              type="submit"
              className="primary"
              disabled={disabled}
            >
              {old ? '保存' : '添加并启用'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
export function DesktopSettings() {
  const book = useShelf('kp.rules');
  const presets = useShelf('kp.mine');
  const [task, edit] = useState<Edit>();
  const [error, warn] = useState('');
  const [page, showPage] = useState(0);
  const size = 12,
    last = Math.max(0, Math.ceil(book.items.length / size) - 1),
    current = Math.min(page, last);
  if (!desktop) return null;
  const builtIn = new Map(
    presets.items
      .filter((s) => s.program === undefined)
      .map((s) => [s.name, s]),
  );
  const canEdit = !book.issue || book.issue === 'overflow';
  const open = (index?: number) => {
    warn('');
    edit({book, presets, index});
  };
  return (
    <section className="surface ruleSettings">
      <div className="row">
        <h2>应用灯光联动</h2>
        <button
          className="primary end"
          disabled={!!book.issue || !builtIn.size}
          onClick={() => open()}
        >
          添加规则
        </button>
      </div>
      <ShelfNotice book={book} />
      {!builtIn.size && (
        <p>
          {presets.issue
            ? '请在「管理预设」中检查本地资料'
            : '请先保存一个键盘内置灯效预设'}
        </p>
      )}
      <div className="ruleRows" key={current}>
        {book.items
          .slice(current * size, (current + 1) * size)
          .map((r, offset) => {
            const i = current * size + offset;
            const preset = builtIn.get(r.scene.name);
            const detached = !preset || !sameScene(preset, r.scene);
            return (
              <div className="row setting" key={r.exe}>
                <div className="ruleName">
                  <b>{r.exe}</b>
                  <span>
                    {r.scene.name}
                    {detached ? ' · 独立副本' : ''}
                  </span>
                </div>
                <label className="end row">
                  {book.issue || r.enabled === false ? '已暂停' : '已启用'}
                  <input
                    type="checkbox"
                    aria-label={'启用 ' + r.exe}
                    checked={!book.issue && r.enabled !== false}
                    disabled={!!book.issue}
                    onChange={(e) =>
                      saveLocal(
                        book,
                        () =>
                          changeShelf(book, {
                            kind: 'toggle',
                            index: i,
                            enabled: e.target.checked,
                          }),
                        warn,
                      )
                    }
                  />
                </label>
                <button
                  className="outline"
                  disabled={!canEdit}
                  onClick={() => open(i)}
                >
                  编辑
                </button>
              </div>
            );
          })}
      </div>
      {error && <p role="alert">{error}</p>}
      <ShelfPages current={current} last={last} show={showPage} />
      {task && <RuleDialog task={task} close={() => edit(undefined)} />}
    </section>
  );
}
