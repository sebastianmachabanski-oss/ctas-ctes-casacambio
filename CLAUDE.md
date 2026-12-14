# Guía de trabajo — ctas-ctes-casacambio

App Next.js 14 + Supabase + Netlify para una casa de cambio, en migración gradual
desde un Google Sheet (solapa CAJA) que hoy sigue siendo la fuente de verdad.
Documentación clave: `docs/SINCRONIZACION.md` (sync Sheet→DB), `docs/MOTOR-CALCULO.md`
(réplica de la lógica de la planilla), `docs/BACKUPS.md`, `schema.sql` + `migrations/`.

## Preferencias de colaboración

- **Idioma**: todo en español (código comentado en español, respuestas en español).
  Registro profesional, sin voseo coloquial excesivo ni interjecciones tipo "che".
- **Migraciones SQL**: además de commitear el archivo en `migrations/`, SIEMPRE pegar
  el SQL completo en el chat listo para copiar y pegar en el SQL Editor de Supabase
  (el usuario las corre a mano), aclarando si es seguro correrla dos veces.
  Único caso con matiz: `BOOTSTRAP.sql` son más de 100 KB y en el chat no se puede usar.
  Ahí se pega **solo lo que le falta a esa base** —el delta, completo y en orden— y se
  menciona el archivo como alternativa para espejar una base entera.
- **Scripts en general**: misma regla — todo lo que el usuario deba ejecutar por su
  cuenta se pega completo en el chat, no solo se referencia el archivo.
- **Números**: formato argentino (punto de miles, coma decimal) en toda comunicación.
- **Estimaciones**: en horas de esfuerzo activo, nunca en días. Los tiempos muertos
  (esperas entre respuestas) no cuentan.
- **Formato de respuesta** (definido 27/11/2026, a pedido explícito): leer respuestas
  largas le cuesta tiempo. Entonces:
  - Contestar **solo lo que se preguntó**, en el mismo orden, sin abrir temas nuevos.
    Si aparece algo importante al margen, se menciona en una línea al final o se anota
    en el roadmap — no se desarrolla sin que lo pidan.
  - **Títulos cortos en negrita** separando cada punto. Tablas cuando hay tres o más
    datos comparables. Nada de párrafos largos seguidos.
  - **El dato primero, la recomendación después**, y claramente separados: qué es así
    hoy, y recién entonces qué conviene hacer.
  - **Sin preámbulo ni resumen de lo ya conversado.** Arrancar por la respuesta.
  - **Cerrar con la única decisión que hace falta**, si hace falta alguna. Una, no
    cuatro.
  - Ampliar solo si lo piden. La premisa es "lo básico y conciso y yo te pido ampliar".
- **El `git pull` cuando hace falta** (pedido del 2/12/2026, acotado el 14/12/2026): el
  trabajo se hace en un contenedor en la nube, y lo que se commitea no está en el disco del
  usuario hasta que él lo trae. Al principio eso cerraba cada respuesta, porque él miraba la
  app en su máquina y dos veces probó una versión vieja creyendo que era un error de código.
  Desde que la demo está desplegada ya no mira la app ahí, así que el `git pull` se le pasa
  **cuando hay un script `.mts` para correr**, y no en cada respuesta. Si toca código de la
  app y él está trabajando local, va también el `npm run dev`.
  Corolario que no cambia: lo que se escriba para que él ejecute tiene que andar en
  **Windows**.
- **`npm run verificar` antes de cada push** (pedido del 11/12/2026, por errores no
  forzados que costaron ida y vuelta). Corre los tipos, el validador de invariantes y los
  veintitantos validadores en 30 segundos. Con `-- todo` suma el build. **No se pushea
  nada que el usuario vaya a probar sin que esto esté en verde.**
  Hay tres clases de error y esto cubre una sola:
  - **De código** (una clave foránea en el orden equivocado, una ruta que no anda en
    Windows): los atrapa `verificar`.
  - **De estructura** (el mismo control en dos pantallas, un endpoint sin chequeo de
    sesión): los atrapa `validar-invariantes.mts`. Cada regla de ese archivo corresponde a
    un error que ya pasó; no se agregan reglas por las dudas.
  - **De olvido** (se acordó hacer tres cosas y se hicieron dos): no los atrapa ninguna
    máquina. Antes de decir que algo está listo, releer lo que se acordó.
