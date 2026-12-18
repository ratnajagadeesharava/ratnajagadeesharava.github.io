/** The floor page (/planner/): the whole floor, its layouts under 'planner.v1'. */
import { boot } from '../main';
import { FLOOR } from '../plan/floor';

/** One line at the foot of Layouts: the F006 page. */
function f006Link(): HTMLElement {
  const p = document.createElement('p');
  p.className = 'hint page-link';
  const a = document.createElement('a');
  a.href = `${import.meta.env.BASE_URL}f006/`;
  a.textContent = 'F006 →';
  p.append(a);
  return p;
}

boot(FLOOR, { layoutsFooter: f006Link });
