declare module 'pngjs' {
  export const PNG: { sync: { read(b: Buffer): { width: number; height: number; data: Buffer } } };
}
