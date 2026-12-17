export type Units = 'imperial' | 'metric';

const MM_PER_FT = 304.8;
const MM_PER_IN = 25.4;
/** The longest width, depth or arm a piece may have (mm); serialize clamps to the same. */
export const MAX_LENGTH_MM = 12000;
/** The tallest a piece may be, and the highest it may sit (mm); serialize clamps to the same. */
export const MAX_HEIGHT_MM = 5000;
const MAX_MM = MAX_LENGTH_MM;

const NUM = '(\\d+(?:\\.\\d+)?|\\.\\d+)';
const FT_IN = new RegExp(`^${NUM}\\s*(?:'|ft)\\s*(?:${NUM}\\s*(?:"|in)?)?$`);
const SINGLE = new RegExp(`^${NUM}\\s*(mm|cm|m|ft|in|'|")?$`);

/** Parse a length into millimetres, or null if invalid or out of range. */
export function parseLength(input: string, units: Units): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  let mm: number;
  const fi = FT_IN.exec(s);
  if (fi) {
    mm = Number(fi[1]) * MM_PER_FT + (fi[2] ? Number(fi[2]) * MM_PER_IN : 0);
  } else {
    const m = SINGLE.exec(s);
    if (!m) return null;
    const v = Number(m[1]);
    const u = m[2] ?? (units === 'imperial' ? 'ft' : 'cm');
    const factor: Record<string, number> = {
      mm: 1,
      cm: 10,
      m: 1000,
      ft: MM_PER_FT,
      "'": MM_PER_FT,
      in: MM_PER_IN,
      '"': MM_PER_IN,
    };
    mm = v * (factor[u] ?? NaN);
  }
  if (!Number.isFinite(mm) || mm <= 0 || mm > MAX_MM) return null;
  return mm;
}

export function formatLength(mm: number, units: Units): string {
  if (units === 'imperial') {
    const totalIn = Math.round(mm / MM_PER_IN);
    const ft = Math.floor(totalIn / 12);
    return `${ft}' ${totalIn - ft * 12}"`;
  }
  const cm = mm / 10;
  return cm < 10 ? `${cm.toFixed(1)} cm` : `${Math.round(cm)} cm`;
}

export function formatBoth(mm: number): string {
  return `${formatLength(mm, 'imperial')} · ${formatLength(mm, 'metric')}`;
}
