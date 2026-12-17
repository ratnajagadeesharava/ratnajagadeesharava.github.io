/** Length inputs shared by the Add piece and Selected sections. */
import { formatBoth, formatLength, MAX_LENGTH_MM, parseLength, type Units } from '../units/length';
import { el, isFocused, uid } from './dom';

/**
 * parseLength rounded to whole mm, plus a plain 0 when zero is allowed (elevation). A length
 * that rounds to 0 is refused unless zero is allowed: a saved plan drops 0-width pieces.
 */
export function parseField(input: string, units: Units, allowZero = false): number | null {
  if (allowZero && /^\s*0*(\.0*)?\s*(mm|cm|m|ft|in|'|")?\s*$/i.test(input) && /0/.test(input)) return 0;
  const mm = parseLength(input, units);
  if (mm === null) return null;
  const r = Math.round(mm);
  return r === 0 && !allowZero ? null : r;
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
  opts: {
    allowZero?: boolean;
    placeholder?: string;
    /** Largest accepted value, mm (default: parseLength's own cap). */
    max?: number;
    extra?: (mm: number) => string | null; onInput?: () => void; onCommit?: (mm: number) => void;
  } = {},
): LengthField {
  const id = uid('len');
  const input = el('input', { id, type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', placeholder: opts.placeholder ?? null });
  const hint = el('small', { class: 'hint', 'aria-live': 'polite' });
  const root = el('div', { class: 'field' }, [el('label', { for: id }, [label]), input, hint]);
  let mm: number | null = null;
  /** The exact value set() showed, and the (rounded) text it showed it as. */
  let exact: { mm: number; text: string } | null = null;
  const max = opts.max ?? MAX_LENGTH_MM;

  function validate(): void {
    const raw = input.value;
    // text untouched since set(): keep the exact stored value, not a re-parse of its rounding
    if (exact && raw === exact.text) mm = exact.mm;
    else {
      exact = null;
      mm = raw.trim() ? parseField(raw, units(), opts.allowZero) : null;
    }
    let msg: string | null = null;
    if (mm !== null && mm > max) msg = `At most ${formatBoth(max)}`;
    else if (mm !== null && opts.extra) msg = opts.extra(mm);
    if (msg) mm = null;
    const bad = raw.trim() !== '' && mm === null;
    input.classList.toggle('invalid', bad);
    input.setAttribute('aria-invalid', String(bad));
    hint.textContent = mm !== null ? formatBoth(mm) : bad ? (msg ?? `Try 7' 2", 86", 218 cm or 2180 mm (at most ${formatBoth(max)})`) : '';
  }

  input.addEventListener('input', () => {
    validate();
    opts.onInput?.();
  });
  input.addEventListener('change', () => {
    validate();
    if (mm !== null) {
      opts.onCommit?.(mm);
      // tidy what was typed into the current units, remembering the exact value behind the text
      input.value = formatLength(mm, units());
      exact = { mm, text: input.value };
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
      // keep the exact stored value, not the rounded text, until the text is edited
      exact = { mm: v, text: input.value };
      validate();
    },
    validate,
    setDisabled(on) {
      input.disabled = on;
    },
  };
}
