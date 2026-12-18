/**
 * Just enough of a DOM for the panel's form code (el(), lengthField, pieceForm, mountSelected,
 * showBanner) to run under Node. Focus, blur and the change-on-blur rule behave like a browser's.
 */
class FakeClassList {
  private set = new Set<string>();
  add(...c: string[]) {
    c.forEach((x) => this.set.add(x));
  }
  remove(...c: string[]) {
    c.forEach((x) => this.set.delete(x));
  }
  contains(c: string) {
    return this.set.has(c);
  }
  toggle(c: string, on?: boolean) {
    const want = on ?? !this.set.has(c);
    if (want) this.set.add(c);
    else this.set.delete(c);
    return want;
  }
  toString() {
    return [...this.set].join(' ');
  }
}

export class FakeElement extends EventTarget {
  readonly tagName: string;
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  classList = new FakeClassList();
  style: Record<string, string> & { setProperty(k: string, v: string): void; removeProperty(k: string): void };
  hidden = false;
  disabled = false;
  checked = false;
  open = false;
  value = '';
  private text = '';
  private focusValue: string | null = null;

  constructor(tag: string) {
    super();
    this.tagName = tag.toUpperCase();
    const style: Record<string, string> = {};
    this.style = Object.assign(style, {
      setProperty: (k: string, v: string) => void (style[k] = v),
      removeProperty: (k: string) => void delete style[k],
    });
  }
  get className() {
    return this.classList.toString();
  }
  set className(v: string) {
    this.classList = new FakeClassList();
    v.split(/\s+/).filter(Boolean).forEach((c) => this.classList.add(c));
  }
  setAttribute(k: string, v: string) {
    this.attributes.set(k, v);
    if (k === 'class') this.className = v;
    if (k === 'value') this.value = v;
  }
  getAttribute(k: string) {
    return this.attributes.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attributes.delete(k);
  }
  append(...nodes: (FakeElement | string)[]) {
    for (const n of nodes) {
      if (typeof n === 'string') {
        this.text += n;
        continue;
      }
      n.parent?.removeChild(n);
      n.parent = this;
      this.children.push(n);
      // a <select> takes its first option's value
      if (this.tagName === 'SELECT' && !this.value && n.tagName === 'OPTION') this.value = n.value;
    }
  }
  replaceChildren(...nodes: (FakeElement | string)[]) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.text = '';
    this.append(...nodes);
  }
  removeChild(n: FakeElement) {
    this.children = this.children.filter((c) => c !== n);
    n.parent = null;
  }
  remove() {
    this.parent?.removeChild(this);
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.children = [];
    this.text = v;
  }
  contains(n: FakeElement | null): boolean {
    return n === this || this.all().includes(n as FakeElement);
  }
  /** Every descendant (depth first). */
  all(): FakeElement[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  querySelector(sel: string): FakeElement | null {
    // supports ':scope > .cls', '.cls' and 'tag'
    const direct = sel.startsWith(':scope >');
    const s = sel.replace(':scope >', '').trim();
    const match = (e: FakeElement) => (s.startsWith('.') ? e.classList.contains(s.slice(1)) : e.tagName === s.toUpperCase());
    return (direct ? this.children : this.all()).find(match) ?? null;
  }
  focus() {
    const doc = fakeDocument();
    if (doc.activeElement === this) return;
    (doc.activeElement as FakeElement | null)?.blur();
    doc.activeElement = this;
    this.focusValue = this.value;
  }
  blur() {
    const doc = fakeDocument();
    if (doc.activeElement !== this) return;
    doc.activeElement = null;
    const changed = this.focusValue !== null && this.focusValue !== this.value;
    this.focusValue = null;
    // a select fires change when picked, not again on blur
    if (changed && this.tagName !== 'SELECT') this.dispatchEvent(new Event('change'));
  }
  /** Types into the field like a user: focuses, replaces the text, fires input. */
  type(text: string) {
    this.focus();
    this.value = text;
    this.dispatchEvent(new Event('input'));
  }
  click() {
    this.dispatchEvent(new Event('click'));
  }
}

interface FakeDocument {
  activeElement: FakeElement | null;
  createElement(tag: string): FakeElement;
}

let doc: FakeDocument | null = null;
function fakeDocument(): FakeDocument {
  return doc!;
}

/** Installs a fresh fake document on globalThis; returns it. */
export function installFakeDom(): FakeDocument {
  doc = { activeElement: null, createElement: (tag: string) => new FakeElement(tag) };
  (globalThis as unknown as { document: FakeDocument }).document = doc;
  return doc;
}

export function uninstallFakeDom(): void {
  delete (globalThis as unknown as { document?: FakeDocument }).document;
  doc = null;
}

/** The first descendant input whose <label> text matches. */
export function fieldByLabel(root: FakeElement, label: string): FakeElement {
  const lab = root.all().find((e) => e.tagName === 'LABEL' && e.textContent.trim() === label);
  if (!lab) throw new Error(`no label ${label}`);
  const id = lab.getAttribute('for');
  const input = root.all().find((e) => e.getAttribute('id') === id);
  if (!input) throw new Error(`no input for ${label}`);
  return input;
}
