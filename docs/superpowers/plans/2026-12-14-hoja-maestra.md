# Hoja maestra de materiales — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Una hoja «Maestra de materiales» en cada OT principal con sub-OTs. La base de datos la
mantiene sumada por código, la puede corregir owner/admin y es lo único que usa Cobros para los
materiales. Además, Cobros junta por código en todas las OTs.

**Architecture:** Toda la lógica de suma vive en Postgres: `recalcular_hoja_maestra`, disparada por
triggers en filas, hojas y OTs. La maestra es una hoja normal (`tipo = 'maestra'`), así que web y
mobile la editan y exportan sin pantallas nuevas. La RLS la esconde de los técnicos y de los
contratistas. Electrilam (`lineasDeOt`) la usa como única fuente de materiales cuando viene, y
junta las líneas que tienen el mismo código.

**Tech Stack:** Postgres (Supabase, PG 17), Next.js web (pangui), Expo/SQLite (pangui-native-sdk57),
monorepo Electrilam (`packages/core`, vitest).

**Spec:** `docs/superpowers/specs/2026-12-14-hoja-maestra-design.md`

## Global Constraints

- Proyecto Supabase de Pangui: `yqwsryjbmlvcghnwnzik`. Workspace Electrilam: `f1b64714-6de2-4d49-b6e4-5959553e94d7`.
- Nunca `supabase db push`: la migración se aplica sola. Si el MCP la rechaza, se le pasa el SQL al usuario para que lo corra en el SQL Editor, y después se verifica.
- El proyecto no tiene `unaccent`: para normalizar se usa `translate(lower(...), 'áéíóúü', 'aeiouu')`.
- Las columnas de la maestra tienen ids fijos: `codigo`, `material`, `unidad`, `tecnicos`, `cobrar`, `nota`, `aviso`. Nombre de la hoja: «Maestra de materiales».
- Hojas fuente: `tipo in ('materiales_usados', 'cobro')`. Códigos excluidos: `hh`, `pp`, `sinmat`.
- Comentarios en español, como el resto de cada repo.
- Repos y ramas:
  - pangui: `C:\dev\pangui`, rama `feat/hoja-maestra` (ya existe, tiene el spec).
  - mobile: `C:\dev\pangui-native-sdk57`, rama nueva `feat/hoja-maestra` desde `feat/sub-ots`. Es la fuente de OTA y contiene `7d45a76`.
  - Electrilam: `C:\dev\electrilam`, editar en el árbol actual. `excel.ts` y `excel.test.ts` son idénticos a origin/main; el resto del árbol tiene trabajo de otra sesión, **no tocarlo**. Para el deploy: commit-tree sobre origin/main.
- No hay worktrees nuevos. Nada de OTA ni deploy sin un OK explícito del usuario.
- Vitest de pangui se corre desde PowerShell en `C:\dev\pangui`, con la C mayúscula.

---

### Task 1: Migración — la maestra se arma sola y solo la ven owner/admin

**Files:**
- Create: `C:\dev\pangui\supabase\migrations\20261214150000_hoja_maestra.sql`
- Test: `C:\dev\pangui\supabase\tests\hoja_maestra.test.sql`

**Interfaces:**
- Produce: `public.recalcular_hoja_maestra(p_principal uuid) returns void` (security definer),
  `public.maestra_agregado(p_principal uuid)` y `public.hojas_maestras_ocultas() returns uuid[]`.
  Las filas de la maestra tienen `celdas` con las llaves `codigo, material, unidad, tecnicos`, más
  `cobrar, nota, aviso` cuando corresponda.

- [ ] **Step 1: Escribir el test (debe fallar antes de la migración)**

`supabase/tests/hoja_maestra.test.sql`:

