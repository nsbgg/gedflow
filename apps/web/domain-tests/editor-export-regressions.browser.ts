/** Seed through the same authenticated API as the UI; no account bypass. */
export async function createExportRegressionTree() {
  const { createAccountTree } = await import('../src/auth/tree-api');
  return createAccountTree('QA Originaltitel', [
    { id: 'qa-living', data: { name: 'QA Living', gender: 'F', birthday: '1980' }, rels: { parents: [], spouses: [], children: [] } },
    { id: 'qa-deceased', data: { name: 'QA Deceased', gender: 'M', birthday: '1870', deathday: '1950' }, rels: { parents: [], spouses: [], children: [] } },
  ]);
}

/** Run in an isolated editor tab with a named tree loaded. Downloads are read
 * at the Blob boundary while exercising the real export dialog. */
async function downloadEditorFile(format: 'json' | 'gedcom') {
  const wait = async (condition: () => boolean, message: string) => {
    for (let attempt = 0; attempt < 250 && !condition(); attempt++) await new Promise(resolve => setTimeout(resolve, 20));
    if (!condition()) throw new Error(message);
  };
  const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
  const blobs = new Map<string, Blob>();
  let downloaded: Promise<string> | undefined;
  URL.createObjectURL = value => {
    const url = create.call(URL, value);
    if (value instanceof Blob) blobs.set(url, value);
    return url;
  };
  HTMLAnchorElement.prototype.click = function () {
    if (this.download.endsWith(format === 'json' ? '.gedflow.json' : '.ged')) {
      const blob = blobs.get(this.href);
      if (!blob) throw new Error('Export must provide a file');
      downloaded = blob.text();
      return;
    }
    click.call(this);
  };
  try {
    document.querySelector<HTMLButtonElement>(`.export-${format}-button`)!.click();
    await wait(() => !!document.querySelector('.gedflow-export-dialog'), 'Export dialog must open');
    document.querySelector<HTMLButtonElement>('.gedflow-export-dialog .app-dialog-confirm')!.click();
    await wait(() => downloaded !== undefined, 'Export must produce a download');
    return await downloaded!;
  } finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
}

export async function assertEditorExportTitle(expectedTitle: string) {
  const exported = JSON.parse(await downloadEditorFile('json'));
  if (exported.tree.title !== expectedTitle) throw new Error(`Tree title lost: expected ${expectedTitle}, received ${exported.tree.title}`);
  return { title: exported.tree.title, people: exported.people.length, document: exported };
}

/** Use the synthetic family.ged fixture from the two-account QA. */
export async function assertEditorGedcomPreservation() {
  const { parseGedcom } = await import('../src/utils/gedcom');
  const output = await downloadEditorFile('gedcom');
  const people = parseGedcom(output);
  const person = people.find(person => person.data.name?.includes('Anna'));
  if (!person || people.length !== 3) throw new Error('GEDCOM must preserve the three fixture people');
  if (!output.includes('1 _SYNTHETIC_KEEP original custom value')) throw new Error('Custom GEDCOM tag lost');
  if (person.data.notes[0] !== 'Synthetische private Testnotiz\nZweite Zeile bleibt erhalten') throw new Error('GEDCOM note line break lost');
  return { people: people.length, customTag: true, noteLineBreak: true };
}

export async function assertImportedAccountTitle(expectedTitle: string, previousTreeId: string) {
  if (!previousTreeId) throw new Error('Record the previous tree ID before importing');
  const { getAccountTree } = await import('../src/auth/tree-api');
  for (let attempt = 0; attempt < 100; attempt++) {
    const id = localStorage.getItem('gedflow-active-tree-id');
    const tree = id ? await getAccountTree(id) : null;
    if (tree?.id !== previousTreeId && tree?.title === expectedTitle && tree.role === 'owner') return { title: tree.title, newTreeCreated: true };
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error(`Imported tree must retain title ${expectedTitle}`);
}

/** Install before navigation into a viewer tree; assert after the graph renders. */
export function watchViewerLayoutWrites() {
  const original = window.fetch;
  const writes: string[] = [];
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/trpc/layoutCache.save')) writes.push(url.split('?')[0]);
    return original(input, init);
  };
  return {
    assertReadOnly() {
      if (writes.length) throw new Error(`Viewer attempted ${writes.length} private layout writes`);
      if (document.body.textContent?.includes('Die Positionen sind sichtbar, konnten aber nicht dauerhaft gespeichert werden.')) throw new Error('Viewer must not receive a layout-write warning');
      return { privateLayoutWrites: writes.length };
    },
    dispose() { window.fetch = original; },
  };
}
