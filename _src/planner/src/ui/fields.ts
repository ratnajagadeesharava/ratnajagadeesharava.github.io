/** Length inputs shared by the Add piece and Selected sections. */
import { formatBoth, formatLength, parseLength, type Units } from '../units/length';
import { el, isFocused, uid } from './dom';

/** parseLength, plus a plain 0 when zero is allowed (elevation). */
export function parseField(input: string, units: Units, allowZero = false): number | null {
  if (allowZero && /^\s*0*(\.0*)?\s*(mm|cm|m|ft|in|'|")?\s*$/i.test(input) && /0/.test(input)) return 0;
  const mm = parseLength(input, units);
  return mm === null ? null : Math.round(mm);
}

export interface LengthField {
  root: HTMLElement;
  input: HTMLInputElement;
  /** Parsed mm, or null when invalid. */
  value(): number | null;
  /** Shows mm in the current units (skipped while the user is typing in it). */
  set(mm: number): void;
  /** Re-validates (after a unit change or a cross-field rule changed). */
  validate(): void;
  setDisabled(on: boolean): void;
}

export function lengthField(
  label: string,
  units: () => Units,
  opts: { allowZero?: boolean; placeholder?: string; extra?: (mm: number) => string | null; onInput?: () => void; onCommit?: (mm: number) => void } = {},
): LengthField {
  const id = uid('len');
  const input = el('input', { id, type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', placeholder: opts.placeholder ?? null });
  const hint = el('small', { class: 'hint', 'aria-live': 'polite' });
  const root = el('div', { class: 'field' }, [el('label', { for: id }, [label]), input, hint]);
  let mm: number | null = null;

  function validate(): void {
    const raw = input.value;
    mm = raw.trim() ? parseField(raw, units(), opts.allowZero) : null;
    const extra = mm !== null && opts.extra ? opts.extra(mm) : null;
    if (extra) mm = null;
    const bad = raw.trim() !== '' && mm === null;
    input.classList.toggle('invalid', bad);
    input.setAttribute('aria-invalid', String(bad));
    hint.textContent = mm !== null ? formatBoth(mm) : bad ? (extra ?? 'Try 7\' 2", 86", 218 cm or 2180 mm') : '';
  }

  input.addEventListener('input', () => {
    validate();
    opts.onInput?.();
  });
  input.addEventListener('change', () => {
    validate();
    if (mm !== null) {
      opts.onCommit?.(mm);
      // tidy what was typed into the current units
      input.value = formatLength(mm, units());
    }
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') input.blur();
  });

  return {
    root,
    input,
    value: () => mm,
    set(v) {
      if (isFocused(input)) return;
      input.value = v === 0 ? '0' : formatLength(v, units());
      validate();
      // keep the exact stored value, not the rounded text
      mm = v;
      hint.textContent = formatBoth(v);
    },
    validate,
    setDisabled(on) {
      input.disabled = on;
    },
  };
}
