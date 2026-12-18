/**
 * The F006 page (/planner/f006/): the same planner on F006 alone. Its layouts are kept apart
 * from the floor page's, under 'planner.f006'. It has no lift, so no Moving day.
 */
import { boot } from '../main';
import { F006 } from '../plan/f006';

boot(F006, {
  storageKey: 'planner.f006',
  movingDayNote: 'Moving day starts at the lift, so it is on the whole-floor page.',
});
