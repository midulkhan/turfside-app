-- The partner dashboard kept offering the old ready-made refund texts ("up to 24 hours before
-- kick-off") after the rule became 6 hours (migration 032). Turfs saved with one of those two texts
-- get the right hours; a turf's own wording is left alone.
update venues set cancellation_policy = replace(cancellation_policy, 'up to 24 hours before', 'up to 6 hours before')
 where cancellation_policy in (
   'Free cancellation up to 24 hours before kick-off.',
   'Free cancellation up to 24 hours before kick-off. No refund after that, but you can move the booking once.');
