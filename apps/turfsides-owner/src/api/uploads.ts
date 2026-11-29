import { File, UploadType } from 'expo-file-system';
import { Platform } from 'react-native';

import { compressImage, PRESETS } from '@/lib/images';

import * as api from './client';
import { ApiError } from './types';

/** Where uploaded photos are served from when the API doesn't say (images.turfsides.com/<key>). */
const PHOTO_BASE = (process.env.EXPO_PUBLIC_PHOTO_BASE_URL || 'https://images.turfsides.com').replace(/\/+$/, '');

/** PUT the file to the signed R2 URL (a native binary upload on phones, so the length matches the signature). */
async function putFile(uri: string, url: string, headers: Record<string, string>) {
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    return (await fetch(url, { method: 'PUT', headers, body: blob })).status;
  }
  // Foreground session: the owner waits on this screen anyway, and expo-file-system 58.0.15's background
  // session crashes on iOS when it's first created from this call (Swift executor check → SIGTRAP).
  const res = await new File(uri).upload(url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    headers,
    mimeType: headers['Content-Type'],
    sessionType: 'foreground',
  });
  return res.status;
}

/**
 * Compress (WebP, max 1600 px for turf/tournament photos, 640 px for the profile photo) → signed URL
 * from the API → PUT straight to Cloudflare R2, with retries. Returns the key and its public URL.
 */
export async function uploadPhoto(purpose: 'venue' | 'avatar', uri: string, attempts = 3): Promise<{ key: string; url: string }> {
  const img = await compressImage(uri, purpose === 'avatar' ? PRESETS.avatar : PRESETS.photo);
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const ticket = await api.requestUpload({ purpose, contentType: 'image/webp', size: img.bytes });
      const status = await putFile(img.uri, ticket.uploadUrl, ticket.headers);
      if (status >= 200 && status < 300) return { key: ticket.key, url: ticket.publicUrl ?? `${PHOTO_BASE}/${ticket.key}` };
      lastError = new ApiError(status >= 500 ? 'network' : 'invalid', `The photo upload was rejected (${status}). Please try again.`);
      if (status < 500 && status !== 403) break;
    } catch (e) {
      lastError = e instanceof ApiError ? e : new ApiError('network', 'Couldn’t upload the photo. Check your connection.');
      if (e instanceof ApiError && e.code !== 'network') break;
    }
    await new Promise((r) => setTimeout(r, 600 * 2 ** i + Math.random() * 300));
  }
  throw lastError instanceof Error ? lastError : new ApiError('network', 'Couldn’t upload the photo. Check your connection.');
}
