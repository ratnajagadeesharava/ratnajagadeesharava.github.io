/**
 * The navigation bar over the 3D view (shown on phones, where the panel is a bottom sheet):
 * Top, Orbit, Walk and Drive, one tap each, so moving around never needs the panel. Drive runs
 * in Top or Orbit (switching between them keeps driving), so Drive from Walk goes back to
 * Orbit first, and Walk turns Drive off.
 */
import type { View } from '../views/views';

interface DockViewer {
  view(): View;
  setView(v: View): Promise<void> | void;
  onView(fn: (v: View) => void): () => void;
}

interface DockDrive {
  enabled(): boolean;
  enable(on: boolean): void;
  onChange(fn: () => void): () => void;
}

export interface NavDockContext {
  viewer: DockViewer;
  /** Loads the drive chunk (Drive's first tap). */
  loadDrive(): Promise<DockDrive>;
  /** Runs when the drive chunk fails to load. */
  onDriveError?(err: unknown): void;
}

const VIEWS: [View, string, string][] = [
  ['top', 'Top', 'Plan view from above'],
  ['orbit', 'Orbit', 'Turn around the flat'],
  ['walk', 'Walk', 'Walk at eye height: left thumb moves, drag on the right to look'],
];

export function mountNavDock(host: HTMLElement, ctx: NavDockContext): { root: HTMLElement; attach(d: DockDrive): void } {
  const root = document.createElement('nav');
  root.className = 'nav-dock';
  root.setAttribute('aria-label', 'Move around');
  let drive: DockDrive | null = null;

  const button = (text: string, title: string, onclick: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', onclick);
    root.append(b);
    return b;
  };

  const viewBtns = VIEWS.map(([v, text, title]) =>
    button(text, title, () => {
      // driving goes on in Top and Orbit; Walk is on foot
      if (v === 'walk' && drive?.enabled()) drive.enable(false);
      void ctx.viewer.setView(v);
    }),
  );
  const driveBtn = button('Drive', 'Drive a body through the floor: drag a finger to steer', () => {
    ctx
      .loadDrive()
      .then(async (d) => {
        attach(d);
        if (d.enabled()) {
          d.enable(false);
          return;
        }
        if (ctx.viewer.view() === 'walk') await ctx.viewer.setView('orbit');
        d.enable(true);
      })
      .catch((err: unknown) => ctx.onDriveError?.(err));
  });

  /** Follows a drive loaded elsewhere too (the panel's Drive button, C). */
  function attach(d: DockDrive) {
    if (drive) return;
    drive = d;
    d.onChange(sync);
    sync();
  }
  function sync() {
    const driving = drive?.enabled() ?? false;
    const v = ctx.viewer.view();
    VIEWS.forEach(([id], i) => viewBtns[i]!.setAttribute('aria-pressed', String(id === v)));
    driveBtn.setAttribute('aria-pressed', String(driving));
  }
  ctx.viewer.onView(sync);
  sync();
  host.append(root);
  return { root, attach };
}
