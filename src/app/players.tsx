import { useEffect } from 'react';
import { View } from 'react-native';

import { openGames } from '@/features/games/open-games';
import { colors } from '@/theme/tokens';

/** The old "Find players" screen is now Games ▸ Host ▸ From a slot I booked. Older links still open it. */
export default function FindPlayers() {
  useEffect(() => openGames('host', 'booked'), []);
  return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
}
