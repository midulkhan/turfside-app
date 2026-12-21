-- Commission presets: a rule given automatically to each new partner (on sign-up) and to each new
-- turf (when it's added), optionally for its first N days, after which the next level applies again.
-- They are written as ordinary partner / turf rules (commission_rates), so they show and can be
-- changed like any custom rule. A new turf only gets the turf preset when its partner has no own
-- rule in force: a partner's custom rule (or new-partner preset) keeps covering all their turfs.
--
--   platform_settings 'commission_new' = {"partner": P | null, "turf": P | null}
--   P = {"kind": "percent" | "amount", "bp": int, "amount": poisha | null, "days": int | null}

insert into platform_settings (key, value) values ('commission_new', '{"partner": null, "turf": null}')
  on conflict (key) do nothing;

create or replace function commission_preset_apply(p_owner uuid, p_venue text, p jsonb, p_note text)
returns void language plpgsql as $$
begin
  if p is null or jsonb_typeof(p) <> 'object' then return; end if;
  insert into commission_rates (owner_id, venue_id, kind, rate_bp, amount, effective_from, note, created_by)
    values (p_owner, p_venue, p->>'kind', coalesce((p->>'bp')::int, 0),
            case when p->>'kind' = 'amount' then (p->>'amount')::bigint end, now(), p_note, 'preset');
  if coalesce((p->>'days')::int, 0) > 0 then
    insert into commission_rates (owner_id, venue_id, kind, rate_bp, amount, effective_from, note, created_by)
      values (p_owner, p_venue, 'inherit', 0, null, now() + make_interval(days => (p->>'days')::int),
              p_note || ': ended after ' || (p->>'days') || ' days', 'preset');
  end if;
end $$;

create or replace function owners_commission_preset() returns trigger language plpgsql as $$
begin
  perform commission_preset_apply(new.id, null,
    (select value->'partner' from platform_settings where key = 'commission_new'), 'New partner rate');
  return new;
end $$;
drop trigger if exists owners_commission_preset on owners;
create trigger owners_commission_preset after insert on owners
  for each row execute function owners_commission_preset();

create or replace function venues_commission_preset() returns trigger language plpgsql as $$
declare own text;
begin
  if new.owner_id is null then return new; end if;
  select kind into own from commission_rates
   where owner_id = new.owner_id and venue_id is null and effective_from <= now()
   order by effective_from desc, id desc limit 1;
  if own is not null and own <> 'inherit' then return new; end if;
  perform commission_preset_apply(null, new.id,
    (select value->'turf' from platform_settings where key = 'commission_new'), 'New turf rate');
  return new;
end $$;
drop trigger if exists venues_commission_preset on venues;
create trigger venues_commission_preset after insert on venues
  for each row execute function venues_commission_preset();