```sql
-- Prueba de 20261214150000_hoja_maestra.sql contra prod.
-- Correr en UNA llamada: este archivo solo (después de aplicar la migración) o migración + archivo.
-- Termina en RAISE → rollback.
-- Esperado:
--   RESULTADO 1) filas=zqxcod:3,5|:1/2 rollo || 2) cobrar=4 tecnicos=4,5 aviso=⚠ técnicos: 3,5 → 4,5
--   || 3) filas=1 tecnicos=2 aviso=⚠ técnicos: 4,5 → 2 || 4) traer=Maestra de materiales
--   || 5) member hojas=0 filas=0
do $prueba$
declare
  c_ws    constant uuid := 'f1b64714-6de2-4d49-b6e4-5959553e94d7';
  c_owner constant uuid := '17929bdc-a2c0-4139-8469-a239feaa0f44';
  c_tec   constant uuid := 'fc340277-bfda-43d7-a89e-9683c2414cb8'; -- member
  cols    constant jsonb := '[{"id":"m","label":"Material"},{"id":"c","label":"Código"},{"id":"q","label":"Cantidad"},{"id":"u","label":"Unidad"}]';
  v_p uuid; v_s1 uuid; v_s2 uuid; v_h1 uuid; v_h2 uuid; v_m uuid; v_res jsonb;
  r1 text; r2 text; r3 text; r4 text; r5 text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', c_owner, 'role', 'authenticated')::text, true);
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids)
  values (c_ws, 'Principal zqxmaestra', '', 'pendiente', 'media', 'solicitud', 'presupuesto', array[c_tec]) returning id into v_p;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids, parent_id)
  values (c_ws, 'Etapa 1', '', 'pendiente', 'media', 'solicitud', 'presupuesto', array[c_tec], v_p) returning id into v_s1;
  insert into public.ordenes_trabajo (workspace_id, titulo, descripcion, estado, prioridad, tipo, tipo_trabajo, asignados_ids, parent_id)
  values (c_ws, 'Etapa 2', '', 'pendiente', 'media', 'solicitud', 'presupuesto', array[c_tec], v_p) returning id into v_s2;
  insert into public.hojas_inventario (workspace_id, orden_id, nombre, columnas, created_by, tipo)
  values (c_ws, v_s1, 'Materiales usados', cols, c_tec, 'materiales_usados') returning id into v_h1;
  insert into public.hojas_inventario (workspace_id, orden_id, nombre, columnas, created_by, tipo)
  values (c_ws, v_s2, 'Materiales usados', cols, c_tec, 'materiales_usados') returning id into v_h2;

  -- 1) Dos etapas con el mismo código suman; hh/pp/sinmat no entran; lo no numérico queda como texto
  insert into public.hojas_inventario_filas (hoja_id, workspace_id, orden, celdas) values
    (v_h1, c_ws, 0, '{"m":"Tubo zqx","c":"zqxcod","q":"2","u":"un"}'),
    (v_h1, c_ws, 1, '{"c":"hh","q":"3"}'),
    (v_h1, c_ws, 2, '{"c":"sinmat"}'),
    (v_h2, c_ws, 0, '{"m":"Tubo","c":"ZQXCOD","q":"1,5"}'),
    (v_h2, c_ws, 1, '{"m":"Cinta zqx","q":"1/2 rollo"}');
  select id into v_m from public.hojas_inventario where orden_id = v_p and tipo = 'maestra';
  r1 := 'filas=' || coalesce((select string_agg(coalesce(celdas ->> 'codigo', '') || ':' || coalesce(celdas ->> 'tecnicos', ''), '|' order by orden)
                              from public.hojas_inventario_filas where hoja_id = v_m), 'sin maestra');

  -- 2) Lo que corrige el admin sobrevive al recálculo y deja aviso
  update public.hojas_inventario_filas set celdas = celdas || '{"cobrar":"4"}'
  where hoja_id = v_m and celdas ->> 'codigo' = 'zqxcod';
  update public.hojas_inventario_filas set celdas = celdas || '{"q":"2,5"}'
  where hoja_id = v_h2 and celdas ->> 'c' = 'ZQXCOD';
  select 'cobrar=' || (celdas ->> 'cobrar') || ' tecnicos=' || (celdas ->> 'tecnicos') || ' aviso=' || coalesce(celdas ->> 'aviso', '')
  into r2 from public.hojas_inventario_filas where hoja_id = v_m and celdas ->> 'codigo' = 'zqxcod';

  -- 3) Etapa cancelada sale de la suma; la fila sin corrección del admin se borra
  update public.ordenes_trabajo set estado = 'cancelado' where id = v_s2;
  select 'filas=' || count(*) || ' tecnicos=' || max(celdas ->> 'tecnicos') || ' aviso=' || max(celdas ->> 'aviso')
  into r3 from public.hojas_inventario_filas where hoja_id = v_m;

  -- 4) Cobros la trae como una hoja más de la principal
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_s1;
  update public.ordenes_trabajo
  set estado = 'completado', cierre_forzado = true, cierre_forzado_motivo = 'prueba', cierre_forzado_por = c_owner
  where id = v_p;
  v_res := public.electrilam_cobros_traer(
    (select decrypted_secret from vault.decrypted_secrets where name = 'electrilam_cobros_clave'), current_date - 1);
  r4 := 'traer=' || coalesce((select string_agg(h ->> 'nombre', ' | ')
                              from jsonb_array_elements(v_res) e, jsonb_array_elements(e -> 'hojas') h
                              where (e ->> 'id')::uuid = v_p and h ->> 'tipo' = 'maestra'), 'no viene');

  -- 5) Un técnico (member) no ve la maestra. Al final: desde 'authenticated' no se vuelve a postgres.
  perform set_config('request.jwt.claims', json_build_object('sub', c_tec, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  r5 := 'member hojas=' || (select count(*) from public.hojas_inventario where id = v_m)
     || ' filas=' || (select count(*) from public.hojas_inventario_filas where hoja_id = v_m);

  raise exception 'RESULTADO 1) % || 2) % || 3) % || 4) % || 5) %', r1, r2, r3, r4, r5;
end $prueba$;
```

- [ ] **Step 2: Correr el test sin la migración y ver que falla**

Correrlo con `mcp__claude_ai_Supabase__execute_sql`, project `yqwsryjbmlvcghnwnzik`, todo el
archivo en una llamada.
Esperado: el error `RESULTADO 1) filas=sin maestra || …`, o un fallo antes de llegar ahí. En
cualquier caso no aparece el resultado esperado.

- [ ] **Step 3: Escribir la migración**

`supabase/migrations/20261214150000_hoja_maestra.sql`:

