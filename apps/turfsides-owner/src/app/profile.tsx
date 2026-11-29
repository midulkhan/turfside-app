import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { Camera, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import * as api from '@/api/client';
import { qk, useDevices, useSettings, useTournaments } from '@/api/queries';
import { useSession } from '@/api/session';
import { uploadPhoto } from '@/api/uploads';
import { useVenue } from '@/api/venue';
import { ago, initials } from '@/lib/format';
import { Avatar, Badge, Button, Card, Field, Header, Sheet, T } from '@/ui/kit';
import { Switch } from '@/ui/switch';
import { useTheme } from '@/ui/theme';

/** Profile & security, like the website's profile page: photo, details, mobile number, password, 2-step, devices, turfs. */
export default function Profile() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user, setUser } = useSession();
  const { venues } = useVenue();
  const tours = useTournaments();
  const settings = useSettings();
  const devices = useDevices();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const ok = (text: string) => setNote({ ok: true, text });
  const fail = (e: Error) => setNote({ ok: false, text: e.message });

  // ── Photo ──
  const [uploading, setUploading] = useState(false);
  const pickPhoto = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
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
  const photoMenu = () =>
    Alert.alert('Profile photo', undefined, [
      { text: 'Choose a photo', onPress: () => void pickPhoto() },
      ...(user?.avatarUrl
        ? [{ text: 'Remove photo', style: 'destructive' as const, onPress: () => void api.removeAvatar().then(setUser, fail) }]
        : []),
      { text: 'Cancel', style: 'cancel' as const },
    ]);

  // ── Details ──
  const [name, setName] = useState(user?.name ?? '');
  const saveName = useMutation({ mutationFn: () => api.updateName(name.trim()), onSuccess: (u) => (setUser(u), ok('Details saved.')), onError: fail });

  // ── Mobile number (SMS code) ──
  const [phoneSheet, setPhoneSheet] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [pw, setPw] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState<{ devCode?: string } | null>(null);
  const phoneStart = useMutation({ mutationFn: () => api.phoneStart(newPhone.trim(), pw), onSuccess: (r) => setCodeSent(r), onError: fail });
  const phoneVerify = useMutation({
    mutationFn: () => api.phoneVerify(newPhone.trim(), code.trim()),
    onSuccess: (u) => {
      setUser(u);
      setPhoneSheet(false);
      setCodeSent(null);
      setCode('');
      setPw('');
      ok('Mobile number changed.');
    },
    onError: fail,
  });

  // ── Security ──
  const [askPw, setAskPw] = useState(false);
  const [offPw, setOffPw] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const twoFactor = useMutation({
    mutationFn: (b: { twoFactor: boolean; password?: string }) => api.putSettings(b),
    onSuccess: (s) => {
      qc.setQueryData(qk.settings, s);
      setAskPw(false);
      setOffPw('');
      ok(s.twoFactor ? '2-step sign-in is on. We’ll email you a code when you sign in.' : '2-step sign-in is off.');
    },
    onError: fail,
  });
  const changePw = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: (r) => {
      setCurrent('');
      setNext('');
      setAgain('');
      void qc.invalidateQueries({ queryKey: qk.devices });
      ok(`Password changed.${r.signedOut ? ` ${r.signedOut} other device${r.signedOut === 1 ? '' : 's'} signed out.` : ''}`);
    },
    onError: fail,
  });
  const signOutOne = useMutation({ mutationFn: api.signOutDevice, onSuccess: () => qc.invalidateQueries({ queryKey: qk.devices }) });
  const signOutOthers = useMutation({
    mutationFn: api.signOutOthers,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: qk.devices });
      ok(`${r.signedOut} other device${r.signedOut === 1 ? '' : 's'} signed out.`);
    },
  });

  const live = venues.filter((v) => v.status === 'published').length;
  const rated = venues.filter((v) => v.reviewCount > 0);
  const reviewCount = rated.reduce((n, v) => n + v.reviewCount, 0);
  const rating = reviewCount ? rated.reduce((n, v) => n + v.rating * v.reviewCount, 0) / reviewCount : null;
  const pwProblem = next && next.length < 8 ? 'At least 8 characters.' : again && again !== next ? 'The two passwords don’t match.' : null;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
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
              TURFSIDES OWNER
            </T>
            <T size={20} weight="semibold">
              {user?.name}
            </T>
            <T size={13} color={c.dim}>
              Turf owner
            </T>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignSelf: 'stretch', marginTop: 6 }}>
            <Stat label="Turfs" value={String(venues.length)} sub={`${live} live`} />
            <Stat label="Rating" value={rating ? rating.toFixed(1) : '—'} sub={`${reviewCount} review${reviewCount === 1 ? '' : 's'}`} />
            <Stat label="Tournaments" value={String(tours.data?.length ?? 0)} sub="hosted" />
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
          <Field label="Account type" value="Turf owner" editable={false} />
          <Button label="Save details" loading={saveName.isPending} disabled={name.trim().length < 2 || name.trim() === user?.name} onPress={() => saveName.mutate()} />
        </Card>

        <Card style={{ gap: 12 }}>
          <View>
            <T weight="semibold">Security</T>
            <T size={12} color={c.dim}>
              Protect the account that runs your turfs and payouts.
            </T>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <T weight="semibold">2-step sign-in</T>
              <T size={12} color={c.dim}>
                {settings.data?.hasEmail === false ? 'Add an email to turn this on.' : 'A code is emailed to you each time you sign in.'}
              </T>
            </View>
            <Switch
              accessibilityLabel="2-step sign-in"
              value={!!settings.data?.twoFactor}
              disabled={!settings.data || twoFactor.isPending || settings.data.hasEmail === false}
              onValueChange={(on) => (on ? twoFactor.mutate({ twoFactor: true }) : setAskPw(true))}
            />
          </View>
          <View style={{ height: 1, backgroundColor: c.line }} />
          <T weight="semibold">Change password</T>
          <Field label="Current password" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" textContentType="password" />
          <Field label="New password" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" textContentType="newPassword" hint="At least 8 characters." />
          <Field label="Repeat new password" value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" error={pwProblem} />
          <T size={12} color={c.dim}>
            Changing it signs out your other devices.
          </T>
          <Button label="Update password" loading={changePw.isPending} disabled={!current || next.length < 8 || next !== again} onPress={() => changePw.mutate()} />
        </Card>

        <Card style={{ gap: 10 }}>
          <View>
            <T weight="semibold">Signed-in devices</T>
            <T size={12} color={c.dim}>
              Phones and browsers using your account.
            </T>
          </View>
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
                <Pressable accessibilityRole="button" accessibilityLabel={`Sign out ${d.device}`} onPress={() => signOutOne.mutate(d.id)} style={{ minHeight: 40, paddingHorizontal: 10, justifyContent: 'center' }}>
                  <T size={13} weight="semibold" color={c.danger}>
                    Sign out
                  </T>
                </Pressable>
              )}
            </View>
          ))}
          {(devices.data ?? []).some((d) => !d.current) ? (
            <Button small kind="outline" label="Sign out every other device" loading={signOutOthers.isPending} onPress={() => signOutOthers.mutate()} />
          ) : null}
        </Card>

        <Card style={{ gap: 4 }}>
          <View style={{ marginBottom: 6 }}>
            <T weight="semibold">Your turfs</T>
            <T size={12} color={c.dim}>
              Listings on your account.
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
              <Badge label={v.status === 'published' ? 'Live' : v.status} tone={v.status === 'published' ? 'success' : v.status === 'draft' ? 'warning' : 'neutral'} />
              <ChevronRight size={18} color={c.dim} />
            </Pressable>
          ))}
        </Card>
      </ScrollView>

      <Sheet visible={askPw} onClose={() => setAskPw(false)} title="Turn off 2-step sign-in?">
        <T color={c.dim}>Enter your password to turn it off.</T>
        <Field label="Password" value={offPw} onChangeText={setOffPw} secureTextEntry autoFocus autoComplete="current-password" />
        <Button kind="danger" label="Turn off" loading={twoFactor.isPending} disabled={!offPw} onPress={() => twoFactor.mutate({ twoFactor: false, password: offPw })} />
      </Sheet>

      <Sheet visible={phoneSheet} onClose={() => (setPhoneSheet(false), setCodeSent(null))} title="Change mobile number">
        {!codeSent ? (
          <>
            <T color={c.dim}>We’ll text a 6-digit code to the new number.</T>
            <Field label="New mobile number" value={newPhone} onChangeText={setNewPhone} keyboardType="phone-pad" placeholder="017XXXXXXXX" autoFocus />
            <Field label="Your password" value={pw} onChangeText={setPw} secureTextEntry autoComplete="current-password" />
            <Button label="Send code" loading={phoneStart.isPending} disabled={newPhone.replace(/\D/g, '').length < 10 || !pw} onPress={() => phoneStart.mutate()} />
          </>
        ) : (
          <>
            <T color={c.dim}>Enter the 6-digit code we sent to {newPhone}.</T>
            {codeSent.devCode ? <T color={c.dim}>Test code: {codeSent.devCode}</T> : null}
            <Field label="Code" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" autoFocus />
            <Button label="Change number" loading={phoneVerify.isPending} disabled={code.length !== 6} onPress={() => phoneVerify.mutate()} />
          </>
        )}
      </Sheet>
    </KeyboardAvoidingView>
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
