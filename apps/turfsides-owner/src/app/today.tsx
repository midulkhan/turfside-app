import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { DaySchedule } from '@/ui/day-schedule';
import { BackButton, TurfPicker } from '@/ui/parts';

/** The day sheet (Schedule): the same schedule Home opens with, with a back button. */
export default function Today() {
  const params = useLocalSearchParams<{ day?: string }>();
  return (
    <DaySchedule
      initialDay={params.day}
      lead={
        <>
          <BackButton />
          <View style={{ flexShrink: 1, flexDirection: 'row' }}>
            <TurfPicker pill allowAll={false} />
          </View>
        </>
      }
    />
  );
}
