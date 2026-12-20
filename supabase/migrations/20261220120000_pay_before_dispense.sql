-- Pay first, then receive medicine (clinic policy):
--   triage -> doctor -> payment -> pharmacy (if medicine) -> done
-- The bill already prices medicine from the prescription. A voided receipt
-- sends the visit back to payment; from there the cashier (or doctor) can
-- send it back to the doctor to change the prescription.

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

  -- pay first, then medicine: a receipt for a visit with medicine still to
  -- hand over sends it on to the pharmacy instead of closing it
  if old.status = 'payment' and new.status = 'done' and exists (
       select 1 from public.prescriptions r where r.visit_id = new.id
          and r.qty > coalesce((select sum(x.qty) from public.dispensed x where x.prescription_id = r.id), 0)) then
    new.status := 'pharmacy';
  end if;

  if new.status is distinct from old.status then
    ok := case
      when old.status = 'triage'   and new.status = 'doctor'              then private.has_role('nurse','doctor')
      when old.status = 'doctor'   and new.status = 'payment'             then private.has_role('doctor')
      when old.status = 'payment'  and new.status in ('pharmacy','done')  then private.has_role('cashier')
      when old.status = 'payment'  and new.status = 'doctor'              then private.has_role('cashier','doctor')
      when old.status = 'pharmacy' and new.status = 'done'                then private.has_role('pharmacist')
      when old.status in ('pharmacy','done') and new.status = 'payment'   then private.has_role('cashier')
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
    if new.status in ('pharmacy','done') and not exists (select 1 from public.bills where visit_id = new.id and voided_at is null) then
      raise exception 'ยังไม่ได้ออกใบเสร็จ ต้องชำระเงินก่อนรับยา';
    end if;
    if new.status = 'done' and exists (
         select 1 from public.prescriptions r
         where r.visit_id = new.id
           and r.qty > coalesce((select sum(x.qty) from public.dispensed x where x.prescription_id = r.id), 0)) then
      raise exception 'ยังจ่ายยาไม่ครบ';
    end if;
    if new.status in ('payment','doctor') and old.status in ('pharmacy','done','payment')
       and exists (select 1 from public.bills where visit_id = new.id and voided_at is null) then
      raise exception 'ต้องยกเลิกใบเสร็จก่อน';
    end if;
    new.status_at := now();
    new.called_at := null;
  end if;
  return new;
end $$;


create or replace function public.dispense_visit(p_visit uuid, p_hn text, p_birth_year_be int)
returns boolean
language plpgsql set search_path = '' as $$
declare v public.visits; p public.patients; r record; l record; need int; take int;
begin
  if not private.has_role('pharmacist') then raise exception 'จ่ายยาได้เฉพาะเภสัชกร'; end if;
  select * into v from public.visits where id = p_visit for update;
  if v.status is distinct from 'pharmacy' then raise exception 'visit นี้ไม่ได้อยู่ที่ห้องยา'; end if;
  select * into p from public.patients where id = v.patient_id;

  if p.hn <> trim(p_hn) or extract(year from p.dob)::int + 543 <> p_birth_year_be then
    insert into public.incidents (clinic_id, kind, detail, patient_id)
    values (v.clinic_id, 'near_miss_identity',
            format('ห้องยา คิว %s: กรอก HN %s ปีเกิด %s ไม่ตรงกับผู้ป่วย', v.queue_no, p_hn, p_birth_year_be), p.id);
    return false;
  end if;

  for r in select x.*, x.qty - coalesce((select sum(d.qty) from public.dispensed d where d.prescription_id = x.id), 0) as remaining
           from public.prescriptions x where x.visit_id = v.id order by x.id loop
    need := r.remaining;
    for l in select * from public.drug_lots
             where drug_id = r.drug_id and qty > 0 and exp >= private.today()
             order by exp, id for update loop
      exit when need <= 0;
      take := least(need, l.qty);
      update public.drug_lots set qty = qty - take where id = l.id;
      insert into public.dispensed (clinic_id, prescription_id, lot_id, qty) values (v.clinic_id, r.id, l.id, take);
      insert into public.stock_moves (clinic_id, drug_id, lot_id, qty, kind, visit_id) values (v.clinic_id, r.drug_id, l.id, -take, 'dispense', v.id);
      need := need - take;
    end loop;
    if need > 0 then
      raise exception 'สต๊อก % ไม่พอ ขาด % ', (select name from public.drugs where id = r.drug_id), need;
    end if;
  end loop;

  update public.visits set status = 'done' where id = v.id; -- already paid
  return true;
