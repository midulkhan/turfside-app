import { router } from 'expo-router';
import { FileText, ReceiptText, ShieldCheck } from 'lucide-react-native';
import { ScrollView, View } from 'react-native';

import type { LegalPage } from '@/legal/content';
import { Header, MenuGroup, MenuRow } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/** Terms & policies: the three legal pages, each read inside the app. */
export default function LegalIndex() {
  const { c } = useTheme();
  const open = (doc: LegalPage) => router.push({ pathname: '/legal/[doc]', params: { doc } });
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Terms & policies" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16 }}>
        <MenuGroup>
          <MenuRow icon={<FileText size={18} color={c.text} />} label="Terms of Use" onPress={() => open('terms')} />
          <MenuRow icon={<ShieldCheck size={18} color={c.text} />} label="Privacy Policy" onPress={() => open('privacy')} />
          <MenuRow icon={<ReceiptText size={18} color={c.text} />} label="Refund & Cancellation" onPress={() => open('refund')} last />
        </MenuGroup>
      </ScrollView>
    </View>
  );
}
