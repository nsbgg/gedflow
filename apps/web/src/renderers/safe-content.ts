/** Escape data at the HTML/SVG boundary, including attribute delimiters. */
export function escapeMarkup(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

/** Images may be web URLs or embedded raster images; never executable schemes/SVG. */
export function safeImageUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const url = value.trim();
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(url)) return url;
  try {
    const parsed = new URL(url, 'https://gedflow.invalid/');
    return ['http:', 'https:', 'blob:'].includes(parsed.protocol) ? url : '';
  } catch { return ''; }
}
