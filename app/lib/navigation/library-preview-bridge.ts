export type LibraryReturnPath = '/trades';

export function homeHref(search: string, path: LibraryReturnPath = '/trades'): string {
  if (path !== '/trades') throw new Error('Invalid library return path');
  const params = new URLSearchParams(search);
  params.set('view', 'simulation');
  return `/home?${new URLSearchParams({ returnTo: `${path}?${params}` })}`;
}

export function previewReturn(search: string): string | null {
  const value = new URLSearchParams(search).get('returnTo');
  if (!value || /%(?![\da-fA-F]{2})/.test(value)) return null;
  if (/^\/trades\?[^#]*$/.test(value) && new URLSearchParams(value.split('?')[1]).get('view') === 'simulation') return value;
  return null;
}
