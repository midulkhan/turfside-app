import { Component, type ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { queryClient } from '@/api/query-client';
import { Button, goBack, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/** Keeps a page that breaks from taking the whole app with it: the owner can try again or leave it. */
export class PageGuard extends Component<{ leave: boolean; children: ReactNode }, { error: unknown; busy: boolean }> {
  state: { error: unknown; busy: boolean } = { error: null, busy: false };
  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('Unknown') };
  }
  retry = async () => {
    this.setState({ busy: true });
    // What it showed may be what broke it: get it again first (4 seconds at most).
    queryClient.removeQueries({ type: 'inactive' });
    await Promise.race([queryClient.invalidateQueries().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    this.setState({ error: null, busy: false });
  };
  render() {
    return this.state.error ? <Broken error={this.state.error} leave={this.props.leave} busy={this.state.busy} onRetry={this.retry} /> : this.props.children;
  }
}

function Broken({ error, leave, busy, onRetry }: { error: unknown; leave: boolean; busy: boolean; onRetry: () => void }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + 24, paddingHorizontal: 20, justifyContent: 'center', gap: 10 }}>
      <T size={20} weight="bold" align="center">
        This page didn’t open
      </T>
      <T size={14} color={c.dim} align="center">
        Your bookings and money are safe. Try again, or update the app if it keeps happening.
      </T>
      <Button label="Try again" loading={busy} onPress={onRetry} style={{ marginTop: 10 }} />
      {leave ? <Button kind="outline" label="Go back" onPress={goBack} /> : null}
      {/* For support, when an owner sends a picture of this page. */}
      <T size={11} color={c.subtle} align="center" style={{ marginTop: 8 }}>
        {error instanceof Error ? error.message : String(error)}
      </T>
    </View>
  );
}