end $$;

create or replace function private.void_bill(p_bill uuid, p_reason text) returns public.bills
language plpgsql security definer set search_path = '' as $$
declare c uuid := private.need_role('ยกเลิกใบเสร็จได้เฉพาะการเงิน', 'cashier'); b public.bills; sh bigint;
begin
  select * into b from public.bills where id = p_bill and clinic_id = c for update;
  if not found then raise exception 'ไม่พบใบเสร็จ'; end if;
  if b.voided_at is not null then raise exception 'ใบเสร็จนี้ถูกยกเลิกไปแล้ว'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'ต้องระบุเหตุผลการยกเลิก'; end if;
  if b.claim_state in ('submitted','paid') then
    raise exception 'ส่งเรียกเก็บผู้จ่ายไปแล้ว ยกเลิกไม่ได้ ต้องเปลี่ยนสถานะเรียกเก็บก่อน';
  end if;
  if not private.has_role('admin')
     and ((b.at at time zone 'Asia/Bangkok')::date <> private.today() or b."by" is distinct from (select auth.uid())) then
    raise exception 'ยกเลิกได้เฉพาะใบเสร็จที่ตัวเองออกวันนี้ ใบอื่นต้องให้ผู้ดูแลระบบยกเลิก';
  end if;
  perform 1 from public.visits where id = b.visit_id for update;

  if exists (select 1 from public.payments where bill_id = b.id group by method having sum(amount) > 0) then
    sh := private.my_shift();
    if sh is null then raise exception 'ต้องเปิดกะการเงินเพื่อบันทึกการคืนเงิน'; end if;
    insert into public.payments (clinic_id, bill_id, shift_id, method, kind, amount, ref)
    select c, b.id, sh, method, 'refund', -sum(amount), 'คืนเงิน ' || b.receipt_no
      from public.payments where bill_id = b.id group by method having sum(amount) > 0;
  end if;

  update public.bills set voided_at = now(), voided_by = (select auth.uid()), void_reason = trim(p_reason),
                          paid = 0, claim_state = null
   where id = b.id returning * into b;
  update public.visits set status = 'payment' where id = b.visit_id and status in ('done', 'pharmacy');
  return b;
end $$;

create or replace function private.visits_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.visit_status_log (clinic_id, visit_id, status) values (new.clinic_id, new.id, new.status);
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status and old.status <> 'done' then
    perform private.notify(new.patient_id, 'คิว ' || new.queue_no || ': ' || case new.status
      when 'doctor'   then case when old.status = 'triage' then 'ซักประวัติเรียบร้อย ตอนนี้รอพบแพทย์' else 'เชิญพบแพทย์อีกครั้ง กรุณารอเรียกคิว' end
      when 'payment'  then case when old.status = 'doctor' then 'แพทย์ตรวจเสร็จแล้ว ' else '' end || 'เชิญชำระเงินที่จุดการเงิน'
      when 'pharmacy' then 'ชำระเงินเรียบร้อย กรุณารอรับยาที่ห้องยา ระบบจะแจ้งเมื่อถึงคิว'
      when 'done'     then case when old.status = 'pharmacy' then 'รับยาเรียบร้อย' else 'ชำระเงินเรียบร้อย' end || ' ขอบคุณที่ใช้บริการ'
      when 'cancelled' then 'ยกเลิกคิวแล้ว'
      else 'สถานะเปลี่ยนเป็น ' || new.status end);
  end if;
  if tg_op = 'UPDATE' and new.called_at is not null and new.called_at is distinct from old.called_at then
    perform private.notify(new.patient_id, 'ถึงคิว ' || new.queue_no || ' แล้ว เชิญที่ ' || private.station(new.status));
  end if;
  return null;
end $$;