```sql
-- Hoja maestra de materiales: una por OT principal con sub-OTs, sumada por código desde las hojas
-- de materiales de toda la familia. La mantiene la base; el owner/admin corrige «Cant. a cobrar».
-- Spec: docs/superpowers/specs/2026-12-14-hoja-maestra-design.md

-- 1) Tipo nuevo y una sola maestra por OT
alter table public.hojas_inventario drop constraint if exists hojas_inventario_tipo_check;
alter table public.hojas_inventario add constraint hojas_inventario_tipo_check
  check (tipo in ('general', 'materiales_usados', 'materiales_solicitados', 'cobro', 'maestra'));
create unique index if not exists hojas_inventario_maestra_unica
  on public.hojas_inventario (orden_id) where tipo = 'maestra';

-- 2) Etiqueta de columna comparable ("Código" = "codigo"). El proyecto no tiene unaccent.
create or replace function public.norm_etiqueta(t text) returns text
language sql immutable set search_path = public as $$
  select translate(lower(trim(coalesce(t, ''))), 'áéíóúü', 'aeiouu')
$$;

-- 3) Lo que suman los técnicos, una fila por llave (código, o el texto del material si no tiene).
-- Familia = la principal + sus sub-OTs vivas y no canceladas. Columnas por etiqueta, como Cobros.
create or replace function public.maestra_agregado(p_principal uuid)
returns table (llave text, codigo text, material text, unidad text, tecnicos text, primera bigint)
language sql stable set search_path = public as $$
  with fam as (
    select p_principal as id
    union all
    select s.id from ordenes_trabajo s
    where s.parent_id = p_principal and s.deleted_at is null and s.estado <> 'cancelado'
  ),
  hojas as (
    select h.id, h.workspace_id, h.created_at,
      (select c ->> 'id' from jsonb_array_elements(h.columnas) c where norm_etiqueta(c ->> 'label') in ('material', 'item', 'descripcion') limit 1) c_mat,
      (select c ->> 'id' from jsonb_array_elements(h.columnas) c where norm_etiqueta(c ->> 'label') = 'codigo' limit 1) c_cod,
      (select c ->> 'id' from jsonb_array_elements(h.columnas) c where norm_etiqueta(c ->> 'label') in ('cantidad', 'valor') limit 1) c_cant,
      (select c ->> 'id' from jsonb_array_elements(h.columnas) c where norm_etiqueta(c ->> 'label') = 'unidad' limit 1) c_uni
    from hojas_inventario h join fam on fam.id = h.orden_id
    where h.tipo in ('materiales_usados', 'cobro')
  ),
  filas as (
    select h.workspace_id,
      nullif(trim(f.celdas ->> h.c_cod), '') cod,
      nullif(regexp_replace(trim(coalesce(f.celdas ->> h.c_mat, '')), '\s+', ' ', 'g'), '') mat,
      nullif(trim(f.celdas ->> h.c_cant), '') cant,
      nullif(trim(f.celdas ->> h.c_uni), '') uni,
      row_number() over (order by h.created_at, h.id, f.orden) n
    from hojas h join hojas_inventario_filas f on f.hoja_id = h.id
    where h.c_mat is not null or h.c_cod is not null
  ),
  validas as (
    select f.*, coalesce(lower(f.cod), 'texto:' || lower(f.mat)) llave,
      f.cant ~ '^-?[0-9]+([.,][0-9]+)?$' es_num
    from filas f
    where (f.cod is not null or f.mat is not null)
      and coalesce(lower(f.cod), '') not in ('hh', 'pp', 'sinmat')
      -- mano de obra escrita a mano ("Horas de trabajo | 3"): Cobros la lee de las hojas de las etapas
      and not (f.cod is null and (norm_etiqueta(f.uni) ~ '^(h|hh|h\.h\.?|hrs?|horas?|p|pp|personas?)$'
                                  or norm_etiqueta(f.mat) ~ '(^|\s)(hh|h\.h\.?|horas?|personas?|pp)(\s|$)'))
  )
  select v.llave,
    coalesce(min(cm.codigo), (array_agg(v.cod order by v.n) filter (where v.cod is not null))[1]),
    coalesce(nullif(min(cm.descripcion), ''), (array_agg(v.mat order by v.n) filter (where v.mat is not null))[1]),
    coalesce(nullif(min(cm.unidad), ''), (array_agg(v.uni order by v.n) filter (where v.uni is not null))[1]),
    -- "2" + "1,5" = "3,5"; lo que no es número se agrega como texto: "3 + 1/2 galon"
    concat_ws(' + ',
      replace(trim_scale(sum(replace(v.cant, ',', '.')::numeric) filter (where v.es_num))::text, '.', ','),
      string_agg(v.cant, ' + ' order by v.n) filter (where v.cant is not null and not v.es_num)),
    min(v.n)
  from validas v
  left join catalogo_materiales cm
    on v.cod is not null and cm.workspace_id = v.workspace_id and lower(cm.codigo) = lower(v.cod)
  group by v.llave
$$;

-- 4) Recalcular la maestra de una principal. Columnas del trigger: codigo, material, unidad, tecnicos
-- (y aviso, que solo escribe). cobrar y nota son del admin y nunca se tocan.
create or replace function public.recalcular_hoja_maestra(p_principal uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_ws uuid; v_hoja uuid; v_orden int; v_agg jsonb; f record;
  v_llave text; v_vistas text[] := '{}'; v_antes text; v_cobrar text; v_nuevas jsonb;
begin
  select o.workspace_id into v_ws from ordenes_trabajo o
  where o.id = p_principal and o.parent_id is null and o.deleted_at is null;
  if v_ws is null then return; end if;

  select h.id into v_hoja from hojas_inventario h
  where h.orden_id = p_principal and h.tipo = 'maestra' for update;

  -- Sin maestra todavía: solo nace en una OT con sub-OTs (lo más común: no hay nada que hacer)
  if v_hoja is null and not exists (
    select 1 from ordenes_trabajo s where s.parent_id = p_principal and s.deleted_at is null) then
    return;
  end if;

  select jsonb_object_agg(x.llave, to_jsonb(x)) into v_agg from maestra_agregado(p_principal) x;

  if v_hoja is null then
    if v_agg is null then return; end if;
    insert into hojas_inventario (workspace_id, orden_id, nombre, tipo, created_by, columnas)
    values (v_ws, p_principal, 'Maestra de materiales', 'maestra', null,
      '[{"id":"codigo","label":"Código","tipo":"texto"},{"id":"material","label":"Material","tipo":"texto"},
        {"id":"unidad","label":"Unidad","tipo":"texto"},{"id":"tecnicos","label":"Cant. técnicos","tipo":"texto"},
        {"id":"cobrar","label":"Cant. a cobrar","tipo":"numero"},{"id":"nota","label":"Nota","tipo":"texto"},
        {"id":"aviso","label":"Aviso","tipo":"texto"}]'::jsonb)
    on conflict (orden_id) where tipo = 'maestra' do nothing
    returning id into v_hoja;
    if v_hoja is null then -- la creó otra transacción recién
      select h.id into v_hoja from hojas_inventario h
      where h.orden_id = p_principal and h.tipo = 'maestra' for update;
    end if;
  end if;

  for f in select id, celdas from hojas_inventario_filas where hoja_id = v_hoja order by orden for update loop
    v_llave := coalesce(lower(nullif(trim(f.celdas ->> 'codigo'), '')),
                        'texto:' || lower(nullif(regexp_replace(trim(coalesce(f.celdas ->> 'material', '')), '\s+', ' ', 'g'), '')));
    continue when v_llave is null; -- fila en blanco que agregó el admin
    v_antes := coalesce(f.celdas ->> 'tecnicos', '');
    v_cobrar := coalesce(trim(f.celdas ->> 'cobrar'), '');
    if v_agg ? v_llave then
      v_vistas := v_vistas || v_llave;
      v_nuevas := jsonb_build_object(
        'codigo', coalesce(v_agg -> v_llave ->> 'codigo', ''),
        'material', coalesce(v_agg -> v_llave ->> 'material', ''),
        'unidad', coalesce(v_agg -> v_llave ->> 'unidad', ''),
        'tecnicos', coalesce(v_agg -> v_llave ->> 'tecnicos', ''));
      if v_cobrar <> '' and v_antes <> (v_nuevas ->> 'tecnicos') then
        v_nuevas := v_nuevas || jsonb_build_object('aviso',
          '⚠ técnicos: ' || coalesce(nullif(v_antes, ''), '0') || ' → ' || (v_nuevas ->> 'tecnicos'));
      end if;
      if f.celdas || v_nuevas <> f.celdas then -- sin cambios no se toca (updated_at = sync de mobile)
        update hojas_inventario_filas set celdas = f.celdas || v_nuevas where id = f.id;
      end if;
    elsif v_cobrar = '' then
      delete from hojas_inventario_filas where id = f.id;
    elsif v_antes <> '0' then
      update hojas_inventario_filas
      set celdas = f.celdas || jsonb_build_object('tecnicos', '0',
                     'aviso', '⚠ técnicos: ' || coalesce(nullif(v_antes, ''), '0') || ' → 0')
      where id = f.id;
    end if;
  end loop;

  select coalesce(max(orden), -1) into v_orden from hojas_inventario_filas where hoja_id = v_hoja;
  insert into hojas_inventario_filas (hoja_id, workspace_id, orden, celdas)
  select v_hoja, v_ws, v_orden + row_number() over (order by (e.x ->> 'primera')::bigint),
    jsonb_build_object('codigo', coalesce(e.x ->> 'codigo', ''), 'material', coalesce(e.x ->> 'material', ''),
                       'unidad', coalesce(e.x ->> 'unidad', ''), 'tecnicos', coalesce(e.x ->> 'tecnicos', ''))
  from jsonb_each(v_agg) e(llave, x)
  where e.llave <> all (v_vistas);
end $$;

revoke execute on function public.recalcular_hoja_maestra(uuid) from public, anon, authenticated;
revoke execute on function public.maestra_agregado(uuid) from public, anon, authenticated;

-- 5) Triggers. Las filas, por sentencia (crear una hoja inserta 23 filas de una vez). Las de la
-- maestra se saltan: así no hay recursión.
create or replace function public.trg_maestra_por_filas() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_p uuid;
begin
  if tg_op = 'INSERT' then
    select array_agg(distinct hoja_id) into v_ids from nuevas;
  elsif tg_op = 'DELETE' then
    select array_agg(distinct hoja_id) into v_ids from viejas;
  else
    select array_agg(distinct t.hoja_id) into v_ids
    from (select hoja_id from nuevas union select hoja_id from viejas) t;
  end if;
  for v_p in
    select distinct coalesce(o.parent_id, o.id)
    from hojas_inventario h join ordenes_trabajo o on o.id = h.orden_id
    where h.id = any (v_ids) and h.tipo in ('materiales_usados', 'cobro')
  loop
    perform recalcular_hoja_maestra(v_p);
  end loop;
  return null;
end $$;

drop trigger if exists trg_maestra_filas_ins on public.hojas_inventario_filas;
create trigger trg_maestra_filas_ins after insert on public.hojas_inventario_filas
  referencing new table as nuevas for each statement execute function public.trg_maestra_por_filas();
drop trigger if exists trg_maestra_filas_upd on public.hojas_inventario_filas;
create trigger trg_maestra_filas_upd after update on public.hojas_inventario_filas
  referencing old table as viejas new table as nuevas for each statement execute function public.trg_maestra_por_filas();
drop trigger if exists trg_maestra_filas_del on public.hojas_inventario_filas;
create trigger trg_maestra_filas_del after delete on public.hojas_inventario_filas
  referencing old table as viejas for each statement execute function public.trg_maestra_por_filas();

-- Hoja borrada, movida, cambiada de tipo o de columnas (sus filas, si se borran en cascada, ya no
-- encuentran la hoja: este trigger cubre ese caso)
create or replace function public.trg_maestra_por_hoja() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_p uuid;
begin
  if not (old.tipo in ('materiales_usados', 'cobro')
          or (tg_op = 'UPDATE' and new.tipo in ('materiales_usados', 'cobro'))) then
    return null;
  end if;
  for v_p in
    select distinct coalesce(o.parent_id, o.id) from ordenes_trabajo o
    where o.id = old.orden_id or (tg_op = 'UPDATE' and o.id = new.orden_id)
  loop
    perform recalcular_hoja_maestra(v_p);
  end loop;
  return null;
end $$;

drop trigger if exists trg_maestra_hoja on public.hojas_inventario;
create trigger trg_maestra_hoja after delete or update of tipo, orden_id, columnas on public.hojas_inventario
  for each row execute function public.trg_maestra_por_hoja();

-- Sub-OT nueva, cancelada/reactivada, movida o borrada
create or replace function public.trg_maestra_por_ot() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE'
     and (old.estado = 'cancelado') is not distinct from (new.estado = 'cancelado')
     and old.parent_id is not distinct from new.parent_id
     and old.deleted_at is not distinct from new.deleted_at then
    return null;
  end if;
  if new.parent_id is not null then perform recalcular_hoja_maestra(new.parent_id); end if;
  if tg_op = 'UPDATE' and old.parent_id is not null and old.parent_id is distinct from new.parent_id then
    perform recalcular_hoja_maestra(old.parent_id);
  end if;
  return null;
end $$;

drop trigger if exists trg_maestra_ot on public.ordenes_trabajo;
create trigger trg_maestra_ot after insert or update of estado, parent_id, deleted_at on public.ordenes_trabajo
  for each row execute function public.trg_maestra_por_ot();

-- 6) RLS: la maestra solo para owner/admin; nunca para contratistas (envíos).
-- Las filas no pueden preguntarle a hojas_inventario (su RLS esconde la maestra y el "not exists"
-- daría verdadero): las ids ocultas salen de una función security definer, una vez por consulta.
create or replace function public.hojas_maestras_ocultas() returns uuid[]
language sql stable security definer set search_path = public as $$
  select case when my_rol() in ('owner', 'admin') then '{}'::uuid[]
              else coalesce(array_agg(h.id), '{}'::uuid[]) end
  from hojas_inventario h
  where h.workspace_id = my_workspace_id() and h.tipo = 'maestra'
$$;

alter policy hojas_select on public.hojas_inventario
  using (workspace_id = (select my_workspace_id()) and (tipo <> 'maestra' or (select my_rol()) in ('owner', 'admin')));
alter policy hojas_update on public.hojas_inventario
  using (workspace_id = (select my_workspace_id()) and (tipo <> 'maestra' or (select my_rol()) in ('owner', 'admin')))
  with check (workspace_id = (select my_workspace_id()) and (tipo <> 'maestra' or (select my_rol()) in ('owner', 'admin')));
alter policy hojas_delete on public.hojas_inventario
  using (workspace_id = (select my_workspace_id()) and (tipo <> 'maestra' or (select my_rol()) in ('owner', 'admin')));
alter policy hojas_insert on public.hojas_inventario
  with check (workspace_id = (select my_workspace_id()) and tipo <> 'maestra');
alter policy hojas_select_envio on public.hojas_inventario
  using (orden_id = any ((select ots_recibidas())::uuid[]) and tipo <> 'maestra');
alter policy hojas_update_envio on public.hojas_inventario
  using (orden_id = any ((select ots_recibidas())::uuid[]) and tipo <> 'maestra');
alter policy hojas_insert_envio on public.hojas_inventario
  with check (orden_id = any ((select ots_recibidas())::uuid[]) and tipo <> 'maestra');

alter policy filas_select on public.hojas_inventario_filas
  using (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())));
alter policy filas_insert on public.hojas_inventario_filas
  with check (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())));
alter policy filas_update on public.hojas_inventario_filas
  using (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())))
  with check (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())));
alter policy filas_delete on public.hojas_inventario_filas
  using (workspace_id = (select my_workspace_id()) and hoja_id <> all ((select hojas_maestras_ocultas())));
alter policy filas_all_envio on public.hojas_inventario_filas
  using (hoja_id in (select h.id from hojas_inventario h
                     where h.orden_id = any ((select ots_recibidas())::uuid[]) and h.tipo <> 'maestra'))
  with check (hoja_id in (select h.id from hojas_inventario h
                          where h.orden_id = any ((select ots_recibidas())::uuid[]) and h.tipo <> 'maestra'));

-- 7) Las principales que ya tienen sub-OTs
select public.recalcular_hoja_maestra(p.id)
from ordenes_trabajo p
where p.parent_id is null and p.deleted_at is null
  and exists (select 1 from ordenes_trabajo s where s.parent_id = p.id and s.deleted_at is null);
```

