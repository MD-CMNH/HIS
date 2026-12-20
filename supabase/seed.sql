-- Sample data for development and staff training. ALL PATIENTS ARE FICTITIOUS.
-- Do not load this into a database that holds real patients.

insert into public.clinics (id, name, consult_fee)
values ('00000000-0000-4000-8000-000000000001', 'Chiangmai Masterpeace Neuro Clinic', 150);

insert into public.queue_policy (clinic_id) values ('00000000-0000-4000-8000-000000000001');

-- receipt header (fictitious) and price list; the self-pay payer is created by a trigger
update public.clinics set legal_name = 'คลินิกตัวอย่าง (ข้อมูลสมมติ)', address = '99 ถนนตัวอย่าง ตำบลตัวอย่าง อำเภอเมือง',
  phone = '000-000-0000', license_no = 'ตัวอย่าง-00000' where id = '00000000-0000-4000-8000-000000000001';
insert into public.services (clinic_id, code, name, category, price)
select '00000000-0000-4000-8000-000000000001', * from (values
 ('DRESS-S','ทำแผลเล็ก','procedure',150),('DRESS-L','ทำแผลใหญ่','procedure',300),('INJ','ฉีดยา (ค่าบริการ)','procedure',100),
 ('NEB','พ่นยา','procedure',200),('STITCH','เย็บแผล','procedure',500),('DTX','ตรวจน้ำตาลปลายนิ้ว','lab',60),
 ('CBC','ตรวจความสมบูรณ์ของเลือด (CBC)','lab',200),('UA','ตรวจปัสสาวะ','lab',150),('CERT','ใบรับรองแพทย์','cert',100),
 ('CERT-W','ใบรับรองแพทย์ทำงาน (5 โรค)','cert',200),('CERT-D','ใบรับรองแพทย์ใบขับขี่','cert',100),
 ('PT','กายภาพบำบัด (ต่อครั้ง)','physio',350),('XR-CXR','เอกซเรย์ปอด (Chest PA)','xray',300),
 ('XR-LS','เอกซเรย์กระดูกสันหลังส่วนเอว','xray',500),('GAUZE','ชุดทำแผลกลับบ้าน','supply',80)
) as s(code,name,category,price);

insert into public.drug_groups (code, name) values
 ('penicillin','กลุ่ม Penicillin'),('cephalosporin','กลุ่ม Cephalosporin'),('macrolide','กลุ่ม Macrolide'),
 ('quinolone','กลุ่ม Quinolone'),('nsaid','กลุ่ม NSAIDs'),('sulfa','กลุ่ม Sulfonamide'),
 ('analgesic','ยาแก้ปวดลดไข้'),('antihistamine','ยาแก้แพ้'),('ppi','ยาลดกรด (PPI)'),('ccb','ยาลดความดัน (CCB)'),
 ('biguanide','ยาเบาหวาน'),('statin','ยาลดไขมัน'),('anticoagulant','ยาต้านการแข็งตัวของเลือด'),('electrolyte','เกลือแร่');

insert into public.cross_reactivity values ('penicillin','cephalosporin');

insert into public.drug_interactions (a_tag, b_tag, message) values
 ('g:anticoagulant','g:nsaid','Warfarin + NSAIDs เพิ่มความเสี่ยงเลือดออก'),
 ('d:SIMVA20','g:macrolide','Simvastatin + Macrolide เพิ่มระดับยา เสี่ยงกล้ามเนื้อสลาย'),
 ('g:quinolone','g:anticoagulant','Quinolone อาจเพิ่มฤทธิ์ Warfarin ควรนัดตรวจ INR');

insert into public.icd10 (code, name) values
 ('J00','Acute nasopharyngitis (หวัด)'),('J02.9','Acute pharyngitis'),('J06.9','Acute upper respiratory infection'),
 ('A09','Diarrhoea and gastroenteritis'),('K30','Dyspepsia'),('K21.9','GERD'),('I10','Essential hypertension'),
 ('E11.9','Type 2 diabetes mellitus'),('E78.5','Hyperlipidaemia'),('M54.5','Low back pain'),('R51','Headache'),
 ('L30.9','Dermatitis'),('N39.0','Urinary tract infection'),('I48.9','Atrial fibrillation'),('T78.4','Allergy, unspecified');

