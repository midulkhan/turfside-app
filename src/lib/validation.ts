/** Client-side validation is for UX only — the server re-validates everything. */
export const isBdMobile = (digits: string) => /^1[3-9]\d{8}$/.test(digits);
/** Trimmed and lower-cased, invisible characters removed (the server normalises the same way and more). */
export const cleanEmail = (v: string) =>
  v
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
    .trim()
    .toLowerCase();
export const isEmail = (v: string) => {
  const e = cleanEmail(v);
  return e.length <= 254 && /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(e);
};
export const isName = (v: string) => v.trim().length >= 2 && v.trim().length <= 80;
