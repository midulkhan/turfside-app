import type { PoolClient } from 'pg';

import { getPool } from './db';
// Bundled as text by esbuild (see build.mjs), so the single dist file carries its migrations.
import m001 from '../db/migrations/001_init.sql';
import m002 from '../db/migrations/002_seed.sql';
import m003 from '../db/migrations/003_security_realtime.sql';
import m004 from '../db/migrations/004_user_places.sql';
import m005 from '../db/migrations/005_avatars.sql';
import m006 from '../db/migrations/006_orders.sql';
import m007 from '../db/migrations/007_account_settings.sql';
import m008 from '../db/migrations/008_slot_update_xid.sql';
import m009 from '../db/migrations/009_matches.sql';
import m010 from '../db/migrations/010_match_spots_live.sql';
import m011 from '../db/migrations/011_phone_change.sql';
import m012 from '../db/migrations/012_login_otp.sql';
import m013 from '../db/migrations/013_squad_slot_signal.sql';
import m014 from '../db/migrations/014_push.sql';
import m015 from '../db/migrations/015_phone_consent.sql';
import m016 from '../db/migrations/016_reviews.sql';
import m019 from '../db/migrations/019_member_contact_phone.sql';
import m018 from '../db/migrations/018_contact_phone.sql';
import m017 from '../db/migrations/017_two_factor.sql';
import m020 from '../db/migrations/020_owner_dashboard.sql';
import m021 from '../db/migrations/021_session_sets_pause.sql';
import m024 from '../db/migrations/024_push_tokens_follow_session.sql';
import m025 from '../db/migrations/025_venue_codes.sql';
import m026 from '../db/migrations/026_venue_map_url.sql';
import m027 from '../db/migrations/027_match_codes.sql';
import m028 from '../db/migrations/028_ticket_links.sql';
import m029 from '../db/migrations/029_price_per_slot.sql';
import m030 from '../db/migrations/030_owner_payouts.sql';
import m031 from '../db/migrations/031_venue_location_source.sql';
import m023 from '../db/migrations/023_opponents.sql';
import m022 from '../db/migrations/022_owner_accounts.sql';
import m032 from '../db/migrations/032_partial_payment.sql';
import m033 from '../db/migrations/033_passwordless.sql';
import m034 from '../db/migrations/034_venue_ever_published.sql';
import m035 from '../db/migrations/035_owner_passwordless.sql';
import m036 from '../db/migrations/036_walkin_orders.sql';
import m037 from '../db/migrations/037_owner_push.sql';
import m038 from '../db/migrations/038_owner_staff.sql';
import m039 from '../db/migrations/039_booking_series.sql';
import m040 from '../db/migrations/040_owner_customers.sql';
import m041 from '../db/migrations/041_review_replies.sql';
import m042 from '../db/migrations/042_owner_payout_accounts.sql';
import m043 from '../db/migrations/043_promo_codes.sql';
import m044 from '../db/migrations/044_walkin_balance_reminders.sql';
import m045 from '../db/migrations/045_slot_waitlist.sql';
import m046 from '../db/migrations/046_venue_addons.sql';
import m047 from '../db/migrations/047_owner_expenses.sql';
import m048 from '../db/migrations/048_turf_offers.sql';
import m049 from '../db/migrations/049_venue_advance.sql';
import m050 from '../db/migrations/050_payout_account_history.sql';
import m051 from '../db/migrations/051_payment_refund_amount.sql';
import m052 from '../db/migrations/052_auth_code_fails.sql';
import m053 from '../db/migrations/053_session_retry_rotation.sql';
import m054 from '../db/migrations/054_more_spots.sql';
import m055 from '../db/migrations/055_drop_owner_expenses.sql';
import m056 from '../db/migrations/056_web_source.sql';
import m057 from '../db/migrations/057_review_logins.sql';
import m058 from '../db/migrations/058_review_code.sql';
import m059 from '../db/migrations/059_review_login_player.sql';
import m060 from '../db/migrations/060_no_show_pay_method.sql';
import m061 from '../db/migrations/061_venue_sports.sql';
import m062 from '../db/migrations/062_rls_all.sql';
import m063 from '../db/migrations/063_staff_access.sql';
import m064 from '../db/migrations/064_review_reports.sql';
import m065 from '../db/migrations/065_admins.sql';
import m066 from '../db/migrations/066_turf_review.sql';
import m067 from '../db/migrations/067_admin_people_money.sql';
import m068 from '../db/migrations/068_commission_rules_fees.sql';
import m069 from '../db/migrations/069_payment_gateways.sql';
import m070 from '../db/migrations/070_platform_offers.sql';
import m071 from '../db/migrations/071_admin_turf_actions.sql';
import m072 from '../db/migrations/072_account_grace.sql';
import m073 from '../db/migrations/073_media.sql';
import m074 from '../db/migrations/074_partner_terms.sql';
import m075 from '../db/migrations/075_commission_presets.sql';
import m076 from '../db/migrations/076_turf_terms.sql';
import m077 from '../db/migrations/077_relocate_wrong_pins.sql';
import m078 from '../db/migrations/078_open_challenges.sql';
import m079 from '../db/migrations/079_game_sports.sql';
import m080 from '../db/migrations/080_reserved_slots.sql';
import m081 from '../db/migrations/081_swimming_pool.sql';
import m082 from '../db/migrations/082_refund_policy_hours.sql';
import m083 from '../db/migrations/083_pool_checkout.sql';
import m084 from '../db/migrations/084_ops_logs.sql';

