-- drug_groups.name already starts with "กลุ่ม": do not print it twice
do $$
declare f text := pg_get_functiondef('private.issue_referral(jsonb)'::regprocedure);
begin
  if position('''กลุ่ม '' || g.name' in f) = 0 then raise exception 'unexpected function text'; end if;
  execute replace(f, '''กลุ่ม '' || g.name', 'g.name');
end $$;