- [ ] **Step 4: Probar migración + test juntos, sin dejar nada aplicado**

Pegar `migración + "\n" + test` en **una** llamada a `execute_sql`. El RAISE final hace rollback
de todo, migración incluida.
Esperado: `ERROR: RESULTADO 1) filas=zqxcod:3,5|:1/2 rollo || 2) cobrar=4 tecnicos=4,5 aviso=⚠ técnicos: 3,5 → 4,5 || 3) filas=1 tecnicos=2 aviso=⚠ técnicos: 4,5 → 2 || 4) traer=Maestra de materiales || 5) member hojas=0 filas=0`.
Si algo no calza, corregir la migración y repetir. Errores probables:
- `trim_scale` no existe: es PG13+, debería estar.
- Las transition tables con varios eventos: por eso son 3 triggers separados.
- `jsonb_each(null)`: no devuelve filas, está bien.

- [ ] **Step 5: Commit (sin aplicar a prod todavía)**

```bash
cd C:/dev/pangui
git add supabase/migrations/20261214150000_hoja_maestra.sql supabase/tests/hoja_maestra.test.sql
git commit -m "feat(db): hoja maestra de materiales en OTs con sub-OTs

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Electrilam — materiales desde la maestra y juntar por código

**Files:**
- Modify: `C:\dev\electrilam\packages\core\src\cobros\excel.ts` (`lineasDeOt`, l. 132–253, y un helper nuevo justo antes)
- Test: `C:\dev\electrilam\packages\core\test\cobros\excel.test.ts` (agregar un `describe` al final)

**Interfaces:**
- Consume: la hoja `{ tipo: "maestra", filas: [{ codigo, material, unidad, tecnicos, cobrar, nota, aviso }] }` tal como la arma `otsDePangui` (`apps/web/lib/cobros/pangui.ts`, que no cambia).
- Produce: `export function juntarPorCodigo(lineas: Linea[]): Linea[]`.

- [ ] **Step 1: Escribir los tests que fallan**

Al final de `packages/core/test/cobros/excel.test.ts`; `ot`, `catalogo`, `lineasDeOt` y `HojaCobro`
ya están arriba en el archivo:

```ts
describe("lineasDeOt: hoja maestra y códigos juntos", () => {
  const COLS_COD = [{ id: "m", label: "Material" }, { id: "c", label: "Código" }, { id: "q", label: "Cantidad" }, { id: "u", label: "Unidad" }];
  const usados = (nombre: string, ...filas: [string, string, string][]): HojaCobro =>
    ({ tipo: "materiales_usados", nombre, columnas: COLS_COD, filas: filas.map(([m, c, q]) => ({ m, c, q, u: "" })) });
  const COLS_M = ["codigo", "material", "unidad", "tecnicos", "cobrar", "nota", "aviso"].map((id) => ({ id, label: id }));
  const maestra = (...filas: Record<string, string>[]): HojaCobro => ({ tipo: "maestra", nombre: "Maestra de materiales", columnas: COLS_M, filas });
  const conCodigo = (o: OtCobro) => lineasDeOt(o, catalogo).filter((l) => l.codigo && l.codigo !== "revnor" && l.codigo !== "reveme");

  it("sin maestra: el mismo código en dos días va en una línea con la suma", () => {
    expect(conCodigo(ot([usados("Materiales usados", ["Tubo", "tubled18", "2"], ["Tubo", "tubled18", "1,5"])])))
      .toEqual([{ texto: "3,5 Tubo", codigo: "tubled18", cantidad: 3.5 }]);
  });

  it("una cantidad que no es número no se suma: queda aparte", () => {
    expect(conCodigo(ot([usados("Materiales usados", ["Cinta", "cinta", "1"], ["Cinta", "cinta", "1/2 rollo"])]))).toHaveLength(2);
  });

  it("una hoja que queda sin líneas pierde su título", () => {
    const l = lineasDeOt(ot([usados("Sala 1", ["Tubo", "tubled18", "2"]), usados("Sala 2", ["Tubo", "tubled18", "1"])]), catalogo);
    expect(l.map((x) => x.texto)).not.toContain("── Sala 2 ──");
    expect(l.find((x) => x.codigo === "tubled18")).toMatchObject({ texto: "3 Tubo", cantidad: 3 });
  });

  it("con maestra: los materiales salen solo de ella, Cant. a cobrar gana, 0 no se cobra, las hh de las etapas siguen", () => {
    const o = ot([
      maestra(
        { codigo: "tubled18", material: "Tubo", unidad: "un", tecnicos: "3", cobrar: "" },
        { codigo: "cajpla", material: "Caja", unidad: "un", tecnicos: "2", cobrar: "5" },
        { codigo: "AA", material: "Apoyo", unidad: "", tecnicos: "1", cobrar: "0" },
      ),
      usados("P1-1 Excavación · Materiales usados", ["Tubo", "tubled18", "3"], ["", "hh", "4"], ["", "pp", "2"]),
    ]);
    const l = lineasDeOt(o, catalogo);
    expect(l[0]).toEqual({ texto: "Revisión normal", codigo: "revnor", cantidad: 8 });
    expect(conCodigo(o)).toEqual([
      { texto: "3 Tubo", codigo: "tubled18", cantidad: 3 },
      { texto: "5 Caja", codigo: "cajpla", cantidad: 5 },
    ]);
    expect(l.some((x) => x.texto.startsWith("──"))).toBe(false);
  });

  it("con maestra: una cantidad de texto va en la nota y sin cantidad, para que la ponga Claudio", () => {
    expect(conCodigo(ot([maestra({ codigo: "cinta", material: "Cinta", unidad: "", tecnicos: "3 + 1/2 rollo", cobrar: "" })])))
      .toEqual([{ texto: "Cinta (3 + 1/2 rollo)", codigo: "cinta" }]);
  });
});
```

- [ ] **Step 2: Correrlos y ver que fallan**

Run: `cd C:/dev/electrilam/packages/core && npx vitest run test/cobros/excel.test.ts -t "hoja maestra"`
Esperado: FAIL. Todavía no se suma, y la maestra se lee como una hoja más.

- [ ] **Step 3: Implementar**

En `packages/core/src/cobros/excel.ts`, justo antes del comentario `/**` que abre `lineasDeOt`
(línea 116):

```ts
/** Hoja que arma Pangui en la OT principal con sub-OTs: un material por fila, ya sumado. Columnas con ids fijos. */
const MAESTRA = "maestra";
const NUMERO = /^-?\d+(?:[.,]\d+)?$/;
/**
 * La maestra como hoja de materiales común: "Cant. a cobrar" si el admin la puso, si no lo de los
 * técnicos; "0" = no se cobra. Una cantidad que no es número ("3 + 1/2 galon") va al texto y sin
 * cantidad, para que la ponga Claudio.
 */