const MIGRATIONS: [string, string][] = [
  ['001_init', m001],
  ['002_seed', m002],
  ['003_security_realtime', m003],
  ['004_user_places', m004],
  ['005_avatars', m005],
  ['006_orders', m006],
  ['007_account_settings', m007],
  ['008_slot_update_xid', m008],
  ['009_matches', m009],
  ['010_match_spots_live', m010],
  ['011_phone_change', m011],
  ['012_login_otp', m012],
  ['013_squad_slot_signal', m013],
  ['014_push', m014],
  ['015_phone_consent', m015],
  ['016_reviews', m016],
  ['017_two_factor', m017],
  ['018_contact_phone', m018],
  ['019_member_contact_phone', m019],
  ['020_owner_dashboard', m020],
  ['021_session_sets_pause', m021],
  ['022_owner_accounts', m022],
  ['023_opponents', m023],
  ['024_push_tokens_follow_session', m024],
  ['025_venue_codes', m025],
  ['026_venue_map_url', m026],
  ['027_match_codes', m027],
  ['028_ticket_links', m028],
  ['029_price_per_slot', m029],
  ['030_owner_payouts', m030],
  ['031_venue_location_source', m031],
  ['032_partial_payment', m032],
  ['033_passwordless', m033],
  ['034_venue_ever_published', m034],
  ['035_owner_passwordless', m035],
  ['036_walkin_orders', m036],
  ['037_owner_push', m037],
  ['038_owner_staff', m038],
  ['039_booking_series', m039],
  ['040_owner_customers', m040],
  ['041_review_replies', m041],
  ['042_owner_payout_accounts', m042],
  ['043_promo_codes', m043],
  ['044_walkin_balance_reminders', m044],
  ['045_slot_waitlist', m045],
  ['046_venue_addons', m046],
  ['047_owner_expenses', m047],
  ['048_turf_offers', m048],
  ['049_venue_advance', m049],
  ['050_payout_account_history', m050],
  ['051_payment_refund_amount', m051],
  ['052_auth_code_fails', m052],
  ['053_session_retry_rotation', m053],
  ['054_more_spots', m054],
  ['055_drop_owner_expenses', m055],
  ['056_web_source', m056],
  ['057_review_logins', m057],
  ['058_review_code', m058],
  ['059_review_login_player', m059],
  ['060_no_show_pay_method', m060],
  ['061_venue_sports', m061],
  ['062_rls_all', m062],
  ['063_staff_access', m063],
  ['064_review_reports', m064],
  ['065_admins', m065],
  ['066_turf_review', m066],
  ['067_admin_people_money', m067],
  ['068_commission_rules_fees', m068],
  ['069_payment_gateways', m069],
  ['070_platform_offers', m070],
  ['071_admin_turf_actions', m071],
  ['072_account_grace', m072],
  ['073_media', m073],
  ['074_partner_terms', m074],
  ['075_commission_presets', m075],
  ['076_turf_terms', m076],
  ['077_relocate_wrong_pins', m077],
  ['078_open_challenges', m078],
  ['079_game_sports', m079],
  ['080_reserved_slots', m080],
  ['081_swimming_pool', m081],
  ['082_refund_policy_hours', m082],
  ['083_pool_checkout', m083],
  ['084_ops_logs', m084],
];

/** Reported on /health: 'pending' until migrations have run on this process. */
export const schema = { state: 'pending' as 'pending' | 'ok' | 'skipped' | 'error', error: '' };

/**
 * Applies pending migrations once, inside a transaction each, guarded by an
 * advisory lock so several Node processes starting together can't race.
 */
export async function migrate(log: (m: string) => void = console.info) {
  const client: PoolClient = await getPool().connect();
  try {
    await client.query('select pg_advisory_lock(727001)');
    await client.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await client.query<{ name: string }>('select name from schema_migrations')).rows.map((r) => r.name));
    for (const [name, sql] of MIGRATIONS) {
      if (done.has(name)) continue;
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('insert into schema_migrations(name) values ($1)', [name]);
        await client.query('COMMIT');
        log(`migration applied: ${name}`);
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    }
    schema.state = 'ok';
    schema.error = '';
  } catch (e) {
    schema.state = 'error';
    schema.error = String((e as Error).message || (e as { code?: string }).code || 'unknown').slice(0, 120);
    throw e;
  } finally {
    await client.query('select pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
}
