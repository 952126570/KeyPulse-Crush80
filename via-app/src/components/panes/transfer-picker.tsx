import React, {useMemo} from 'react';
import type {TransferPair} from '../../device/transfer';
import {transferItems} from '../../library/transfer';
import './transfer-picker.css';

export function TransferPicker({
  pair,
  layers,
  disabled,
  inspect,
  close,
}: {
  pair: TransferPair;
  layers: number;
  disabled: boolean;
  inspect: (raw: string, name: string, current: () => boolean) => void;
  close: () => void;
}) {
  const {items, issues} = useMemo(
    () => transferItems(pair, layers),
    [pair, layers],
  );
  return (
    <section
      className="surface transferPicker"
      aria-labelledby="transferHeading"
    >
      <div className="row">
        <h2 id="transferHeading">{pair.from} 本地配置</h2>
        <button className="end" onClick={close}>
          收起
        </button>
      </div>
      {issues.length > 0 && <p role="alert">{issues.join(' · ')}</p>}
      {!items.length && !issues.length && (
        <p>暂无可复用的 {pair.from} 快照或键位方案</p>
      )}
      {!!items.length && (
        <div className="reviewList">
          {items.map((item, i) => {
            const {time} = item;
            const kind = item.kind === 'layout' ? '键位方案' : '快照';
            const name = `${kind} · ${item.title} · ${time}`;
            return (
              <div className="row" key={i} data-transfer={item.kind}>
                <span>{kind}</span>
                <b title={name}>
                  {item.pinned && <i>置顶</i>}
                  {item.title}
                </b>
                <time className="end">{time}</time>
                <button
                  className="outline"
                  disabled={disabled}
                  onClick={() => inspect(item.read(), name, item.current)}
                >
                  对比
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
