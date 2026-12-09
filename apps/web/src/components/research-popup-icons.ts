type PopupIcon = 'birth' | 'death' | 'highlight' | 'tree';

const paths: Record<Exclude<PopupIcon, 'birth'>, string[]> = {
  death: ['M12 3v18M6 8h12'],
  highlight: ['M6 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z', 'M18 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z', 'M6 7v4a3 3 0 0 0 3 3h6a3 3 0 0 1 3 3'],
  tree: ['M9 2h6v6H9Z', 'M2 16h6v6H2Z', 'M16 16h6v6h-6Z', 'M12 8v4M5 16v-4h14v4'],
};

/** Fixed decorative glyphs and paths; imported text never becomes markup. */
export function createResearchPopupIcon(kind: PopupIcon): SVGSVGElement | HTMLSpanElement {
  if (kind === 'birth') {
    const symbol = document.createElement('span');
    symbol.className = 'research-popup-birth-symbol'; symbol.textContent = '*'; symbol.setAttribute('aria-hidden', 'true');
    return symbol;
  }
  const namespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(namespace, 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor',
    'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) icon.setAttribute(name, value);
  for (const d of paths[kind]) { const path = document.createElementNS(namespace, 'path'); path.setAttribute('d', d); icon.append(path); }
  return icon;
}
