-- =====================================================================
-- Patient documents: scans and photos of handwritten notes, medical
-- certificates, outside lab/X-ray results, physiotherapy sheets, consent
-- and referral forms.
--   * Files live in the private storage bucket 'patient-docs' under
--     <clinic_id>/<patient_id>/<file>. Only clinical staff of that clinic
--     can read them (porters and screen devices cannot).
--   * Reception, nurses and doctors upload. Nothing is ever deleted: a
--     wrong upload is marked removed with a reason and stays traceable.
--   * Opening a document is written to audit_log (log_document_view).
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('patient-docs', 'patient-docs', false, 20971520,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create table public.patient_documents (
  id             uuid primary key default gen_random_uuid(),
  clinic_id      uuid not null references public.clinics (id),
  patient_id     uuid not null references public.patients (id),
  visit_id       uuid references public.visits (id),
  kind           text not null check (kind in ('handwritten', 'cert', 'lab', 'xray', 'physio', 'referral', 'consent', 'other')),
  title          text check (length(title) <= 200),
  doc_date       date not null default private.today(),
  path           text not null unique,
  mime           text not null check (mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes     int not null check (size_bytes between 1 and 20971520),
  uploaded_by    uuid not null default auth.uid(),
  uploaded_at    timestamptz not null default now(),
  removed_at     timestamptz,
  removed_by     uuid,
  removed_reason text
);
create index patient_documents_patient_idx on public.patient_documents (patient_id, doc_date desc);
create index patient_documents_visit_idx on public.patient_documents (visit_id);
create index patient_documents_clinic_idx on public.patient_documents (clinic_id);

alter table public.patient_documents enable row level security;
revoke all on public.patient_documents from anon, authenticated;
grant select, insert on public.patient_documents to authenticated;

create policy "clinical staff read documents" on public.patient_documents for select to authenticated
  using (clinic_id = (select private.my_clinic_clinical()));
create policy "front staff add documents" on public.patient_documents for insert to authenticated
  with check (
    clinic_id = (select private.my_clinic_clinical())
    and (select private.has_role('reception', 'nurse', 'doctor'))
    and uploaded_by = (select auth.uid())
    and removed_at is null
    and path like clinic_id::text || '/' || patient_id::text || '/%'
  );

-- the patient (and visit, if given) must be this clinic's, and the visit
-- must belong to the patient
create function private.document_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.patients where id = new.patient_id and clinic_id = new.clinic_id) then
    raise exception 'ไม่พบผู้ป่วยในคลินิกนี้';
  end if;
  if new.visit_id is not null and not exists (
    select 1 from public.visits where id = new.visit_id and patient_id = new.patient_id and clinic_id = new.clinic_id) then
    raise exception 'ครั้งที่มารับบริการไม่ตรงกับผู้ป่วย';
  end if;
  return new;
end $$;
create trigger patient_documents_guard before insert on public.patient_documents
  for each row execute function private.document_guard();
create trigger patient_documents_audit after insert or update on public.patient_documents
  for each row execute function private.audit_row();

-- storage: same clinic folder rule; upload by front staff only; no update or delete
create policy "clinical staff read patient docs" on storage.objects for select to authenticated
  using (bucket_id = 'patient-docs'
         and (storage.foldername(name))[1] = (select private.my_clinic_clinical())::text);
create policy "front staff upload patient docs" on storage.objects for insert to authenticated
  with check (bucket_id = 'patient-docs'
              and (storage.foldername(name))[1] = (select private.my_clinic_clinical())::text
              and (select private.has_role('reception', 'nurse', 'doctor')));

-- mark a document removed: the uploader, a doctor or an admin, with a reason
create function private.remove_document(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.my_clinic_clinical(); d public.patient_documents;
begin
  select * into d from public.patient_documents where id = p_id and clinic_id = c;
  if d.id is null then raise exception 'ไม่พบเอกสาร'; end if;
  if d.uploaded_by <> (select auth.uid()) and not private.has_role('doctor') then
    raise exception 'ลบได้เฉพาะผู้อัปโหลด แพทย์ หรือผู้ดูแลระบบ';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'ต้องระบุเหตุผลที่ลบ'; end if;
  update public.patient_documents
     set removed_at = now(), removed_by = (select auth.uid()), removed_reason = trim(p_reason)
   where id = p_id and removed_at is null;
end $$;

-- who opened which document, for the audit page
create function private.log_document_view(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.my_clinic_clinical(); d public.patient_documents;
begin
  select * into d from public.patient_documents where id = p_id and clinic_id = c;
  if d.id is null then raise exception 'ไม่พบเอกสาร'; end if;
  insert into public.audit_log (clinic_id, actor, action, table_name, row_id, patient_id, detail)
  values (c, private.my_name(), 'view', 'patient_documents', d.id::text, d.patient_id, jsonb_build_object('kind', d.kind));
end $$;

create function public.remove_document(p_id uuid, p_reason text) returns void
language sql set search_path = '' as $$ select private.remove_document(p_id, p_reason) $$;
create function public.log_document_view(p_id uuid) returns void
language sql set search_path = '' as $$ select private.log_document_view(p_id) $$;

do $$
declare f text;
begin
  foreach f in array array['private.remove_document(uuid,text)', 'private.log_document_view(uuid)',
                           'public.remove_document(uuid,text)', 'public.log_document_view(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
