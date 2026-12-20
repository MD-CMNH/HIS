-- Physiotherapist and radiographer (X-ray) staff. Added on their own:
-- a new enum value cannot be used in the transaction that adds it.
alter type public.staff_role add value if not exists 'physio';
alter type public.staff_role add value if not exists 'radiology';
