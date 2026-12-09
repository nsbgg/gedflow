/** Run on the editor's file settings with the isolated mobile QA tree loaded.
 * Capture downloads at the Blob boundary; no files are written or uploaded. */
export async function checkResearchExports() {
  const { loadGuestTree } = await import('../src/storage/guest-tree');
  const { readGedcomResearchData } = await import('@gedflow/api/domain/research');
  const { readResearchData } = await import('@gedflow/api/domain/research');
  const { expandHistoryArchive } = await import('@gedflow/api/domain/history-archive');
  const tree = await loadGuestTree();
  if (tree?.title !== 'Karten-Popups prüfen' || tree.data[0]?.id !== 'qa-popup-0' || !tree.research?.notes.length) throw new Error('Load the isolated research export fixture first');
  const before = JSON.stringify(tree.research);
  const wait = async (check: () => boolean, message: string) => {
    for (let i = 0; i < 250 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    if (!check()) throw new Error(message);
  };
  document.querySelector<HTMLButtonElement>('.gedflow-export-dialog .app-dialog-close')?.click();
  await wait(() => !document.querySelector('.gedflow-export-dialog'), 'Existing dialog must close');
  const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  const blobs = new Map<string, Blob>();
  const downloads: Array<{ name: string; text: Promise<string> }> = [];
  URL.createObjectURL = value => { const url = create.call(URL, value); if (value instanceof Blob) blobs.set(url, value); return url; };
  HTMLAnchorElement.prototype.click = function () {
    if (this.download.startsWith('gedflow-family-tree.')) {
      const blob = blobs.get(this.href); if (!blob) throw new Error('Missing export Blob');
      downloads.push({ name: this.download, text: blob.text() }); return;
    }
    click.call(this);
  };
  const results: string[] = [];
  try {
    for (const format of ['json', 'gedcom']) for (const include of [true, false]) {
      document.querySelector<HTMLButtonElement>(`.export-${format}-button`)!.click();
      await wait(() => !!document.querySelector('.gedflow-export-dialog'), 'Export options must open before downloading');
      const dialog = document.querySelector<HTMLElement>('.gedflow-export-dialog')!;
      const toggle = dialog.querySelector<HTMLInputElement>('[aria-label="Forschungsbereich einschließen"]');
      if (!toggle?.checked) throw new Error('Research must be included by default');
      if (!include) { toggle.click(); await wait(() => !toggle.checked, 'Research option must turn off'); }
      if (format === 'json') {
        const history = [...dialog.querySelectorAll<HTMLInputElement>('input')].find(input => input.closest('label')?.textContent?.includes('Save version history'))!;
        history.click();
      } else if (dialog.querySelectorAll('input').length !== 1) throw new Error('GEDCOM must offer only its applicable research option');
      const confirm = dialog.querySelector<HTMLButtonElement>('.app-dialog-confirm')!;
      await wait(() => !confirm.disabled, 'Export must become ready');
      const rect = dialog.getBoundingClientRect();
      if (rect.left < 0 || rect.right > innerWidth + 1 || rect.top < 0 || rect.bottom > innerHeight + 1 || dialog.scrollWidth > dialog.clientWidth + 1) throw new Error('Export dialog must fit mobile viewport');
      const count = downloads.length;
      confirm.click();
      await wait(() => downloads.length > count && !document.querySelector('.gedflow-export-dialog'), 'Export must download and close options');
      const text = await downloads.at(-1)!.text;
      if (format === 'json') {
        const exported = JSON.parse(text);
        if (!!exported.tree.research !== include || !exported.history.entries.length) throw new Error('JSON must respect research and retain selected version history');
        if (exported.history.version !== 2) throw new Error('Version history must use the compact portable archive format');
        const snapshots = expandHistoryArchive(exported.history).entries.flatMap(entry => [entry.before, entry.after]).filter(entry => entry !== null);
        const snapshotsWithResearch = snapshots.filter(snapshot => { const research = readResearchData(snapshot.document); return research.notes.length || research.media.length; });
        if (include !== (snapshotsWithResearch.length > 0)) throw new Error('Compact history snapshots must respect the research export choice');
        if (!include && JSON.stringify(exported.history).includes('"research"')) throw new Error('Disabled research must not leak via history');
        if (include && (exported.tree.research.notes.length !== tree.research.notes.length || exported.tree.research.media.length !== tree.research.media.length)) throw new Error('Research must be complete when included');
      } else {
        if (text.includes('_GEDFLOW_RESEARCH') !== include) throw new Error('GEDCOM must respect research choice');
        if (include && readGedcomResearchData(text).notes.length !== tree.research.notes.length) throw new Error('GEDCOM research must roundtrip');
      }
      results.push(`${format}: research ${include ? 'included' : 'excluded'}${format === 'json' ? ', history retained' : ''}`);
    }
    if (JSON.stringify((await loadGuestTree())?.research) !== before) throw new Error('Export must never change stored research');
    return results;
  } finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
}