- **Las tres ramas** (definido 14/12/2026): el trabajo va a la rama que el entorno asigne,
  de ahí a **`desarrollo`** —que es lo que despliega el sitio de demostración, contra la
  base de demo— y recién con el visto bueno del usuario a **`main`**, que es producción.
  `desarrollo` existe porque el nombre de la rama de trabajo cambia en cada sesión: con
  Netlify atado a ese nombre, la demo dejaba de actualizarse sin dar ningún error.
  Nada llega a `main` sin que el usuario lo diga.
- **El entorno local es opcional** (14/12/2026): el usuario mira la app en la demo
  desplegada y en producción, corre las migraciones en el editor de Supabase, y
  `npm run verificar` y el build los corro acá. Su copia en `C:\dev\ctas-ctes-casacambio`
  le sirve solo para correr los scripts `.mts` que escriben en la base. Entonces el
  `git pull` se le pasa cuando hay un script para correr, no en cada respuesta.
- **Una cosa por vez** (mismo pedido): definir bien un tema antes de pasar al
  siguiente, y no empezar a programar sobre algo que todavía no está definido.
  Encontrar un problema nuevo mientras se construye es señal de que faltaba definición,
  no una invitación a seguir avanzando.

## Las dos bases (registrado el 30/11/2026)

Hay **exactamente dos** proyectos de Supabase, y confundirlos ya costó una tarde entera:

| | Proyecto | Ref |
|---|---|---|
| **Producción** | Casa cambio | `qsvjbafbjlexaeliqmfd` |
| **Demo** | Casa-cambio-demo | `drzfkgkfggvrtdaaoowf` |

- **Los scripts muestran el ref antes de escribir.** Si el que aparece no es el que
  corresponde, cortar. `probar-circuito-cheques.mts` y `reponer-clave.mts` además esperan
  cinco segundos para dar tiempo.
- **El SQL se corre en el editor de Supabase y los scripts leen `.env.local`.** Son dos
  caminos distintos y nada garantiza que apunten al mismo lado: el 30/11/2026 las
  migraciones fueron a producción mientras la prueba corría contra demo, y durante horas
  pareció un problema de código. **Siempre decir en cuál de las dos hay que correr cada
  cosa.**
- **Los datos de demostración NO van a producción** (regla del usuario, sin excepciones).
  Por lo mismo, `probar-circuito-cheques.mts` **no se corre en producción**: escribe
  movimientos de verdad aunque después los borre. Ahí va la consulta read-only de
  `docs/CHEQUES.md`.
- **Las dos tienen que tener el mismo esquema.** `migrations/BOOTSTRAP.sql` es idempotente
  y sirve para poner al día una base con datos, no solo para una nueva.

## Reglas del dominio (no romper)

- Los importes deben coincidir EXACTO con la planilla — sin tolerancias "aceptables".
  Al leer el Sheet para cálculos usar `UNFORMATTED_VALUE` (los valores formateados
  acumulan deriva de redondeo).
- `movimientos_caja.cliente` es texto libre NO normalizado (clientes eventuales) —
  decisión de negocio del 5/7/2026, no "arreglarlo" sin pedido explícito.
- GASTOS solo existe en PESOS. El campo DEBE cargado = dinero "en la calle".
- El motor de cálculo (`src/lib/motor-calculo`) está validado contra la planilla:
  ante cualquier cambio correr `npx tsx scripts/validar-motor-calculo.mts`.