function maestraComoUsados(m: HojaCobro): HojaCobro {
  const filas = m.filas.flatMap((f) => {
    const q = String(f.cobrar ?? "").trim() || String(f.tecnicos ?? "").trim();
    if (q === "0") return [];
    const material = String(f.material ?? "").trim();
    const exacta = !q || NUMERO.test(q);
    return [{ material: exacta ? material : `${material} (${q})`, codigo: String(f.codigo ?? ""), cantidad: exacta ? q : "", unidad: String(f.unidad ?? "") }];
  });
  return {
    tipo: "materiales_usados", nombre: m.nombre, autor: m.autor, filas,
    columnas: [{ id: "material", label: "Material" }, { id: "codigo", label: "Código" }, { id: "cantidad", label: "Cantidad" }, { id: "unidad", label: "Unidad" }],
  };
}

const esTitulo = (l: Linea) => !l.codigo && l.cantidad == null && /^── .* ──$/.test(l.texto);
/** La línea empieza con su cantidad escrita como número ("2 Tubo", no "1/2 rollo Cinta"): solo esas se suman. */
const SUMABLE = /^-?\d+(?:[.,]\d+)?(\s|$)/;

/**
 * Todo se cobra junto: el mismo código dos veces (un día y otro en "Materiales usados", o dos
 * hojas) va en una línea con la suma, donde salió primero. Lo que no es número no se suma y queda
 * aparte. Un título de hoja que queda sin líneas se va.
 */
