import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { NavigationIcon, type NavigationIconName } from './navigation-icon';
it('uses the approved 16-coordinate navigation shapes, including the settings gear', () => {
  const names: NavigationIconName[] = ['home', 'library', 'analysis', 'data', 'strategy', 'settings'];
  const view = render(<>{names.map(name => <NavigationIcon key={name} name={name}/>)}</>);
  const icons = view.container.querySelectorAll('svg');
  expect(icons).toHaveLength(6);
  icons.forEach(icon => { expect(icon).toHaveAttribute('viewBox', '0 0 16 16'); expect(icon).toHaveAttribute('width', '16'); expect(icon).toHaveAttribute('height', '16'); expect(icon).toHaveAttribute('stroke-width', '1'); });
  expect(icons[0].querySelector('path')).toHaveAttribute('d', expect.stringContaining('M2 6.6667L8 2'));
  expect(icons[5].querySelector('circle')).toHaveAttribute('r', '3.3333');
});
