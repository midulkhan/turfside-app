import { useState } from 'react';
import { View } from 'react-native';

import { useIsStaff } from '@/api/queries';
import { Empty, Header, TabBar } from '@/ui/kit';
import { usePageName } from '@/ui/page';
import { AppHeader } from '@/ui/parts';
import { DailySummary } from '@/ui/reports/daily-summary';
import { StatsReport } from '@/ui/reports/stats';
import { useTheme } from '@/ui/theme';

/** Reports: the daily summary (money in, what's owed) and the stats (trends, busiest hours). Not for limited staff. */
export default function Reports() {
  const { c } = useTheme();
  const staff = useIsStaff();
  const asTab = usePageName() === 'stats'; // a tab on iPad and Mac
  const [tab, setTab] = useState<'summary' | 'stats'>('summary');
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {asTab ? <AppHeader title="Reports" eyebrow="Daily summary and stats" /> : <Header title="Reports" />}
      {staff ? (
        <Empty title="Owner only" body="Ask the turf owner for full access to see reports." />
      ) : (
        <>
          <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
            <TabBar
              items={[
                { key: 'summary', label: 'Daily summary' },
                { key: 'stats', label: 'Stats' },
              ]}
              value={tab}
              onChange={setTab}
            />
          </View>
          {tab === 'summary' ? <DailySummary /> : <StatsReport />}
        </>
      )}
    </View>
  );
}