export function juntarPorCodigo(lineas: Linea[]): Linea[] {
  const primera = new Map<string, Linea>();
  const out: Linea[] = [];
  for (const l of lineas) {
    const k = l.codigo ? norm(l.codigo) : "";
    const sumable = !!k && l.cantidad != null && SUMABLE.test(l.texto);
    const p = sumable ? primera.get(k) : undefined;
    if (p) {
      const n = Math.round((p.cantidad! + l.cantidad!) * 1000) / 1000;
      p.texto = p.texto.replace(/^-?\d+(?:[.,]\d+)?/, String(n).replace(".", ","));
      p.cantidad = n;
      continue;
    }
    if (sumable) primera.set(k, l);
    out.push(l);
  }
  return out.filter((l, i) => !esTitulo(l) || (i + 1 < out.length && !esTitulo(out[i + 1])));
}
```

Dentro de `lineasDeOt`:

1. Después de `let dudoso = false;` agregar:

```ts
  // Con maestra (OT con sub-OTs), los materiales salen solo de ella; de las otras hojas, solo la mano de obra.
  const maestra = ot.hojas.find((h) => h.tipo === MAESTRA);
  const deMaestra = maestra ? maestraComoUsados(maestra) : null;
  const hojas = deMaestra ? [deMaestra, ...ot.hojas.filter((h) => h !== maestra)] : ot.hojas;
