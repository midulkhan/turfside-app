import { MapPin } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import * as api from '@/api/client';
import { FORMATS, MAX_ABOUT, SPORTS, SPORT_LABEL, isMapsLink } from '@/lib/pricing';
import { Field, T } from '@/ui/kit';
import { useTheme } from '@/ui/theme';

import { Chip, Group, SectionCard, type EditorProps } from './bits';

/** 1. Basics: what players see on the turf page. */
/** `mapRequired`: the new-turf steps need the Maps link; editing a live turf doesn't. */
export function Basics({ d, up, err, at, section, mapRequired }: EditorProps & { mapRequired?: boolean }) {
  const { c } = useTheme();
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [resolved, setResolved] = useState<string | null>(null);
  const [place, setPlace] = useState<string | null>(null); // what Google calls it, so a wrong link is noticed
  const [first] = useState(d.mapUrl);

  // A Google Maps link → the turf's exact point (350 ms after typing stops), as on "Add a turf".
  useEffect(() => {
    const link = d.mapUrl.trim();
    if (!isMapsLink(link) || link === first) return;
    let alive = true;
    const t = setTimeout(() => {
      setLocating(true);
      setLocError(null);
      api
        .geoResolve(link)
        .then((r) => {
          if (!alive) return;
          if (typeof r.lat === 'number' && typeof r.lng === 'number') {
            const lat = r.lat;
            const lng = r.lng;
            up(() => ({ lat, lng }));
            setResolved(link);
            setPlace(r.name ?? null);
          } else setLocError('Google didn’t give the exact pin for this link. Open the place in Google Maps, tap Share, and copy that link.');
        })
        .catch((e: Error) => alive && setLocError(e.message))
        .finally(() => alive && setLocating(false));
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [d.mapUrl, up, first]);

  const link = d.mapUrl.trim();
  const showPoint = isMapsLink(link) && (locating || resolved === link || (link === first && d.lat != null));

  return (
    <SectionCard title="Basics" help="What players see on the turf page." onLayout={section('basics')}>
      <Group onLayout={at('name')}>
        <Field label="Turf name *" value={d.name} onChangeText={(name) => up(() => ({ name }))} placeholder="Mohammadpur Football Hub" maxLength={80} error={err('name')} />
      </Group>
      <Group onLayout={at('area')}>
        <Field label="Area *" value={d.area} onChangeText={(area) => up(() => ({ area }))} placeholder="Mohammadpur" maxLength={60} error={err('area')} />
      </Group>
      <Group onLayout={at('address')}>
        <Field label="Address *" value={d.address} onChangeText={(address) => up(() => ({ address }))} placeholder="House 12, Road 3, Block C" maxLength={200} error={err('address')} />
      </Group>
      <Group onLayout={at('city')}>
        <Field label="City" value={d.city} onChangeText={(city) => up(() => ({ city }))} placeholder="Dhaka" maxLength={60} error={err('city')} />
      </Group>
      <Group onLayout={at('mapUrl')}>
        <Field
          label={mapRequired ? 'Google Maps link *' : 'Google Maps link'}
          value={d.mapUrl}
          onChangeText={(mapUrl) => {
            setLocError(null);
            up(() => ({ mapUrl }));
          }}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="https://maps.app.goo.gl/…"
          hint="In Google Maps, open your turf, tap Share, then Copy link. Only Google Maps links work."
          error={err('mapUrl') ?? (link && !isMapsLink(link) ? 'Use a Google Maps link (Share → Copy link in Google Maps).' : link ? locError : null)}
        />
        {showPoint ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: c.limeSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
            <MapPin size={13} color={c.limeText} />
            <T size={12} weight="medium" color={c.limeText} tabular style={{ flexShrink: 1 }}>
              {locating ? 'Getting location…' : `${resolved === link && place ? `${place} · ` : ''}${d.lat?.toFixed(5)}, ${d.lng?.toFixed(5)}`}
            </T>
          </View>
        ) : null}
      </Group>
      <Group label="Sports" hint="Pick every sport players can book here. They can search by sport." error={err('sports')} onLayout={at('sports')}>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {SPORTS.map((s) => {
            const on = d.sports.includes(s);
            return <Chip key={s} label={SPORT_LABEL[s]} on={on} onPress={() => up((x) => ({ sports: on ? x.sports.filter((y) => y !== s) : [...x.sports, s] }))} />;
          })}
        </View>
      </Group>
      <Group label="Pitch sizes" error={err('formats')} onLayout={at('formats')}>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
          {FORMATS.map((f) => {
            const on = d.formats.includes(f);
            return <Chip key={f} label={f} on={on} onPress={() => up((x) => ({ formats: on ? x.formats.filter((y) => y !== f) : FORMATS.filter((y) => y === f || x.formats.includes(y)) }))} />;
          })}
        </View>
      </Group>
      <Group onLayout={at('about')}>
        <Field
          label="About"
          value={d.about}
          onChangeText={(about) => up(() => ({ about }))}
          multiline
          maxLength={MAX_ABOUT}
          placeholder="Field surface, parking, and what makes your turf great to play on."
          style={{ minHeight: 110 }}
          error={err('about')}
        />
        <T size={12} color={c.dim} align="right" tabular>
          {d.about.length}/{MAX_ABOUT}
        </T>
      </Group>
    </SectionCard>
  );
}
