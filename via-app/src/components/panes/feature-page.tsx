import React, {useEffect, useState} from 'react';
import {useAppDispatch} from 'src/store/hooks';
import {ensureLayers} from 'src/store/keymapSlice';
import {prepareFeatures} from 'src/store/features';
import type {Props} from './studio-context';
import {Backup} from './studio-backup';
import {Macros} from './studio-macros';

// Do not mount an editor with an empty draft while its data is in flight.
export function FeaturePage(p: Props) {
  const dispatch = useAppDispatch();
  const [ready, setReady] = useState(false),
    [error, warn] = useState(''),
    [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    void Promise.resolve().then(async () => {
      if (!current) return;
      try {
        await dispatch(
          prepareFeatures(p.session, p.page === '宏管理' ? 'macros' : 'backup'),
        );
        if (current && p.page === '宏管理') {
          const release = p.session.begin('read');
          if (!release) throw Error('设备忙，请重试');
          try {
            await dispatch(ensureLayers(() => current && p.session.active()));
          } finally {
            release();
          }
        }
        if (current && p.session.active()) setReady(true);
      } catch (e) {
        if (current) warn(e instanceof Error ? e.message : '读取失败');
      }
    });
    return () => {
      current = false;
    };
  }, [p.session, p.page, attempt, dispatch]);
  if (!ready)
    return (
      <section className="surface featureRead">
        <span role={error ? 'alert' : 'status'}>
          {error ||
            (p.page === '宏管理' ? '正在读取宏区…' : '正在核对备份数据…')}
        </span>
        {error && (
          <button
            className="outline"
            disabled={p.busy}
            onClick={() => {
              warn('');
              retry((n) => n + 1);
            }}
          >
            重新读取
          </button>
        )}
      </section>
    );
  return p.page === '宏管理' ? (
    <Macros {...p} />
  ) : (
    <Backup
      {...p}
      reload={() => {
        setReady(false);
        retry((n) => n + 1);
      }}
    />
  );
}
