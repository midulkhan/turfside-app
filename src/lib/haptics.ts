/**
 * The app never vibrates the phone: every tap, choice, success and error is silent (owner's decision,
 * 30 Dec 2026). The calls stay in place as markers, so touch feedback could come back from this one file.
 * Don't use `expo-haptics` or `Vibration` anywhere else.
 */
const off = () => {};

export const haptic = { tap: off, select: off, success: off, error: off, warning: off };
