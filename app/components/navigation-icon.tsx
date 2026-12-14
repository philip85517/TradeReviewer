import type { SVGProps } from 'react';

export type NavigationIconName = 'home' | 'library' | 'analysis' | 'data' | 'strategy' | 'settings';
const paths: Record<NavigationIconName, string> = {
  home: 'M2 6.6667L8 2l6 4.6667M3.3333 6v8h3.3334V9.3333h2.6666V14h3.3334V6',
  library: 'M3.3333 2h9.3334v12H3.3333zM5.3333 4.6667h5.3334M5.3333 7.3333h5.3334M5.3333 10h3.3334',
  analysis: 'M2 2v12h12M4 10.6667l3.3333-4 2.6667 2 4-5.3334',
  data: 'M2 4c0-2.6667 12-2.6667 12 0v8c0 2.6667-12 2.6667-12 0zM2 4c0 2.6667 12 2.6667 12 0M2 8c0 2.6667 12 2.6667 12 0',
  strategy: 'M4 2v12M4 4.6667h5.3333A2.6667 2.6667 0 0 1 12 7.3333v4M10 9.3333l2 2 2-2',
  settings: 'M8 2v2M8 12v2M2 8h2M12 8h2M3.7333 3.7333l1.4 1.4M10.8667 10.8667l1.4 1.4M12.2667 3.7333l-1.4 1.4M5.1333 10.8667l-1.4 1.4',
};
export function NavigationIcon({ name, ...props }: SVGProps<SVGSVGElement> & { name: NavigationIconName }) {
  return <svg {...props} width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/>{name === 'settings' && <circle cx="8" cy="8" r="3.3333"/>}</svg>;
}
