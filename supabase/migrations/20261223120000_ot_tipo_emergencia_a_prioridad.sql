-- «Emergencia» es una prioridad (prioridad = 'urgente', se lee "Emergencia"), no un tipo de trabajo.
-- Las OTs que ya tienen tipo_trabajo = 'emergencia' (historial, cobros, analítica) se quedan como están:
-- por eso el CHECK sigue aceptándolo. Lo que se cierra es la entrada nueva: una OT que se crea con ese tipo,
-- o a la que se le pone, queda reactiva + urgente (teléfonos sin actualizar, automatizaciones o planes viejos).

create or replace function private.ot_tipo_emergencia_a_prioridad()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or old.tipo_trabajo is distinct from 'emergencia' then
    new.tipo_trabajo := 'reactiva';
    new.prioridad := 'urgente';
  end if;
  return new;
end
$$;

drop trigger if exists trg_ot_tipo_emergencia_a_prioridad on public.ordenes_trabajo;
create trigger trg_ot_tipo_emergencia_a_prioridad
  before insert or update of tipo_trabajo on public.ordenes_trabajo
  for each row
  when (new.tipo_trabajo = 'emergencia')
  execute function private.ot_tipo_emergencia_a_prioridad();
