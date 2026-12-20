import { Platform, type KeyboardTypeOptions } from 'react-native';

/**
 * Codes and phone numbers. On an iPad the number pad is a small pad floating over the page (it covered
 * the code boxes), so there it's the full keyboard, opened on the numbers.
 */
const iPad = Platform.OS === 'ios' && Platform.isPad;
export const CODE_KEYS: KeyboardTypeOptions = iPad ? 'numbers-and-punctuation' : 'number-pad';
export const PHONE_KEYS: KeyboardTypeOptions = iPad ? 'numbers-and-punctuation' : 'phone-pad';