- La posición de cuentas corrientes (`src/lib/posicion.ts`) muestra los mismos importes en
  dos lugares —las tarjetas y el subtotal de cada solapa— y tienen que dar lo mismo: ante
  cualquier cambio correr `npx tsx scripts/validar-posicion.mts`. El cálculo vive en `lib`
  y no en el componente justamente para poder correrlo sin montar un navegador.
- Editar transacciones en la app NO escribe al Sheet (definido 5/7/2026): mientras
  dure la convivencia, el sync puede pisar esos cambios y es un comportamiento asumido.
- La interfaz NO menciona la planilla ni el sync (definido 25/8/2026): la app se presenta
  como el único sistema. El interruptor es `PLANILLA_ACTIVA` en `src/lib/planilla.ts`, hoy
  apagado por defecto; `NEXT_PUBLIC_PLANILLA_ACTIVA=true` devuelve todos los avisos.
  OJO: esto es SOLO lo que se ve. El sync, `excel-write` y el borrado espejado siguen
  funcionando igual, así que las ediciones se siguen pisando — con la diferencia de que
  ahora nadie lo avisa. Apagar el circuito de verdad es un trabajo aparte, pendiente.
- USDT: moneda SOLO-app, NO existe en la planilla — no hay ni una transacción cargada allá
  y no la va a haber. Desde el 25/8/2026 opera en CAJA **y en CUENTA CORRIENTE** (antes era
  solo caja); sigue sin contemplarse en TT/SWITCH. Los saldos USDT de cta cte viven solo en
  la app: si hay que reconstruir desde el Sheet, no están.
  Se cotiza como el dólar (pesos por USDT; ~1:1 contra dólar físico con spread). Las filas
  USDT se marcan `movimientos_caja.origen='app'` y el sync NO las toca (si no, se perderían).
  El alta USDT no se escribe al Sheet (evita duplicar la pata en pesos vía sync). Cuando se
  retire la planilla, `origen` deja de ser necesario pero no molesta.
- ROLES (definido 11/8/2026, ver `docs/ROLES.md`): cliente / operador / administrador /
  superadmin. El rol es la ÚNICA fuente de verdad de permisos — `ve_ganancias` ya no existe.
  NUNCA comparar roles a mano: usar los predicados de `src/lib/roles.ts` (app) y
  `es_admin()` / `es_staff()` / `ve_ganancias()` (policies de RLS). La diferencia entre
  administrador y superadmin es solo Ganancias, y las reglas de contención (nadie cambia
  su propio rol, nadie asigna un rol al que no llega, un administrador no toca la cuenta
  de un superadmin) se validan EN EL SERVIDOR, no en el navegador.
- DOS TABLAS QUE VAN A LA PAR (1/9/2026): un movimiento de cuenta corriente vive en
  `movimientos_caja` (espejo de la planilla: Transacciones, Inicio, Ganancias, Gastos)
  Y en `diario` (de donde sale el saldo del cliente: Cuentas Corrientes, Saldos
  Pendientes). Todo camino que escriba —alta, edición, borrado, sync— tiene que tocar
  las dos. El alta y el sync ya lo hacían; el borrado y la edición no, y el saldo quedaba
  mal SIN NINGUNA SEÑAL en pantalla. Se corrigió con `src/lib/diario.ts`, que ubica la
  fila gemela por CONTENIDO (cuenta + fecha + operación + monto) y solo la toca si la
  coincidencia es única — con cero o varias avisa, no adivina.
  Las patas `cc_*` las calcula SIEMPRE el motor, nunca a mano: hacerlo a mano ya produjo
  el signo invertido (1/9/2026). Y la referencia va en `evento` Y en `notas`: el sync usa
  `evento` y las pantallas caen a `notas` para lo cargado antes de esa fecha.
- BORRAR transacciones en la app SÍ limpia la fila en la planilla (definido 11/7/2026):
  se identifica por contenido y solo se limpia si la coincidencia es única — con cero o
  varias coincidencias se borra solo de la base y se avisa para el borrado manual.
  Este circuito (junto con excel-write y el sync) se elimina cuando se retire la planilla.
