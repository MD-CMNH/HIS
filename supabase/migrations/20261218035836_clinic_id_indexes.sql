-- Cover clinic_id foreign keys: every RLS policy filters on clinic_id,
-- and deleting/updating a clinic must not scan these tables.
create index if not exists bill_items_clinic_idx        on public.bill_items (clinic_id);
create index if not exists bills_clinic_idx             on public.bills (clinic_id);
create index if not exists dispensed_clinic_idx         on public.dispensed (clinic_id);
create index if not exists drug_alerts_clinic_idx       on public.drug_alerts (clinic_id);
create index if not exists line_messages_clinic_idx     on public.line_messages (clinic_id);
create index if not exists patient_allergies_clinic_idx on public.patient_allergies (clinic_id);
create index if not exists patient_meds_clinic_idx      on public.patient_meds (clinic_id);
create index if not exists prescriptions_clinic_idx     on public.prescriptions (clinic_id);
create index if not exists stock_moves_clinic_idx       on public.stock_moves (clinic_id);
create index if not exists visit_diagnoses_clinic_idx   on public.visit_diagnoses (clinic_id);
create index if not exists visit_status_log_clinic_idx  on public.visit_status_log (clinic_id);
