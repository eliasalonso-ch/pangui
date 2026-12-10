-- OT de presupuesto de Electrilam completada → avisa a la app de Electrilam (POST /api/pangui), que pasa el presupuesto
-- a «Ejecutado sin OC». También cuando a una OT ya completada le ponen o cambian el N° de presupuesto (caso #1602).
-- Clave = el mismo secreto del Vault que validan las funciones electrilam_cobros_*.
create or replace function private.electrilam_presupuesto_terminado() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform net.http_post(
    url     := 'https://electrilam.vercel.app/api/pangui',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-clave', (select decrypted_secret from vault.decrypted_secrets where name = 'electrilam_cobros_clave')
    ),
    body    := jsonb_build_object('ot', new.numero, 'presupuesto', new.presupuesto, 'completado_en', coalesce(new.completado_en, now()))
  );
  return null;
end
$$;

create trigger electrilam_presupuesto_terminado
after update of estado, presupuesto, tipo_trabajo on public.ordenes_trabajo
for each row
when (
  new.workspace_id = 'f1b64714-6de2-4d49-b6e4-5959553e94d7'
  and new.estado = 'completado' and new.tipo_trabajo = 'presupuesto' and new.deleted_at is null
  and coalesce(new.presupuesto, '') <> ''
  and (old.estado is distinct from new.estado or old.presupuesto is distinct from new.presupuesto
       or old.tipo_trabajo is distinct from new.tipo_trabajo)
)
execute function private.electrilam_presupuesto_terminado();
