import React from 'react';
import {KeyboardAPI} from 'src/utils/keyboard-api';
import {checkLink} from '../../device/link-check';
import {effects, useAction, type Props} from './studio-context';
import {DeviceShortcuts} from './light-shortcuts';

export function LinkCheck(p: Props) {
  const {dev, run, message, active} = useAction(p, 'read');
  const [result, set] = React.useState<Awaited<ReturnType<typeof checkLink>>>();
  const mounted = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  if (!dev || dev.protocol !== 11) return null;
  const test = () =>
    run(async () => {
      set(undefined);
      const api = new KeyboardAPI(dev.path);
      const valid = () => mounted.current && active();
      const next = await checkLink(
        (cmd, args) =>
          api.hidCommand(cmd, args, undefined, false, undefined, valid),
        valid,
        dev.protocol,
      );
      if (valid()) set(next);
      return '';
    });
  return (
    <div className="linkCheck">
      <div className="row setting">
        <span>配置通信</span>
        <DeviceShortcuts p={p} />
        <button className="outline checkNow" disabled={p.busy} onClick={test}>
          {result ? '重新自检' : '连接自检'}
        </button>
      </div>
      {message && <div role="status">{message}</div>}
      {result && (
        <div className="checkResult" role="status">
          <div>
            <span>VIA {result.via} · 读取通过</span>
            <b>{result.layers} 层键位</b>
          </div>
          <div>
            <span>宏存储</span>
            <b>
              {result.slots} 槽 · {result.bytes} B
            </b>
          </div>
          <div>
            <span>主灯模式</span>
            <b>{effects[result.mode]}</b>
          </div>
          <div>
            <span>5 项读取耗时中位数</span>
            <b>{result.median.toFixed(1)} ms</b>
          </div>
        </div>
      )}
    </div>
  );
}
