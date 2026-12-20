-- Reception can cancel a visit that is waiting for the doctor (patient left)
-- without a diagnosis; the diagnosis rule applies only when the doctor
-- sends the patient on.

create or replace function private.visits_guard() returns trigger
language plpgsql set search_path = '' as $$
declare ok boolean;
begin
  if new.clinic_id <> old.clinic_id or new.patient_id <> old.patient_id or new.queue_no <> old.queue_no
     or new.vn <> old.vn or new.visit_date <> old.visit_date then
    raise exception 'แก้ไขข้อมูลระบุตัว visit ไม่ได้';
  end if;

  if (new.esi, new.weight, new.sys, new.dia, new.pulse, new.temp, new.rr, new.spo2, new.chief_complaint)
     is distinct from (old.esi, old.weight, old.sys, old.dia, old.pulse, old.temp, old.rr, old.spo2, old.chief_complaint)
     and not private.has_role('nurse','doctor') then
    raise exception 'บันทึกซักประวัติได้เฉพาะพยาบาลหรือแพทย์';
  end if;
  if (new.soap_s, new.soap_o, new.soap_a, new.soap_p) is distinct from (old.soap_s, old.soap_o, old.soap_a, old.soap_p)
     and not private.has_role('doctor') then
    raise exception 'บันทึก SOAP ได้เฉพาะแพทย์';
  end if;

  if new.status is distinct from old.status then
    ok := case
      when old.status = 'triage'   and new.status = 'doctor'              then private.has_role('nurse','doctor')
      when old.status = 'doctor'   and new.status in ('pharmacy','payment') then private.has_role('doctor')
      when old.status = 'pharmacy' and new.status in ('payment','doctor')  then private.has_role('pharmacist')
      when old.status = 'payment'  and new.status = 'done'                then private.has_role('cashier')
      when old.status = 'done'     and new.status = 'payment'             then private.has_role('cashier')
      when new.status = 'cancelled' and old.status not in ('done','cancelled') then private.has_role('reception')
      else false end;
    if not ok then
      raise exception 'ไม่อนุญาตให้เปลี่ยนสถานะจาก % เป็น % ในบทบาทนี้', old.status, new.status;
    end if;

    if new.status = 'doctor' and old.status = 'triage'
       and (new.esi is null or new.sys is null or new.pulse is null or new.temp is null or new.spo2 is null
            or coalesce(trim(new.chief_complaint), '') = '') then
      raise exception 'ต้องบันทึกสัญญาณชีพ ESI และอาการสำคัญก่อนส่งพบแพทย์';
    end if;
    if old.status = 'doctor' and new.status <> 'cancelled'
       and not exists (select 1 from public.visit_diagnoses where visit_id = new.id) then
      raise exception 'ต้องลงรหัสการวินิจฉัยอย่างน้อย 1 รหัส';
    end if;
    if old.status = 'doctor' and new.status = 'pharmacy' and not exists (select 1 from public.prescriptions where visit_id = new.id) then
      raise exception 'ไม่มีรายการยา ให้ส่งการเงินแทน';
    end if;
    if old.status = 'doctor' and new.status = 'payment' and exists (select 1 from public.prescriptions where visit_id = new.id) then
      raise exception 'มีรายการยา ต้องผ่านห้องยาก่อน';
    end if;
    if old.status = 'pharmacy' and new.status = 'payment' and exists (
         select 1 from public.prescriptions r
         where r.visit_id = new.id
           and r.qty > coalesce((select sum(x.qty) from public.dispensed x where x.prescription_id = r.id), 0)) then
      raise exception 'ยังจ่ายยาไม่ครบ';
    end if;
    if new.status = 'done' and not exists (select 1 from public.bills where visit_id = new.id and voided_at is null) then
      raise exception 'ยังไม่ได้ออกใบเสร็จ';
    end if;
    if old.status = 'done' and exists (select 1 from public.bills where visit_id = new.id and voided_at is null) then
      raise exception 'ต้องยกเลิกใบเสร็จก่อน';
    end if;
    new.status_at := now();
    new.called_at := null;
  end if;
  return new;
end $$;
