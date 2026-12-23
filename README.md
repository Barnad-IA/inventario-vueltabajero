# Inventario · Grupo Vueltabajero

Sistema web de control de inventario, entregas iniciales, traslados entre barras, hojas de cierre, cuadre de caja y remesas para las 4 sedes del Grupo Vueltabajero:

- **Vueltabajero Las Delicias**
- **Vueltabajero El Centro (Getsemaní)**
- **Mi Hermano y Yo**
- **El Patiecito Retro**

## Perfiles

| Perfil | Ruta | Rol |
|---|---|---|
| Portal de perfiles | `/` | Acceso rápido a los 4 perfiles |
| Administrador (José) | `/admin/` | Entregas iniciales (`+`), revisión física de cierres (`✓ / ✕`), caja, informes y configuración de precios/costos |
| Propietaria (Dayana) | `/propietaria/` | Resumen ejecutivo, verificación de comprobantes y confirmación bancaria de remesas |
| Contador (David) | `/contador/` | Panel financiero por sede, costos, márgenes, catálogo y exportación CSV |
| Jefe de Barra | `/barra/` | Mi Barra (3 columnas), novedades rápidas, traslados (Enviar / Pedir), Hoja de Cierre y remesa con foto |

## Base de datos
El esquema limpio para un proyecto nuevo en Supabase se encuentra en `supabase-schema.sql`.
