import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {desktop, type Notice} from '../../platform/desktop';
import {Modal} from './lighting-library';
import './about-panel.css';

declare const __KEYPULSE_VERSION__: string;
const pages = [
  ['privacy', '隐私与数据'],
  ['project', 'GPL 许可'],
  ['credits', '第三方声明'],
  ['renderer', '界面依赖'],
  ['native', 'Rust 依赖'],
  ['fonts', '字体许可'],
] as const;

type Page = (typeof pages)[number][0];
function Privacy() {
  return (
    <dl className="aboutPrivacy">
      <dt>本机数据</dt>
      <dd>
        设置、预设、联动规则和快照保存在当前 Windows
        账户下。卸载会保留这些资料。未保存的改键和宏草稿仅在本次运行中保留。
      </dd>
      <dt>宏与备份</dt>
      <dd>
        本机快照、宏恢复记录和 VIA JSON
        可能包含明文宏。请勿录入密码。迁移本地资料时可在「本地资料」中导出加密资料包。
      </dd>
      <dt>灯光与应用联动</dt>
      <dd>
        启用联动规则且设备可用时，客户端会读取前台程序名。屏幕和系统音频同步需要你选择共享来源，停止对应灯效会结束采集。
      </dd>
      <dt>通信诊断</dt>
      <dd>
        诊断报告包含客户端版本、连接方式和通信统计，不含按键内容、宏文本或原始回包。点击「复制诊断信息」才会写入剪贴板。
      </dd>
    </dl>
  );
}

function DocumentText({text}: {text: string}) {
  const [query, search] = useState('');
  const [index, select] = useState(0);
  const content = useRef<HTMLPreElement>(null);
  const matches = useMemo(() => {
    const offsets: number[] = [];
    if (query) {
      const literal = new RegExp(
        query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        'gi',
      );
      let match;
      while ((match = literal.exec(text))) offsets.push(match.index);
    }
    return offsets;
  }, [query, text]);
  const start = matches[index];
  useLayoutEffect(() => {
    const box = content.current;
    if (!box) return;
    const hit = box.querySelector('mark');
    box.scrollTop = hit ? hit.offsetTop - box.clientHeight / 2 : 0;
  }, [start, query]);
  const move = (by: number) => {
    if (matches.length)
      select((i) => (i + by + matches.length) % matches.length);
  };
  return (
    <>
      <div className="row noticeSearch">
        <input
          type="search"
          value={query}
          maxLength={120}
          aria-label="在当前文档中查找"
          placeholder="在当前文档中查找"
          onChange={(e) => {
            select(0);
            search(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              move(e.shiftKey ? -1 : 1);
            }
          }}
        />
        <span role="status">
          {query
            ? matches.length
              ? `${index + 1} / ${matches.length}`
              : '未找到'
            : ''}
        </span>
        <button
          type="button"
          disabled={matches.length < 2}
          onClick={() => move(-1)}
        >
          上一处
        </button>
        <button
          type="button"
          disabled={matches.length < 2}
          onClick={() => move(1)}
        >
          下一处
        </button>
      </div>
      <pre ref={content} className="noticeBody" tabIndex={0}>
        {start === undefined ? (
          text
        ) : (
          <>
            {text.slice(0, start)}
            <mark>{text.slice(start, start + query.length)}</mark>
            {text.slice(start + query.length)}
          </>
        )}
      </pre>
    </>
  );
}

function NoticeView({page}: {page: Notice}) {
  const [text, setText] = useState<string>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const body = await desktop?.readNotice?.(page);
        if (active) setText(body || '');
      } catch {
        if (active) setText('');
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [page, attempt]);
  if (text === undefined) return <p role="status">正在读取…</p>;
  if (!text)
    return (
      <div className="row" role="alert">
        无法读取文档，请重新解压完整便携包，或运行安装程序修复。
        <button
          type="button"
          className="end outline"
          onClick={() => {
            setText(undefined);
            retry(attempt + 1);
          }}
        >
          重试
        </button>
      </div>
    );
  return <DocumentText text={text} />;
}

export function AboutPanel() {
  const [page, setPage] = useState<Page>();
  return (
    <section className="surface row aboutPanel">
      <img src="/keypulse.svg" alt="" width={36} height={36} />
      <h2>KeyPulse · 键脉</h2>
      <span>v{__KEYPULSE_VERSION__}</span>
      <button
        type="button"
        className="end outline"
        aria-haspopup="dialog"
        onClick={() => setPage('privacy')}
      >
        关于 KeyPulse
      </button>
      {page && (
        <Modal
          title={`关于 KeyPulse · ${__KEYPULSE_VERSION__}`}
          kind="aboutDialog"
          close={() => setPage(undefined)}
        >
          <nav aria-label="关于文档">
            {pages.map(([key, title]) => (
              <button
                key={key}
                type="button"
                className={page === key ? 'on' : ''}
                aria-pressed={page === key}
                onClick={() => setPage(key)}
              >
                {title}
              </button>
            ))}
          </nav>
          {page === 'privacy' ? (
            <Privacy />
          ) : (
            <NoticeView key={page} page={page} />
          )}
        </Modal>
      )}
    </section>
  );
}
