import { useEffect } from 'react';
import { View } from 'react-native';

import { openGames } from '@/features/games/open-games';
import { colors } from '@/theme/tokens';

/** The old "Join a squad" screen is now Games ▸ Players. Older links and notifications still open it. */
export default function JoinSquad() {
  useEffect(() => openGames('players'), []);
  return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
}