insert into public.drugs (clinic_id, code, name, unit, grp, price, barcode)
select '00000000-0000-4000-8000-000000000001', * from (values
 ('PARA500','Paracetamol 500 mg','เม็ด','analgesic',1,'8850001000011'),
 ('IBU400','Ibuprofen 400 mg','เม็ด','nsaid',2,'8850001000028'),
 ('DICLO25','Diclofenac 25 mg','เม็ด','nsaid',1,'8850001000035'),
 ('AMOX500','Amoxicillin 500 mg','แคปซูล','penicillin',3,'8850001000042'),
 ('CEPH500','Cephalexin 500 mg','แคปซูล','cephalosporin',4,'8850001000059'),
 ('ROXI150','Roxithromycin 150 mg','เม็ด','macrolide',5,'8850001000066'),
 ('NORF400','Norfloxacin 400 mg','เม็ด','quinolone',3,'8850001000073'),
 ('CPM4','Chlorpheniramine 4 mg','เม็ด','antihistamine',0.5,'8850001000080'),
 ('OMEP20','Omeprazole 20 mg','แคปซูล','ppi',2,'8850001000097'),
 ('AMLO5','Amlodipine 5 mg','เม็ด','ccb',1.5,'8850001000103'),
 ('MET500','Metformin 500 mg','เม็ด','biguanide',1,'8850001000110'),
 ('SIMVA20','Simvastatin 20 mg','เม็ด','statin',2,'8850001000127'),
 ('WARF3','Warfarin 3 mg','เม็ด','anticoagulant',3,'8850001000134'),
 ('ORS','ORS ผงเกลือแร่','ซอง','electrolyte',5,'8850001000141')
) as d(code,name,unit,grp,price,barcode);

-- two lots per drug: one expiring in ~40 days (dispensed first), one next year
insert into public.drug_lots (clinic_id, drug_id, lot, exp, qty)
select d.clinic_id, d.id, left(d.code, 3) || '24A', current_date + 40, 40 from public.drugs d
union all
select d.clinic_id, d.id, left(d.code, 3) || '25B', current_date + 400, case d.code when 'ROXI150' then 12 else 300 end from public.drugs d
union all
select d.clinic_id, d.id, 'AMO23X', current_date - 5, 60 from public.drugs d where d.code = 'AMOX500';  -- expired: must be skipped

insert into public.patients (id, clinic_id, hn, cid, full_name, dob, sex, phone, rights, allergy_status, line_name, line_proxy) values
 ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','000101','3500100123457','นางสมศรี ใจดี','1952-03-14','F','081-000-0101','ofc','yes',null,false),
 ('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000001','000102','3500100234569','นายประยูร มั่นคง','1948-11-02','M','081-000-0102','ucs','none','ลูกสาว (คุณมาลี)',true),
 ('00000000-0000-4000-8000-000000000103','00000000-0000-4000-8000-000000000001','000103','1500100345674','น.ส.ณัฐธิดา แก้วมณี','1995-07-21','F','081-000-0103','sso','yes','ณัฐธิดา',false),
 ('00000000-0000-4000-8000-000000000104','00000000-0000-4000-8000-000000000001','000104','1500100456786','ด.ช.ภูมิ รักษ์ไทย','2016-09-09','M','081-000-0104','ucs','none','คุณแม่ของภูมิ',true),
 ('00000000-0000-4000-8000-000000000105','00000000-0000-4000-8000-000000000001','000105','3500100567894','นายเอกชัย ทองสุข','1980-01-30','M','081-000-0105','cash','none','เอกชัย',false);
select setval('public.patient_hn_seq', 105);

insert into public.patient_allergies (clinic_id, patient_id, agent, reaction) values
 ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000101','g:penicillin','ผื่นลมพิษ'),
 ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000103','g:nsaid','ปากบวม หายใจลำบาก');

