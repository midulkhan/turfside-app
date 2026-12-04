import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Alert, Platform } from 'react-native';

/**
 * One CSV cell: quoted when it holds a comma, quote or line break. Text starting with = + - @ gets
 * a leading ' so Excel or Sheets never runs it as a formula (a customer name like "=HYPERLINK(…)");
 * numbers are left alone.
 */
const cell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** With a UTF-8 byte order mark first, so Excel shows Bangla names (and ৳) instead of garbled text. */
export const toCsv = (rows: unknown[][]) => '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

/**
 * Save a CSV and open the share sheet (Files, email, WhatsApp…), the phone's version of the
 * website's "Export" download. Web: a normal file download.
 */
export async function shareCsv(name: string, rows: unknown[][]) {
  const text = toCsv(rows);
  if (Platform.OS === 'web') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.download = name;
    a.click();
    return;
  }
  try {
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this phone.');
    const file = new File(Paths.cache, name);
    if (file.exists) file.delete();
    file.create();
    file.write(text);
    await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: name, UTI: 'public.comma-separated-values-text' });
  } catch (e) {
    Alert.alert('Couldn’t export', e instanceof Error ? e.message : 'Try again.');
  }
}