```

2. En `const sinUsados = !ot.hojas.some(...)`, cambiar `ot.hojas` por `hojas`. En el loop,
   `for (const hoja of ot.hojas)` pasa a `for (const hoja of hojas)`.

3. Al principio del cuerpo del loop, después de
   `if (solicitud && !sinUsados) continue; // lo pedido no es lo usado`:

```ts
    const soloManoDeObra = !!deMaestra && hoja !== deMaestra;
```

   y cambiar la línea `titulos.push({ at: materiales.length, texto: ... });` por
   `if (!soloManoDeObra) titulos.push({ at: materiales.length, texto: ... });`, dejando el mismo
   texto de antes.

4. En la rama con código, cambiar

```ts
        if (codigo) {
          materiales.push({ texto: [cant, (obs || item || codigo) + sufijo].filter(Boolean).join(" "), codigo, cantidad: numero(cant) ?? undefined });
          continue;
        }
```

   por

```ts
        if (codigo) {
          if (!soloManoDeObra) materiales.push({ texto: [cant, (obs || item || codigo) + sufijo].filter(Boolean).join(" "), codigo, cantidad: numero(cant) ?? undefined });
          continue;
        }
```

5. Después de `if (codigos.some((c) => manoDeObra(c, n))) continue; // "Horas hombre" / "Personas" escrito a mano` agregar:

```ts
      if (soloManoDeObra) continue; // el material ya viene sumado en la maestra
```

6. En el `return [...]` del final, cambiar `...materiales,` por `...juntarPorCodigo(materiales),`.

- [ ] **Step 4: Correr toda la suite de cobros**

Run: `cd C:/dev/electrilam/packages/core && npx vitest run test/cobros && npx tsc --noEmit`
Esperado: PASS en todo, incluidos los tests que ya existían. Si uno viejo esperaba dos líneas con
el mismo código, se ajusta al comportamiento nuevo (es el objetivo de 3b), con una línea en el
commit que lo explique.

- [ ] **Step 5: Commit en la rama actual, solo estos dos archivos**

```bash
cd C:/dev/electrilam
git add packages/core/src/cobros/excel.ts packages/core/test/cobros/excel.test.ts
git commit -m "feat(cobros): materiales desde la hoja maestra de Pangui y juntar por código

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- packages/core/src/cobros/excel.ts packages/core/test/cobros/excel.test.ts
```

---

### Task 3: Web pangui — maestra primera y nunca en informes, exportes ni copias

**Files:**
- Modify: `C:\dev\pangui\lib\hojas-api.ts` (l. 13 `HojaTipo`, l. 15 `HOJA_TEMPLATES`, l. 64 `fetchHojas`, l. 84 `fetchHojasCalculadas`, l. 167 `copyHojaToOrden`)
- Modify: `C:\dev\pangui\lib\queries.ts:280-289` (`useHojasInventario`)
- Modify: `C:\dev\pangui\app\(app)\ordenes\OrdenesBandeja.tsx:1600-1604`
- Modify: `C:\dev\pangui\supabase\functions\export-schedules-cron\index.ts:156-159`
- Test: `C:\dev\pangui\tests\lib\hojas-maestra.test.ts`

**Interfaces:**
- Produce: `export function maestraPrimero<T extends { tipo?: string | null }>(hojas: T[]): T[]` en `lib/hojas-api.ts`.

- [ ] **Step 1: Test que falla**

`tests/lib/hojas-maestra.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { maestraPrimero } from "@/lib/hojas-api";

describe("maestraPrimero", () => {
  it("pone la maestra primero y deja el resto en su orden", () => {
    const hojas = [{ id: "a", tipo: "materiales_usados" }, { id: "b", tipo: "maestra" }, { id: "c", tipo: "general" }];
    expect(maestraPrimero(hojas).map((h) => h.id)).toEqual(["b", "a", "c"]);
  });
});
```

Run (PowerShell): `cd C:\dev\pangui; npx vitest run tests/lib/hojas-maestra.test.ts`
Esperado: FAIL, «maestraPrimero is not a function».

- [ ] **Step 2: Implementar en `lib/hojas-api.ts`**

- `HojaTipo`: `export type HojaTipo = "general" | "materiales_usados" | "materiales_solicitados" | "cobro" | "maestra";`
- `HOJA_TEMPLATES`, como última entrada:

```ts
  // La crea y la llena la base (recalcular_hoja_maestra) en la OT principal con sub-OTs; solo
  // owner/admin la ven. Nunca se ofrece al crear (SHEET_TYPES no la lista).
  maestra: { nombre: "Maestra de materiales", columnas: [] },
```

- Antes de `fetchHojas`:

```ts
/** La maestra de materiales va primera en la OT principal; el resto, en su orden. */
export function maestraPrimero<T extends { tipo?: string | null }>(hojas: T[]): T[] {
  return [...hojas].sort((a, b) => Number(b.tipo === "maestra") - Number(a.tipo === "maestra"));
}
```

- `fetchHojas`: `return (data ?? []) as Hoja[];` pasa a `return maestraPrimero((data ?? []) as Hoja[]);`
- `fetchHojasCalculadas`: después de `.eq("orden_id", ordenId)` agregar
  `.neq("tipo", "maestra") // cobro interno: nunca en el PDF ni en el Excel de la OT`
- `copyHojaToOrden`: como primera línea de la función,

```ts
  if (source.tipo === "maestra") throw new Error("La hoja maestra no se copia: se arma sola en la OT principal.");
```

- [ ] **Step 3: Los otros lectores**

- `lib/queries.ts` (`useHojasInventario`): `return data ?? [];` pasa a `return maestraPrimero(data ?? []);`
  y se agrega `import { maestraPrimero } from "@/lib/hojas-api";`.
- `OrdenesBandeja.tsx`, en la consulta de exportación (l. ~1601,
  `.select("id, nombre, columnas, orden_id")`): agregar `.neq("tipo", "maestra")` antes de
  `.order("created_at")`.
- `supabase/functions/export-schedules-cron/index.ts:157-159`: agregar `.neq("tipo", "maestra")`
  después de `.in("orden_id", ordenIds)` y, antes del primer `.from(...)`, el comentario
  `// service role se salta la RLS: la maestra (cobro interno) se excluye a mano`.

