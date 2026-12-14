# La demo desplegada

Un sitio web con el sistema andando contra la base de **demostración**, para mandarle el
link a un interesado y que lo use por su cuenta.

No reemplaza a la demostración en vivo: la complementa. Después de la reunión, el link
queda y la persona vuelve a entrar cuando quiere, que es cuando se convence o no.

> **Es un SEGUNDO sitio en Netlify.** El que ya existe apunta a la base del cliente y no
> se toca. Lo único distinto entre los dos es a qué base leen.

**La dirección, desplegada el 3/12/2026:** https://mictactedemo.netlify.app

Verificado el mismo día: lee la base de demostración, los cuatro encabezados de seguridad
llegan al navegador y las cuentas que muestra son las del elenco ficticio.

---

## Antes de empezar

| | |
|---|---|
| La base de demostración | `drzfkgkfggvrtdaaoowf` (Casa-cambio-demo), sembrada |
| Un usuario para entrar | `demo@ejemplo.com`, con la clave repuesta sin cambio obligatorio |
| La cuenta de Netlify | La misma donde vive el sitio del cliente |

Si la base no está sembrada, los pasos están en `demo/README.md`.

---

## 1. Crear el sitio

1. [netlify.com](https://netlify.com) → **Add new site** → **Import an existing project**.
2. GitHub → repositorio **ctas-ctes-casacambio**.
3. **La rama NO es `main`.**

### Por qué la rama importa: se despliega `desarrollo` (14/12/2026)

`main` es lo que está en producción en lo del cliente. La demo tiene que mostrar lo que
todavía no se desplegó, así que va sobre otra rama.

Durante las primeras semanas el sitio apuntó directo a la rama de trabajo
(`claude/gallant-wozniak-hyt3lc`). Eso tiene un problema: **ese nombre lo asigna el
entorno y cambia en cada sesión**. Cuando cambia, Netlify sigue construyendo desde una
rama que ya nadie mueve, la demo deja de actualizarse y no aparece ningún error — el
síntoma es "probé y no se ven los cambios", que es exactamente el que más tiempo cuesta
diagnosticar.

Por eso existe **`desarrollo`**, una rama fija: en *Branch to deploy* va `desarrollo` y
no se toca nunca más.

### El circuito

| Dónde | Rama | Base | Cuándo se mueve |
|---|---|---|---|
| Demo | `desarrollo` | Demo `drzfkgkfggvrtdaaoowf` | cada vez que hay algo para probar |
| Producción | `main` | Producción `qsvjbafbjlexaeliqmfd` | cuando lo probado se aprueba |

El trabajo se hace en la rama que el entorno asigne, se mergea a `desarrollo` para que el
usuario lo pruebe en la demo, y recién con el visto bueno se mergea a `main`.

Consecuencia a tener presente: **la demo muestra siempre lo último**, incluso cosas a
medio terminar. Antes de mandar el link, abrirlo.

4. El resto de las opciones de build ya vienen en `netlify.toml`. No tocarlas.
5. **Antes de Deploy**: *Show advanced* → cargar las variables del punto siguiente.

---

## 2. Las variables

Las tres salen de Supabase, en el proyecto **Casa-cambio-demo**: *Project Settings → API*.

| Variable | Valor |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://drzfkgkfggvrtdaaoowf.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | La clave **anon** del proyecto de demo |
| `SUPABASE_SERVICE_ROLE_KEY` | La clave **service_role** del proyecto de demo |

Opcional: `NEXT_PUBLIC_APP_NOMBRE` para que el sistema se llame como el interesado espera.
Sin ella se llama "Mi Cuenta Corriente".

### Las que NO hay que poner, y por qué

Esto importa más que lo anterior.

| Variable | Qué pasaría si se pone |
|---|---|
| `SYNC_SECRET` | **Habilita el sync.** El identificador del Google Sheet está escrito en el código y es el del cliente REAL: una corrida contra la demo le borraría los datos de demostración y le cargaría los movimientos verdaderos del cliente. |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Lo mismo: es la credencial que el sync necesita para leer esa planilla. |
| `NEXT_PUBLIC_PLANILLA_ACTIVA` | Devuelve a la interfaz los avisos sobre la planilla, que en una demostración no significan nada. |
| `WRITE_SOURCE` | Activa la escritura hacia la planilla del cliente. |

**Sin esas cuatro, el sitio de demo no tiene forma de tocar nada del cliente.** Es la
separación que hace seguro mandar el link.

### Una que sí corre sola

`cotizaciones-scheduled` se ejecuta cada quince minutos y guarda las cotizaciones de
referencia del mercado en la base que esté configurada. En la demo es inofensivo, y además
conviene: la pizarra de cotizaciones muestra valores de verdad.

---

## 3. Publicar y probar

Deploy tarda unos tres minutos. Cuando termine, abrir la dirección y revisar, en este
orden:

1. **Entrar** con `demo@ejemplo.com`. Si pide cambiar la clave, es que se repuso sin
   `--sin-cambio-obligatorio`: volver a reponerla con esa bandera.
2. **Inicio**: las tarjetas de caja con saldos en varias monedas.
3. **Cartera de cheques**: las cinco tarjetas, la banda de tasa y la concentración por
   librador. Si la cartera está vacía, falta correr `scripts/sembrar-cheques-demo.mts`.
4. **Auditoría**: el registro con Lucía, Martín y Ana, y el detalle de una edición.
5. **Salir y entrar como `cliente@ejemplo.com`**: tiene que ver solo su cuenta corriente.

Si los cinco pasan, el link se puede mandar.

---

## 4. Qué decirle al interesado

Tres cosas, y conviene decirlas:

- **Los datos son ficticios.** Los nombres son inventados y las operaciones generadas.
- **Puede romper lo que quiera.** Cargar, editar, borrar: se vuelve a sembrar en un minuto.
- **Hay dos usuarios.** El de la casa de cambio y el del cliente final, para ver las dos
  caras del sistema.

---

## 5. Cuando termine la evaluación

El link queda abierto para cualquiera que lo tenga. Para cerrarlo, en Netlify:
*Site configuration → General → Danger zone*, y ahí **Stop builds** o borrar el sitio.

Una alternativa menos drástica es cambiarle la clave a los dos usuarios de demostración
con `scripts/reponer-clave.mts`: el sitio sigue en pie pero ya nadie entra.
