/** A tiny element builder: attributes (null/false skip), `on*` functions become listeners. */
type Attr = string | number | boolean | null | undefined | ((ev: Event) => void);
type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, Attr> = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'value' && 'value' in e) (e as HTMLInputElement).value = String(v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

/** A collapsible panel section. */
export function section(title: string, body: Child[], open = true): HTMLDetailsElement {
  return el('details', { class: 'sec', open }, [el('summary', {}, [title]), el('div', { class: 'sec-body' }, body)]);
}

/** Is a form control being edited right now (do not overwrite what the user is typing)? */
export function isFocused(e: Element): boolean {
  return typeof document !== 'undefined' && document.activeElement === e;
}

/** A unique id for label/for pairs. */
let n = 0;
export const uid = (p: string) => `${p}-${++n}`;
