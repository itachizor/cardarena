// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { preserveTableFocus } from '../src/features/game/shared/table-focus.js';

it('restores the focused game control after redraw without moving focus from another surface', () => {
  const table = document.createElement('div');
  const outside = document.createElement('button');
  document.body.append(table, outside);
  try {
    table.innerHTML = '<button data-testid="draw">Draw</button>';
    table.querySelector('button')!.focus();
    const restore = preserveTableFocus(table);
    table.innerHTML = '<button data-testid="draw">Draw</button>';
    restore();
    expect(document.activeElement).toBe(table.firstElementChild);

    outside.focus();
    const restoreOutside = preserveTableFocus(table);
    table.innerHTML = '<button data-testid="draw">Draw again</button>';
    restoreOutside();
    expect(document.activeElement).toBe(outside);
  } finally {
    table.remove();
    outside.remove();
  }
});
