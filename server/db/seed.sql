-- Seeds BEL Season 1 from the existing TicketsPage.tsx data.
-- Capacities are placeholders — edit them in the admin panel / SQL.
-- Idempotent: safe to run twice.

insert into events (slug, title, venue, city, starts_at, status)
values
  ('launch',              'BEL Inauguration',        'YMCA, Chennai',                              'Chennai',      '2026-12-26 19:00+05:30', 'on_sale'),
  ('new-year',            'BEL New Year Party',      'Beach House ECR, Chennai',                   'Chennai',      '2026-12-31 20:00+05:30', 'on_sale'),
  ('camp',                'Training Camp',           'BEL Academy, Chennai',                       'Chennai',      '2027-02-13 09:00+05:30', 'on_sale'),
  ('selection-chennai',   'Chennai Selection Tour',  'YMCA, Chennai',                              'Chennai',      '2027-03-06 18:00+05:30', 'on_sale'),
  ('selection-coimbatore','Coimbatore Selection Tour','YMCA, Coimbatore',                          'Coimbatore',   '2027-03-27 18:00+05:30', 'on_sale'),
  ('selection-madurai',   'Madurai Selection Tour',  'Anna Stadium, Madurai',                      'Madurai',      '2027-04-03 18:00+05:30', 'on_sale'),
  ('selection-trichy',    'Trichy Selection Tour',   'YMCA, Trichy',                               'Trichy',       '2027-04-24 18:00+05:30', 'on_sale'),
  ('selection-salem',     'Salem Selection Tour',    'Mahatma Gandhi Stadium, Salem',              'Salem',        '2027-05-01 18:00+05:30', 'on_sale'),
  ('selection-kanyakumari','Kanyakumari Selection Tour','Anna Stadium, Nagercoil, Kanyakumari',    'Kanyakumari',  '2027-05-15 18:00+05:30', 'on_sale'),
  ('finale',              'Grand Finale',            'Jawaharlal Nehru Indoor Stadium, Chennai',   'Chennai',      '2027-06-12 19:00+05:30', 'on_sale')
on conflict (slug) do nothing;

-- One general-admission tier per event (matches the current single-price UI).
with seed(slug, tier, price_paise, capacity) as (values
  ('launch',               'General Pass',        49900,  1200),
  ('new-year',             'All-Inclusive Pass',  299900,  600),
  ('camp',                 'Clinic Pass',          99900,  300),
  ('selection-chennai',    'Selection Pass',       49900,  800),
  ('selection-coimbatore', 'Selection Pass',       49900,  800),
  ('selection-madurai',    'Selection Pass',       49900,  800),
  ('selection-trichy',     'Selection Pass',       49900,  800),
  ('selection-salem',      'Selection Pass',       49900,  800),
  ('selection-kanyakumari','Selection Pass',       49900,  800),
  ('finale',               'Championship Pass',    99900, 7000)
)
insert into ticket_types (event_id, name, price_paise, capacity)
select e.id, s.tier, s.price_paise, s.capacity
from seed s
join events e on e.slug = s.slug
on conflict (event_id, name) do nothing;
