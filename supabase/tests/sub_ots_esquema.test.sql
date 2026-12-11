-- Prueba de 20261211120000_sub_ots.sql §1 (esquema, N°, cierre, borrado) contra prod (Electrilam).
-- Correr en UNA llamada: migración completa + este archivo. Termina en RAISE 'RESULTADO …'
-- a propósito → rollback total (incluye los pg_net encolados).
-- Esperado:
--   RESULTADO 1) idx=1,2 presu=-,- || 2) nieta=Una sub-OT no puede tener sub-OTs
--   || 3) Faltan sub-OTs por cerrar: P9999-2 -> completado || 4) sinflag=completado
--   || 5) codigo=ok || 6) borradas=1 || 7) default=true/false
--   || 8) hija-ajena-ignorada=completado || 9) hija-de-cerrada=La OT principal está cerrada
do $prueba$
declare
  c_ws    constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
  c_owner constant uuid := '17929bdc-a2c0-4139-8469-a239feaa0f44';
  v_p uuid; v_h1 uuid; v_h2 uuid; v_q uuid; v_qh uuid; v_x uuid; v_aj uuid; v_pr uuid;
  -- workspace ajeno (de prod: 94be4366…)
  c_ws2    constant uuid := '94be4366-36e3-4c19-810e-cefc799c533e';
  r1 text; r2 text; r3 text; r4 text; r5 text; r6 text; r7 text; r8 text; r9 text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);

  -- Principal de presupuesto con regla de cierre + 2 etapas (la 1 trae presupuesto: debe quedar null).
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, presupuesto)
  values (c_ws, 'Principal zqxprueba', '', 'pendiente', 'media', 'solicitud', 'presupuesto', 'P9999 Rev.1')
  returning id into v_p;
  update public.ordenes_trabajo set requiere_subots_cerradas = true where id = v_p;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, presupuesto, parent_id)
  values (c_ws, 'Etapa 1', '', 'pendiente', 'media', 'solicitud', 'presupuesto', 'P9999', v_p) returning id into v_h1;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, parent_id)
  values (c_ws, 'Etapa 2', '', 'pendiente', 'media', 'solicitud', 'presupuesto', v_p) returning id into v_h2;

  -- 1) correlativo + presupuesto limpiado
  select 'idx=' || string_agg(sub_indice::text, ',' order by sub_indice)
      || ' presu=' || string_agg(coalesce(presupuesto, '-'), ',' order by sub_indice)
  into r1 from public.ordenes_trabajo where parent_id = v_p;

  -- 2) un solo nivel
  begin
    insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, parent_id)
    values (c_ws, 'Nieta', '', 'pendiente', 'media', 'solicitud', v_h1);
    r2 := 'nieta=aceptada';
  exception when others then r2 := 'nieta=' || sqlerrm;
  end;

  -- 3) cierre bloqueado con P9999-2 abierta; cancelada cuenta como cerrada
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_h1;
  begin
    update public.ordenes_trabajo
    set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
    where id = v_p;
    r3 := 'sin bloqueo';
  exception when others then r3 := sqlerrm;
  end;
  update public.ordenes_trabajo set estado = 'cancelado' where id = v_h2;
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_p;
  r3 := r3 || ' -> ' || (select estado from public.ordenes_trabajo where id = v_p);

  -- 4/5) sin la regla cierra con etapa abierta; N° sin presupuesto ni n_serie = #numero-1
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo)
  values (c_ws, 'Sin regla zqxprueba', '', 'pendiente', 'media', 'solicitud', 'reactiva') returning id into v_q;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, parent_id)
  values (c_ws, 'Etapa Q', '', 'pendiente', 'media', 'solicitud', 'reactiva', v_q) returning id into v_qh;
  r5 := case when (select public.sub_ot_codigo(o) from public.ordenes_trabajo o where o.id = v_qh)
                  = '#' || (select numero from public.ordenes_trabajo where id = v_q) || '-1'
             then 'codigo=ok'
             else 'codigo=' || coalesce((select public.sub_ot_codigo(o) from public.ordenes_trabajo o where o.id = v_qh), 'null') end;
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_q;
  r4 := 'sinflag=' || (select estado from public.ordenes_trabajo where id = v_q);

  -- 6) borrar la principal borra sus etapas
  update public.ordenes_trabajo set deleted_at = now() where id = v_q;
  r6 := 'borradas=' || (select count(*) from public.ordenes_trabajo where parent_id = v_q and deleted_at is not null);

  -- 7) default del workspace: solo principales
  update public.workspaces set requiere_subots_cerradas_global = true where id = c_ws;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo)
  values (c_ws, 'Default zqxprueba', '', 'pendiente', 'media', 'solicitud') returning id into v_x;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, parent_id)
  values (c_ws, 'Etapa X', '', 'pendiente', 'media', 'solicitud', v_x);
  select 'default=' || string_agg(requiere_subots_cerradas::text, '/' order by parent_id nulls first)
  into r7 from public.ordenes_trabajo where id = v_x or parent_id = v_x;

  -- 8) parent_id editado a mano hacia una principal de OTRO workspace: esa hija no bloquea el cierre
  -- (corre como postgres, sin RLS: simula el PATCH del dueño de la OT ajena; la guardia de OTs recibidas lee los claims).
  -- Principal con la regla activa.
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo)
  values (c_ws, 'Regla zqxprueba', '', 'pendiente', 'media', 'solicitud', 'reactiva') returning id into v_pr;
  update public.ordenes_trabajo set requiere_subots_cerradas = true where id = v_pr;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo)
  values (c_ws2, 'Ajena zqxprueba', '', 'pendiente', 'media', 'solicitud') returning id into v_aj;
  perform set_config('request.jwt.claims', json_build_object('sub', '758af123-f5b1-4df5-aef4-c1f38f59ac83', 'role', 'authenticated')::text, true);
  update public.ordenes_trabajo set parent_id = v_pr where id = v_aj;
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);
  begin
    update public.ordenes_trabajo
    set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
    where id = v_pr;
    r8 := 'hija-ajena-ignorada=' || (select estado from public.ordenes_trabajo where id = v_pr);
  exception when others then r8 := 'hija-ajena-bloquea=' || sqlerrm;
  end;

  -- 9) no se crean etapas bajo una principal cerrada (v_pr ya está completada)
  begin
    insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, parent_id)
    values (c_ws, 'Hija de cerrada', '', 'pendiente', 'media', 'solicitud', v_pr);
    r9 := 'hija-de-cerrada=aceptada';
  exception when others then r9 := 'hija-de-cerrada=' || sqlerrm;
  end;

  raise exception 'RESULTADO 1) % || 2) % || 3) % || 4) % || 5) % || 6) % || 7) % || 8) % || 9) %', r1, r2, r3, r4, r5, r6, r7, r8, r9;
end $prueba$;
