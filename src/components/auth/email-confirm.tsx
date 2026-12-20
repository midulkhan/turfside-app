import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import * as api from '@/features/api/client';
import { ApiError } from '@/features/api/types';
import { errorMessage } from '@/features/session/pending-signup';
import { haptic } from '@/lib/haptics';
import { CODE_KEYS } from '@/lib/keyboard';
import { colors, radius, space } from '@/theme/tokens';
import { createStyles } from '@/theme/styles';

/**
 * "Confirm it's you" for sensitive changes (phone number, deleting the account): emails a 6-digit
 * code to the account's address, then hands ticket + code to `onConfirm`, which sends them with the
 * change itself. The server checks the code belongs to this signed-in account.
 *
 * `canStart` lets the parent hold the button until its own form is valid.
 */
export function EmailConfirm({
  action,
  canStart = true,
  onStartBlocked,
  onConfirm,
  busy,
  error,
  danger,
}: {
  action: string;
  canStart?: boolean;
  onStartBlocked?: () => void;
  onConfirm: (ticket: string, code: string) => void;
  busy: boolean;
  error?: string;
  danger?: boolean;
}) {
  const [ticket, setTicket] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState('');
  const [devCode, setDevCode] = useState('');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string>();
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (left <= 0) return;
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  const send = async () => {
    if (!canStart) {
      onStartBlocked?.();
      return haptic.error();
    }
    setSending(true);
    setSendError(undefined);
    try {
      let res: { email: string; resendIn: number; devCode?: string };
      if (ticket) res = await api.confirmResend(ticket);
      else {
        const started = await api.confirmStart();
        setTicket(started.ticket);
        res = started;
      }
      setSentTo(res.email);
      setDevCode(res.devCode ?? '');
      setCode('');
      setLeft(Math.max(res.resendIn, 30));
    } catch (e) {
      haptic.error();
      // The earlier request ran out: the next tap starts a fresh one.
      if (ticket && e instanceof ApiError && e.code === 'invalid') setTicket(null);
      setSendError(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  if (!ticket)
    return (
      <View style={styles.wrap}>
        {sendError ? (
          <Text variant="label" color={colors.danger}>
            {sendError}
          </Text>
        ) : null}
        <Button label="Email me a code" variant="dark" loading={sending} onPress={send} />
        <Text variant="caption" color={colors.textMuted} align="center">
          To keep your account safe, we’ll email you a 6-digit code to confirm it’s you.
        </Text>
      </View>
    );

  const submit = () => {
    if (code.length !== 6) return haptic.error();
    onConfirm(ticket, code);
  };
  const shown = error ?? sendError;
  return (
    <View style={styles.wrap}>
      <Input
        label="6-digit code"
        hint={`Sent to ${sentTo}. It expires in 10 minutes.`}
        value={code}
        onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
        keyboardType={CODE_KEYS}
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={6}
        returnKeyType="done"
        onSubmitEditing={submit}
        error={shown}
      />
      {devCode && !shown ? (
        <Text variant="caption" color={colors.textMuted}>
          Test code: {devCode}
        </Text>
      ) : null}
      {danger ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: code.length !== 6 || busy }}
          disabled={code.length !== 6 || busy}
          onPress={submit}
          style={({ pressed }) => [styles.dangerBtn, (pressed || busy || code.length !== 6) && styles.dangerDim]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : null}
          <Text variant="bodyStrong" color="#FFFFFF">
            {action}
          </Text>
        </Pressable>
      ) : (
        <Button label={action} variant="dark" loading={busy} disabled={code.length !== 6} onPress={submit} />
      )}
      <Pressable accessibilityRole="button" disabled={left > 0 || sending} onPress={send} style={styles.resend}>
        <Text variant="label" color={left > 0 ? colors.textMuted : colors.limeText}>
          {sending ? 'Sending…' : left > 0 ? `Send a new code in 0:${String(left).padStart(2, '0')}` : 'Send a new code'}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = createStyles(() => ({
  wrap: { gap: space[3] },
  resend: { alignSelf: 'center', minHeight: 40, justifyContent: 'center' },
  dangerBtn: {
    height: 52,
    borderRadius: radius.pill,
    backgroundColor: colors.danger,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[2],
  },
  dangerDim: { opacity: 0.6 },
}));
