-- Prueba de 20261211120000_sub_ots.sql §2 (visibilidad) contra prod (Electrilam).
-- Correr en UNA llamada: migración completa + este archivo. Termina en RAISE → rollback.
-- Esperado:
--   RESULTADO 1) lider ve=2 sueltas=0 progreso={"total": 2, "cerradas": 0}
--   || 2) h ve=Etapa uno zqxprueba suelta=true codigo=ok
--   || 3) ctx=Principal zqxprueba abrir=false lideres=1 hermana=null
--   || 4) busca=Etapa uno zqxprueba || 5) owner suelta=false
do $prueba$
declare
  c_ws    constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
  c_owner constant uuid := '17929bdc-a2c0-4139-8469-a239feaa0f44';
  c_lider constant uuid := '95cf1af5-9106-458a-99ea-9e35af66c3ba';
  c_h     constant uuid := 'fc340277-bfda-43d7-a89e-9683c2414cb8';
  c_a     constant uuid := '0a9c063e-8c23-48c3-a5a9-37649d53e209';
  v_p uuid; v_s1 uuid; v_s2 uuid;
  r1 text; r2 text; r3 text; r4 text; r5 text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, asignados_ids)
  values (c_ws, 'Principal zqxprueba', '', 'pendiente', 'media', 'solicitud', array[c_lider]) returning id into v_p;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, asignados_ids, parent_id)
  values (c_ws, 'Etapa uno zqxprueba', '', 'pendiente', 'media', 'solicitud', array[c_h], v_p) returning id into v_s1;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, asignados_ids, parent_id)
  values (c_ws, 'Etapa dos zqxprueba', '', 'pendiente', 'media', 'solicitud', array[c_a], v_p) returning id into v_s2;

  -- 5) owner (sin solo_asignadas, no asignado): nada es "suelto" para él
  r5 := 'owner suelta=' || (select public.es_sub_suelta(o) from public.ordenes_trabajo o where o.id = v_s1);

  execute 'set local role authenticated';

  -- 1) Líder técnico: ve las 2 etapas aunque no esté asignado a ellas; ninguna suelta
  perform set_config('request.jwt.claims', json_build_object('sub', c_lider, 'role', 'authenticated')::text, true);
  select 'lider ve=' || count(*) || ' sueltas=' || count(*) filter (where public.es_sub_suelta(o))
  into r1 from public.ordenes_trabajo o where o.parent_id = v_p;
  r1 := r1 || ' progreso=' || coalesce((select public.subots_progreso(o)::text from public.ordenes_trabajo o where o.id = v_p), 'null');

  -- 2) Técnico H: solo su etapa, suelta; no ve principal ni hermana
  perform set_config('request.jwt.claims', json_build_object('sub', c_h, 'role', 'authenticated')::text, true);
  select 'h ve=' || coalesce(string_agg(titulo, ',' order by titulo), 'nada')
      || ' suelta=' || coalesce(bool_and(public.es_sub_suelta(o))::text, 'null')
  into r2 from public.ordenes_trabajo o where o.id in (v_p, v_s1, v_s2);
  r2 := r2 || ' codigo=' || case when (select public.sub_ot_codigo(o) from public.ordenes_trabajo o where o.id = v_s1) like '#%-1'
                                 then 'ok' else 'mal' end;

  -- 3) Contexto de la principal para H; la hermana no
  r3 := 'ctx=' || coalesce(public.sub_ot_contexto(v_s1) ->> 'titulo', 'null')
     || ' abrir=' || coalesce(public.sub_ot_contexto(v_s1) ->> 'puede_abrir', 'null')
     || ' lideres=' || coalesce(jsonb_array_length(public.sub_ot_contexto(v_s1) -> 'lideres')::text, 'null')
     || ' hermana=' || coalesce(public.sub_ot_contexto(v_s2)::text, 'null');

  -- 4) Búsqueda: H encuentra su etapa (no la principal ni la hermana)
  r4 := 'busca=' || coalesce((select string_agg(titulo, ',' order by titulo) from public.search_ordenes_v1(c_ws, 'zqxprueba', 50)), 'nada');

  execute 'reset role';
  raise exception 'RESULTADO 1) % || 2) % || 3) % || 4) % || 5) %', r1, r2, r3, r4, r5;
end $prueba$;
