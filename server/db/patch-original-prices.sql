-- Strike-through "MRP" prices, matching the Season 1 design (₹999 -> ₹499 etc.).
-- Idempotent: safe to run repeatedly.

update ticket_types tt
   set original_price_paise = v.orig
  from events e
  join (values
    ('launch',            99900),
    ('new-year',         599900),
    ('camp',             199900),
    ('finale',           199900),
    ('s2-launch',         99900),
    ('s2-camp',          199900),
    ('s2-finale',        199900),
    ('s2-success-party', 599900)
  ) as v(slug, orig) on v.slug = e.slug
 where tt.event_id = e.id
   and tt.original_price_paise is distinct from v.orig;

-- Every Selection Tour pass: ₹999 struck through to ₹499.
update ticket_types tt
   set original_price_paise = 99900
  from events e
 where tt.event_id = e.id
   and e.slug like '%selection-%'
   and tt.original_price_paise is distinct from 99900;