insert into public.patient_meds (clinic_id, patient_id, drug_id)
select '00000000-0000-4000-8000-000000000001', p, d.id
  from (values ('00000000-0000-4000-8000-000000000101'::uuid,'WARF3'),('00000000-0000-4000-8000-000000000101','AMLO5'),
               ('00000000-0000-4000-8000-000000000102','MET500'),('00000000-0000-4000-8000-000000000102','SIMVA20')) m(p, code)
  join public.drugs d on d.code = m.code;

-- Porter layout (fictitious 3-floor building) and equipment
insert into public.porter_floors (clinic_id, level, name) values
 ('00000000-0000-4000-8000-000000000001', 1, 'ผู้ป่วยนอก / ฉุกเฉิน'),
 ('00000000-0000-4000-8000-000000000001', 2, 'ตรวจวินิจฉัย / หัตถการ'),
 ('00000000-0000-4000-8000-000000000001', 3, 'หอผู้ป่วย');
insert into public.porter_locations (clinic_id, level, name, kind, x, y, w, d, restricted) values
 ('00000000-0000-4000-8000-000000000001', 1, 'ห้องฉุกเฉิน', 'er', 0, 0, 5, 3, false),
 ('00000000-0000-4000-8000-000000000001', 1, 'OPD ตรวจโรคทั่วไป', 'opd', 6, 0, 5, 3, false),
 ('00000000-0000-4000-8000-000000000001', 1, 'เอกซเรย์', 'imaging', 12, 0, 4, 3, false),
 ('00000000-0000-4000-8000-000000000001', 1, 'ห้องยา', 'pharmacy', 6, 5, 4, 2, false),
 ('00000000-0000-4000-8000-000000000001', 1, 'ห้องแล็บ', 'lab', 11, 5, 3, 2, false),
 ('00000000-0000-4000-8000-000000000001', 1, 'ทางออกด้านหน้า', 'exit', 0, 5, 4, 2, false),
 ('00000000-0000-4000-8000-000000000001', 1, 'ลิฟต์', 'lift', 15, 5, 1, 2, false),
 ('00000000-0000-4000-8000-000000000001', 2, 'CT', 'imaging', 0, 0, 4, 3, false),
 ('00000000-0000-4000-8000-000000000001', 2, 'อัลตราซาวด์', 'imaging', 5, 0, 4, 3, false),
 ('00000000-0000-4000-8000-000000000001', 2, 'ห้องหัตถการ', 'or', 10, 0, 5, 3, true),
 ('00000000-0000-4000-8000-000000000001', 2, 'ส่องกล้อง', 'other', 0, 5, 4, 2, false),
 ('00000000-0000-4000-8000-000000000001', 2, 'ลิฟต์', 'lift', 15, 5, 1, 2, false),
 ('00000000-0000-4000-8000-000000000001', 3, 'หอผู้ป่วยชาย', 'ward', 0, 0, 6, 3, false),
 ('00000000-0000-4000-8000-000000000001', 3, 'หอผู้ป่วยหญิง', 'ward', 7, 0, 6, 3, false),
 ('00000000-0000-4000-8000-000000000001', 3, 'ห้องสังเกตอาการ', 'icu', 0, 5, 5, 2, true),
 ('00000000-0000-4000-8000-000000000001', 3, 'ห้องพิเศษ', 'ward', 6, 5, 6, 2, false),
 ('00000000-0000-4000-8000-000000000001', 3, 'ลิฟต์', 'lift', 15, 5, 1, 2, false);
insert into public.porter_equipment (clinic_id, kind, code)
select '00000000-0000-4000-8000-000000000001', k::public.porter_equipment_kind, c from (values
 ('wheelchair','WC-01'),('wheelchair','WC-02'),('wheelchair','WC-03'),('wheelchair','WC-04'),('wheelchair','WC-05'),
 ('stretcher','ST-01'),('stretcher','ST-02'),('stretcher','ST-03'),('bed','BD-01'),('bed','BD-02')) e(k, c);

-- Staff accounts: create users in Supabase Auth (Dashboard > Authentication > Add user),
-- then link each one, e.g.:
--   insert into public.staff (user_id, clinic_id, role, display_name)
--   select id, '00000000-0000-4000-8000-000000000001', 'doctor', 'นพ.ทดสอบ' from auth.users where email = 'doctor@example.com';
