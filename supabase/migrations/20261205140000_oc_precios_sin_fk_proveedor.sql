-- Con FKs a ordenes_compra Y a proveedores, PostgREST veía la tabla de precios
-- como puente muchos-a-muchos entre las dos: todo embed `proveedores(...)` desde
-- ordenes_compra (lista web de main, mobile) pasó a fallar con "more than one
-- relationship was found". Sin la FK a proveedores el puente desaparece.
-- Un precio de un proveedor borrado queda huérfano y no molesta: el comparativo
-- solo lee los proveedores de cotizar_con.
ALTER TABLE public.ordenes_compra_cotizacion_precios
  DROP CONSTRAINT IF EXISTS ordenes_compra_cotizacion_precios_proveedor_id_fkey;
NOTIFY pgrst, 'reload schema';
