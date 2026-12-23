-- Some turfs got the middle of Google's map for our server (in the US) instead of their own pin.
-- Turfs with a link whose point is outside Bangladesh: read the link again (the minute job does it).
update venues set location_source = null
 where map_url is not null and location_source = 'link'
   and not (lat between 20.3 and 26.8 and lng between 87.9 and 92.8);
