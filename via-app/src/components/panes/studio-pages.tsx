import React from 'react';
import {Props} from './studio-context';
import {Lights} from './studio-lights';
import {FeaturePage} from './feature-page';
import {Test} from './studio-test';
import {Settings} from './studio-settings';
import './studio-pages.css';
export function StudioPage(p: Props) {
  const Page = (
    {
      宏管理: FeaturePage,
      配置备份: FeaturePage,
      按键测试: Test,
      设置: Settings,
    } as Record<string, React.FC<Props>>
  )[p.page];
  return (
    <>
      <div
        className={p.page === '灯光效果' ? 'subpage' : undefined}
        hidden={p.page !== '灯光效果'}
      >
        <Lights {...p} />
      </div>
      {Page && (
        <div className="subpage">
          <Page key={p.page} {...p} />
        </div>
      )}
    </>
  );
}
