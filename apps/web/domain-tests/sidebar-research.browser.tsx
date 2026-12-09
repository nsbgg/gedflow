import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { SettingsTabs } from '../src/components/settings-tabs';

export async function checkResearchShortcut() {
  const host = document.createElement('div');
  host.className = 'gedflow';
  host.style.width = '227px';
  document.body.append(host);
  const root = createRoot(host);
  let opened = 0;
  const changed: string[] = [];
  let finish: (() => void) | undefined;
  try {
    flushSync(() => root.render(<SettingsTabs active="statistics" onChange={tab => changed.push(tab)} onOpenResearch={async () => {
      opened++;
      await new Promise<void>(resolve => { finish = resolve; });
    }} />));
    const research = host.querySelector<HTMLButtonElement>('.settings-research-action')!;
    const statistics = host.querySelector<HTMLButtonElement>('#settings-tab-statistics')!;
    if (research.getBoundingClientRect().top !== statistics.getBoundingClientRect().top) throw Error(`Research must be beside statistics: ${JSON.stringify([statistics, research].map(e => ({top:e.getBoundingClientRect().top, column:getComputedStyle(e).gridColumn, row:getComputedStyle(e).gridRow})))}`);
    if (research.closest('[role="tablist"]')) throw Error('Navigation must not be a tab with a nonexistent panel');
    statistics.focus();
    statistics.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    if (document.activeElement !== statistics || opened !== 0) throw Error('Tab navigation must not leave the editor');
    changed.length = 0;
    flushSync(() => { research.click(); research.click(); });
    if (opened !== 1 || changed.length || !research.disabled || research.getAttribute('aria-busy') !== 'true') throw Error('Research must open once without changing tabs');
    finish?.();
    await new Promise(resolve => setTimeout(resolve, 0));
    flushSync(() => {});
    if (research.disabled) throw Error('Navigation must be retryable after completion');
    return ['Third row shared', 'Separate navigation semantics', 'Keyboard tab navigation', 'Direct action', 'Duplicate activation guarded'];
  } finally { finish?.(); flushSync(() => root.unmount()); host.remove(); }
}
