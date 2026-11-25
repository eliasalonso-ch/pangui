-- Valor por defecto de un paso: el móvil lo guarda como respuesta al abrir la
-- ejecución si el paso no tiene una (el técnico solo corrige lo que cambia).
-- Formas soportadas:
--   lista_verificacion → {"checked": ["Casco", "Guantes"]}
--   fecha / hora       → {"ahora_min": 0}   (ahora + N minutos, hora de Chile)
alter table public.procedimiento_pasos add column if not exists valor_default jsonb;
