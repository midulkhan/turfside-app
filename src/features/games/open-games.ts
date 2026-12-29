import { router } from 'expo-router';

export type GamesTabKey = 'players' | 'opponents' | 'host' | 'mine';
export const GAMES_TABS: GamesTabKey[] = ['players', 'opponents', 'host', 'mine'];

/**
 * Open the Games tab on one of its four sections, from anywhere. Goes back to the tabs already
 * underneath instead of stacking a second copy of them. `host`: which of the two forms to show.
 */
export function openGames(tab: GamesTabKey = 'players', host?: 'open' | 'booked') {
  router.dismissTo({ pathname: '/games', params: { tab, ...(host ? { host } : {}) } });
}
