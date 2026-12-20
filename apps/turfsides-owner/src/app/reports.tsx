import { useState } from 'react';
import { View } from 'react-native';

import { useIsStaff } from '@/api/queries';
import { Empty, Header, TabBar } from '@/ui/kit';
import { DailySummary } from '@/ui/reports/daily-summary';
import { StatsReport } from '@/ui/reports/stats';
import { useTheme } from '@/ui/theme';

/** Reports: the daily summary (money in, what's owed) and the stats (trends, busiest hours). Not for limited staff. */
export default function Reports() {
  const { c } = useTheme();
  const staff = useIsStaff();
  const [tab, setTab] = useState<'summary' | 'stats'>('summary');
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Reports" />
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
