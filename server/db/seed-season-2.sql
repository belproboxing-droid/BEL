-- Season 2 (dates taken from client/src/components/UpcomingEvents.tsx buildDefaultEvents()).
-- Venues reuse the Season 1 venues. Images deliberately left null; add later.
-- Idempotent: safe to run twice.

insert into events (slug, title, venue, city, starts_at, status, season)
values
  ('s2-launch',                'Season 2 Grand Launch',       'YMCA, Chennai',                            'Chennai',     '2027-07-31 19:00+05:30', 'on_sale', 2),
  ('s2-camp',                  'Season 2 Training Camp',      'BEL Academy, Chennai',                     'Chennai',     '2027-08-07 09:00+05:30', 'on_sale', 2),
  ('s2-selection-chennai',     'Season 2 Chennai Selection',  'YMCA, Chennai',                            'Chennai',     '2027-08-28 18:00+05:30', 'on_sale', 2),
  ('s2-selection-coimbatore',  'Season 2 Coimbatore Selection','YMCA, Coimbatore',                        'Coimbatore',  '2027-09-18 18:00+05:30', 'on_sale', 2),
  ('s2-selection-madurai',     'Season 2 Madurai Selection',  'Anna Stadium, Madurai',                    'Madurai',     '2027-10-09 18:00+05:30', 'on_sale', 2),
  ('s2-selection-trichy',      'Season 2 Trichy Selection',   'YMCA, Trichy',                             'Trichy',      '2027-10-30 18:00+05:30', 'on_sale', 2),
  ('s2-selection-salem',       'Season 2 Salem Selection',    'Mahatma Gandhi Stadium, Salem',            'Salem',       '2027-11-06 18:00+05:30', 'on_sale', 2),
  ('s2-selection-kanyakumari', 'Season 2 Kanyakumari Selection','Anna Stadium, Nagercoil, Kanyakumari',    'Kanyakumari', '2027-11-27 18:00+05:30', 'on_sale', 2),
  ('s2-finale',                'Season 2 Grand Finale',       'Jawaharlal Nehru Indoor Stadium, Chennai', 'Chennai',     '2027-12-18 19:00+05:30', 'on_sale', 2),
  ('s2-success-party',         'BEL Success Party',           'Beach House ECR, Chennai',                 'Chennai',     '2028-01-01 20:00+05:30', 'on_sale', 2)
on conflict (slug) do nothing;

-- Prices mirror Season 1 tiers. success-party is priced like the New Year party.
with seed(slug, tier, price_paise, capacity) as (values
  ('s2-launch',                'General Pass',        49900,  1200),
  ('s2-camp',                  'Clinic Pass',         99900,   300),
  ('s2-selection-chennai',     'Selection Pass',      49900,   800),
  ('s2-selection-coimbatore',  'Selection Pass',      49900,   800),
  ('s2-selection-madurai',     'Selection Pass',      49900,   800),
  ('s2-selection-trichy',      'Selection Pass',      49900,   800),
  ('s2-selection-salem',       'Selection Pass',      49900,   800),
  ('s2-selection-kanyakumari', 'Selection Pass',      49900,   800),
  ('s2-finale',                'Championship Pass',   99900,  7000),
  ('s2-success-party',         'All-Inclusive Pass', 299900,   600)
)
insert into ticket_types (event_id, name, price_paise, capacity)
select e.id, s.tier, s.price_paise, s.capacity
from seed s
join events e on e.slug = s.slug
on conflict (event_id, name) do nothing;