- [ ] **Step 4: Verificar**

PowerShell: `cd C:\dev\pangui; npx vitest run tests/lib/hojas-maestra.test.ts tests/lib/hojas-informe.test.ts tests/components/HojaSpreadsheet.test.tsx; npx tsc --noEmit`
Esperado: PASS y tsc limpio. Si tsc reclama un `Record<HojaTipo, …>` incompleto en otro lado, se
agrega `maestra` con el mismo criterio: nunca se ofrece y no tiene columnas de plantilla.

- [ ] **Step 5: Commit**

```bash
cd C:/dev/pangui
git add lib/hojas-api.ts lib/queries.ts "app/(app)/ordenes/OrdenesBandeja.tsx" supabase/functions/export-schedules-cron/index.ts tests/lib/hojas-maestra.test.ts
git commit -m "feat(web): hoja maestra primera; fuera de informes, exportes y copias

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Mobile — maestra primera, sin cambio de tipo, sin copia

**Files:**
- Modify: `C:\dev\pangui-native-sdk57\lib\db\repositories\hojas.ts:81-83` (`getHojasForOrden`)
- Modify: `C:\dev\pangui-native-sdk57\app\(stack)\orden\hoja.tsx:241` (`tipoMenu`)
- Modify: `C:\dev\pangui-native-sdk57\features\hojas\api.ts:406-412` (`copyHojaToOrden`)

**Interfaces:** ninguna nueva. Mobile no agrega `maestra` a `HojaTipo` (su `Record` de plantillas
la exigiría): compara `tipo` como string.

- [ ] **Step 1: Rama**

```bash
cd C:/dev/pangui-native-sdk57
git status --short   # debe estar limpio; si no, preguntar al usuario
git switch -c feat/hoja-maestra feat/sub-ots
```

- [ ] **Step 2: Cambios**

- `getHojasForOrden`: `ORDER BY datetime(created_at) ASC` pasa a
  `ORDER BY (tipo = 'maestra') DESC, datetime(created_at) ASC`, con el comentario
  `-- la maestra de materiales (OT con sub-OTs) va primera`.
- `hoja.tsx`: `const tipoMenu = hojaId ? (` pasa a
  `const tipoMenu = hojaId && (hoja?.tipo as string) !== "maestra" ? (`, con el comentario arriba
  `// La maestra la arma la base: cambiarle el tipo la rompería.`
- `features/hojas/api.ts`, en `copyHojaToOrden`, como primera línea:

```ts
  if ((source.tipo as string) === "maestra") throw new Error("La hoja maestra no se copia: se arma sola en la OT principal.");
```

  Los dos flujos de copia de `hoja.tsx` (l. 61 y 170) ya muestran `err.message` en un Alert.

- [ ] **Step 3: Verificar**

Run: `cd C:/dev/pangui-native-sdk57 && npx tsc --noEmit`
Esperado: limpio.

- [ ] **Step 4: Commit**

```bash
git add lib/db/repositories/hojas.ts "app/(stack)/orden/hoja.tsx" features/hojas/api.ts
git commit -m "feat(mobile): hoja maestra primera, sin cambio de tipo ni copia

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Deploy (cada paso con OK explícito del usuario)

- [ ] **Step 1: Migración a prod.** `mcp__claude_ai_Supabase__apply_migration` con name
  `hoja_maestra` y el contenido del archivo. Si la rechaza, se le pasa el SQL al usuario para el
  SQL Editor. Después se corre `supabase/tests/hoja_maestra.test.sql` solo, que tiene que dar el
  mismo RESULTADO de Task 1 Step 4. Se revisa además que las OTs con sub-OTs existentes tengan su
  maestra:
  `select o.numero, h.id is not null as tiene from ordenes_trabajo o left join hojas_inventario h on h.orden_id = o.id and h.tipo = 'maestra' where o.parent_id is null and exists (select 1 from ordenes_trabajo s where s.parent_id = o.id and s.deleted_at is null);`
  Si una principal no tiene ningún material, es correcto que no tenga maestra.
- [ ] **Step 2: Electrilam.** Commit-tree sobre origin/main con índice temporal, sin checkout:

```bash
cd C:/dev/electrilam && git fetch origin
export GIT_INDEX_FILE=$(mktemp)
git read-tree origin/main
git update-index --add --cacheinfo 100644,$(git hash-object -w packages/core/src/cobros/excel.ts),packages/core/src/cobros/excel.ts
git update-index --add --cacheinfo 100644,$(git hash-object -w packages/core/test/cobros/excel.test.ts),packages/core/test/cobros/excel.test.ts
sha=$(git commit-tree $(git write-tree) -p origin/main -m "feat(cobros): materiales desde la hoja maestra de Pangui y juntar por código

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>")
unset GIT_INDEX_FILE
git diff --stat origin/main $sha   # solo esos 2 archivos
git push origin $sha:main
```

  Antes de empujar, verificar con `git archive $sha | tar -x -C <scratchpad>/e` y los tests del
  core ahí, siguiendo el flujo de memoria de Electrilam: junctions de node_modules.
- [ ] **Step 3: Web pangui.** Push de `feat/hoja-maestra` y PR a main. El merge y el deploy de
  Vercel los decide el usuario. Edge function:
  `npx supabase functions deploy export-schedules-cron --project-ref yqwsryjbmlvcghnwnzik`.
- [ ] **Step 4: OTA.** Solo cuando el usuario lo pida, desde `feat/hoja-maestra` de mobile, que
  contiene `7d45a76`. iOS runtime 1.6.1 y Android 1.6.0, por separado (ver memoria de sub-OTs).
- [ ] **Step 5: QA manual con el usuario.** En una OT de prueba con 2 sub-OTs:
  1. Un técnico carga materiales en las dos etapas.
  2. El admin ve la maestra sumada y el técnico no la ve.
  3. El admin pone «Cant. a cobrar», el técnico cambia una cantidad y aparece el aviso.
  4. Se cierra todo, «Traer» en Electrilam `/cobros` y se revisa que salga una línea por código.
