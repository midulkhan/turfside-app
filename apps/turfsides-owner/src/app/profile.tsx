import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { Camera, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as api from '@/api/client';
import { qk, useDevices, useIsStaff, useRole, useTournaments } from '@/api/queries';
import { useSession } from '@/api/session';
import { uploadPhoto } from '@/api/uploads';
import { useVenue } from '@/api/venue';
import { ago, initials } from '@/lib/format';
import { Avatar, Badge, Button, Card, ErrorNote, Field, Header, Loading, Sheet, T, KeyboardScreen } from '@/ui/kit';
import { confirmDelete } from '@/ui/confirm';
import { useTheme } from '@/ui/theme';

/** A turf's status in the owner's words. */
const STATUS: Record<string, string> = { published: 'Live', draft: 'Draft', pending: 'In review', suspended: 'Paused' };

/** Profile & security, like the website's profile page: photo, details, mobile number, signed-in devices, turfs. No password: sign-in is by emailed code. */
export default function Profile() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user, setUser, signOut } = useSession();
  const { venues } = useVenue();
  const tours = useTournaments();
  // Staff work for an owner: the turfs and tournaments are the owner's to manage.
  const staff = useIsStaff();
  const member = useRole().data?.role === 'staff'; // with or without full access: the turfs aren't theirs
  const devices = useDevices();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const ok = (text: string) => setNote({ ok: true, text });
  const fail = (e: Error) => setNote({ ok: false, text: e.message });

  // ── Photo ──
  const [uploading, setUploading] = useState(false);
  const pickPhoto = async () => {
    let r: ImagePicker.ImagePickerResult;
    try {
      r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
    } catch (e) {
      return fail(e as Error);
    }
    if (r.canceled || !r.assets[0]) return;
    setUploading(true);
    try {
      const { key } = await uploadPhoto('avatar', r.assets[0].uri);
      setUser(await api.setAvatar(key));
      ok('Photo updated.');
    } catch (e) {
      fail(e as Error);
    } finally {
      setUploading(false);
    }
  };
  // iOS drops a picker or alert presented while another alert is still closing: wait for it to go.
  const afterAlert = (fn: () => void) => void setTimeout(fn, 450);
  // No photo yet: open the library straight away. With one: change or remove.
  const photoMenu = () => {
    if (!user?.avatarUrl) return void pickPhoto();
    Alert.alert('Profile photo', undefined, [
      { text: 'Choose a photo', onPress: () => afterAlert(() => void pickPhoto()) },
      ...(user?.avatarUrl
        ? [
            {
              text: 'Remove photo',
              style: 'destructive' as const,
              onPress: () =>
                afterAlert(() =>
                  confirmDelete({ title: 'Remove your photo?', message: 'Your initials show instead.', action: 'Remove', onConfirm: () => void api.removeAvatar().then(setUser, fail) }),
                ),
            },
          ]
        : []),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  // ── Details ──
  const [name, setName] = useState(user?.name ?? '');
  const saveName = useMutation({ mutationFn: () => api.updateName(name.trim()), onSuccess: (u) => (setUser(u), ok('Details saved.')), onError: fail });

  // ── Mobile number (confirmed with a code emailed to the account) ──
  const [phoneSheet, setPhoneSheet] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState<api.CodeTicket | null>(null);
  // Errors show inside the sheet (the page note is hidden behind it).
  const [sheetError, setSheetError] = useState<string | null>(null);
  const closePhone = () => (setPhoneSheet(false), setCodeSent(null), setCode(''), setSheetError(null));
  const phoneStart = useMutation({ mutationFn: api.confirmStart, onMutate: () => setSheetError(null), onSuccess: (r) => setCodeSent(r), onError: (e) => setSheetError(e.message) });
  const phoneVerify = useMutation({
    mutationFn: () => api.changePhone(newPhone.trim(), codeSent!.ticket, code.trim()),
    onSuccess: (u) => {
      setUser(u);
      closePhone();
      ok('Mobile number changed.');
    },
    onMutate: () => setSheetError(null),
    onError: (e) => setSheetError(e.message),
  });

  // ── Delete account (confirmed with a code emailed to the account) ──
  const [delSheet, setDelSheet] = useState(false);
  const [delCode, setDelCode] = useState('');
  const [delSent, setDelSent] = useState<api.CodeTicket | null>(null);
  const [delError, setDelError] = useState<string | null>(null);
  const closeDel = () => (setDelSheet(false), setDelSent(null), setDelCode(''), setDelError(null));
  const delStart = useMutation({ mutationFn: api.confirmStart, onMutate: () => setDelError(null), onSuccess: (r) => setDelSent(r), onError: (e) => setDelError(e.message) });
  const delVerify = useMutation({
    mutationFn: () => api.deleteAccount(delSent!.ticket, delCode.trim()),
    onMutate: () => setDelError(null),
    onSuccess: () => {
      closeDel();
      void signOut(member ? 'Your account is closed. Changed your mind? Sign in again within 90 days to get it back.' : 'Your account is closed and your turfs are off TurfSides. Changed your mind? Sign in again within 90 days to get them back.');
    },
    onError: (e) => setDelError(e.message),
  });
  // No popup first: the sheet says what happens, and nothing is deleted without the emailed code.
  const deleteWarning = member
    ? 'You leave the team you work for and are signed out at once. Your account and its details are erased after 90 days. Sign in before then to keep it.'
    : 'Your turfs come off TurfSides at once, walk-ins still to come are cancelled, and you and your staff are signed out. Your account and its details are erased after 90 days. Sign in before then to get it back; your turfs are then checked again before they go live. Past bookings and payouts stay in our records.';

  const signOutOne = useMutation({ mutationFn: api.signOutDevice, onSuccess: () => qc.invalidateQueries({ queryKey: qk.devices }), onError: fail });
  const signOutOthers = useMutation({
    mutationFn: api.signOutOthers,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk.devices });
      ok(`${r.signedOut} other device${r.signedOut === 1 ? '' : 's'} signed out.`);
    },
    onError: fail,
  });

  const live = venues.filter((v) => v.status === 'published').length;
  const rated = venues.filter((v) => v.reviewCount > 0);
  const reviewCount = rated.reduce((n, v) => n + v.reviewCount, 0);
  const rating = reviewCount ? rated.reduce((n, v) => n + v.rating * v.reviewCount, 0) / reviewCount : null;

  return (
    <KeyboardScreen style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Profile & security" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 12 }} keyboardShouldPersistTaps="handled">
        <Card style={{ alignItems: 'center', gap: 10, paddingVertical: 20 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Change profile photo" onPress={photoMenu}>
            {user?.avatarUrl ? (
              <Image source={{ uri: user.avatarUrl }} style={{ width: 84, height: 84, borderRadius: 42 }} contentFit="cover" />
            ) : (
              <Avatar text={initials(user?.name ?? '')} size={84} tone="lime" />
            )}
            <View style={{ position: 'absolute', right: -2, bottom: -2, width: 30, height: 30, borderRadius: 15, backgroundColor: c.hero, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: c.card }}>
              {uploading ? <ActivityIndicator size="small" color="#ffffff" /> : <Camera size={14} color="#ffffff" />}
            </View>
          </Pressable>
          <View style={{ alignItems: 'center' }}>
            <T size={11} weight="semibold" color={c.dim} style={{ letterSpacing: 1.6 }}>
              TURFSIDES PARTNER
            </T>
            <T size={20} weight="semibold">
              {user?.name}
            </T>
            <T size={13} color={c.dim}>
              TurfSides Partner
            </T>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignSelf: 'stretch', marginTop: 6 }}>
            <Stat label="Turfs" value={String(venues.length)} sub={`${live} live`} />
            <Stat label="Rating" value={rating ? rating.toFixed(1) : '—'} sub={`${reviewCount} review${reviewCount === 1 ? '' : 's'}`} />
            {staff ? null : <Stat label="Tournaments" value={String(tours.data?.length ?? 0)} sub="hosted" />}
          </View>
        </Card>

        {note ? (
          <Card tone={note.ok ? 'lime' : 'orange'}>
            <T size={13} color={note.ok ? c.limeText : c.orange}>
              {note.text}
            </T>
          </Card>
        ) : null}

        <Card style={{ gap: 12 }}>
          <View>
            <T weight="semibold">Personal details</T>
            <T size={12} color={c.dim}>
              Shown to your staff and on receipts. Players see your turf’s name, not yours.
            </T>
          </View>
          <Field label="Full name" value={name} onChangeText={setName} autoCapitalize="words" maxLength={80} />
          <Field label="Email" value={user?.email ?? ''} editable={false} hint="Sign-in codes and receipts go here." />
          <View style={{ gap: 6 }}>
            <T size={13} weight="medium" color={c.dim}>
              Mobile number
            </T>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, paddingHorizontal: 14 }}>
              <T style={{ flex: 1 }}>{user?.phone ? `+880 ${user.phone.replace(/^\+?880/, '')}` : '—'}</T>
              <Button small kind="outline" label="Change" onPress={() => setPhoneSheet(true)} />
            </View>
          </View>
          <Field label="Account type" value="TurfSides Partner" editable={false} />
          <Button label="Save details" loading={saveName.isPending} disabled={name.trim().length < 2 || name.trim() === user?.name} onPress={() => saveName.mutate()} />
        </Card>

        <Card style={{ gap: 10 }}>
          <View>
            <T weight="semibold">Signed-in devices</T>
            <T size={12} color={c.dim}>
              Phones and browsers using your account.
            </T>
          </View>
          {devices.isPending ? <Loading /> : null}
          {devices.error && !devices.data ? <ErrorNote error={devices.error} onRetry={() => void devices.refetch()} /> : null}
          {(devices.data ?? []).map((d) => (
            <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
              <View style={{ flex: 1 }}>
                <T weight="semibold">{d.device}</T>
                <T size={12} color={c.dim}>
                  {d.current ? 'This phone' : `Active ${ago(new Date(d.lastActive).toISOString())}`}
                </T>
              </View>
              {d.current ? (
                <Badge label="This phone" tone="lime" />
              ) : (
                <Pressable accessibilityRole="button" accessibilityLabel={`Sign out ${d.device}`} onPress={() => confirmDelete({ title: `Sign out ${d.device}?`, message: 'It will need a code from your email to sign in again.', action: 'Sign out', onConfirm: () => signOutOne.mutate(d.id) })} style={{ minHeight: 40, paddingHorizontal: 10, justifyContent: 'center' }}>
                  <T size={13} weight="semibold" color={c.danger}>
                    Sign out
                  </T>
                </Pressable>
              )}
            </View>
          ))}
          {(devices.data ?? []).some((d) => !d.current) ? (
            <Button small kind="outline" label="Sign out every other device" loading={signOutOthers.isPending} onPress={() =>
                confirmDelete({ title: 'Sign out every other device?', message: 'Only this phone stays signed in.', action: 'Sign out', onConfirm: () => signOutOthers.mutate() })
              }
            />
          ) : null}
        </Card>

        {staff ? null : (
          <Card style={{ gap: 4 }}>
            <View style={{ marginBottom: 6 }}>
              <T weight="semibold">Your turfs</T>
              <T size={12} color={c.dim}>
                {member ? 'The turfs you work on.' : 'Listings on your account.'}
              </T>
            </View>
            {venues.map((v) => (
              <Pressable
                key={v.id}
                accessibilityRole="button"
                onPress={() => router.push({ pathname: '/turf/[id]', params: { id: v.id } })}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 }}
              >
                <View style={{ flex: 1 }}>
                  <T weight="semibold">{v.name}</T>
                  <T size={12} color={c.dim}>
                    {v.area}
                  </T>
                </View>
                <Badge label={STATUS[v.status] ?? v.status} tone={v.status === 'published' ? 'success' : v.status === 'draft' ? 'warning' : 'neutral'} />
                <ChevronRight size={18} color={c.dim} />
              </Pressable>
            ))}
          </Card>
        )}

        <Card style={{ gap: 10 }}>
          <View>
            <T weight="semibold">Delete account</T>
            <T size={12} color={c.dim}>
              {member
                ? 'Erase your account and leave the team you work for.'
                : 'Erase your account and take your turfs off TurfSides. Players’ past bookings and your payout history stay in our records.'}
            </T>
          </View>
          <Button small kind="outline" label="Delete account" onPress={() => setDelSheet(true)} />
        </Card>
      </ScrollView>

      <Sheet visible={delSheet} onClose={closeDel} title="Delete account">
        {!delSent ? (
          <>
            <T color={c.dim}>{deleteWarning}</T>
            <T color={c.dim}>To confirm it’s you, we’ll email a 6-digit code to {user?.email ?? 'your account email'}.</T>
            <Button label="Send code" loading={delStart.isPending} onPress={() => delStart.mutate()} />
          </>
        ) : (
          <>
            <T color={c.dim}>Enter the 6-digit code we sent to {delSent.email}. Your account closes straight away.</T>
            {delSent.devCode ? <T color={c.dim}>Test code: {delSent.devCode}</T> : null}
            <Field label="Code" value={delCode} onChangeText={(t) => setDelCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" autoFocus />
            <Button kind="danger" label="Delete my account" loading={delVerify.isPending} disabled={delCode.length !== 6} onPress={() => delVerify.mutate()} />
          </>
        )}
        {delError ? (
          <T size={13} color={c.danger}>
            {delError}
          </T>
        ) : null}
      </Sheet>

      <Sheet visible={phoneSheet} onClose={closePhone} title="Change mobile number">
        {!codeSent ? (
          <>
            <T color={c.dim}>To confirm it’s you, we’ll email a 6-digit code to your account email.</T>
            <Field label="New mobile number" value={newPhone} onChangeText={setNewPhone} keyboardType="phone-pad" placeholder="017XXXXXXXX" autoFocus />
            <Button label="Send code" loading={phoneStart.isPending} disabled={newPhone.replace(/\D/g, '').length < 10} onPress={() => phoneStart.mutate()} />
          </>
        ) : (
          <>
            <T color={c.dim}>Enter the 6-digit code we sent to {codeSent.email}.</T>
            {codeSent.devCode ? <T color={c.dim}>Test code: {codeSent.devCode}</T> : null}
            <Field label="Code" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" autoFocus />
            <Button label="Change number" loading={phoneVerify.isPending} disabled={code.length !== 6} onPress={() => phoneVerify.mutate()} />
          </>
        )}
        {sheetError ? (
          <T size={13} color={c.danger}>
            {sheetError}
          </T>
        ) : null}
      </Sheet>
    </KeyboardScreen>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: c.chip, borderRadius: 14, padding: 12 }}>
      <T size={12} color={c.dim}>
        {label}
      </T>
      <T size={18} weight="bold">
        {value}
      </T>
      <T size={11} color={c.dim}>
        {sub}
      </T>
    </View>
  );
}
