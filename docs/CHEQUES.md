# Cheques

Cómo la app trata los cheques como **instrumentos** y no como una moneda más.
Definido el 22/11/2026. La estructura está en `migrations/2026-11-22_cheques.sql`.

> **Estado al 23/11/2026: construido, menos el OCR.** Andan el alta de N cheques dentro
> de Nueva operación, la cartera, la ficha con el curso, los cambios de estado, la imagen
> del cheque y la siembra para la demostración. Lo único que falta de lo que se había
> planeado es la lectura automática: ver *El OCR*, al final.

---

## Por qué no alcanza con una moneda

Mil dólares son mil dólares. Un cheque es un **objeto específico**: librador, banco,
número, importe, fecha de pago, y un estado que cambia en el tiempo.

Hasta hoy un cheque es un importe en la columna `CHEQUES` de `movimientos_caja`. Eso
alcanza para el margen del descuento —la cartera se valúa a nominal y la ganancia se
reconoce al tomar el documento, criterio del 11/8/2026— pero no para contestar lo que
una casa que descuenta cheques necesita saber todos los días:

- **¿Qué vence esta semana?**
- **¿Qué está vencido y todavía no deposité?**
- **¿Cuánto tengo colgado del mismo librador?**

Ninguna de las tres se contesta con un importe en una columna, por más bien que se lea
la foto. **Por eso el OCR no es el principio del problema, es el final.**

## Para quién es

Para el producto y los clientes que **descuentan** cheques: compran el documento a
descuento y necesitan gestionar la cobranza y los rechazos.

El cliente actual solo toma **cheques al día** y, hasta donde sabemos, no los registra.
Para él el calendario queda vacío y esto no cambia nada — que es la prueba de que el
modelo tolera el caso simple sin un circuito aparte.

---

## La estructura

```
movimientos_caja ──1:N──> cheques ──1:N──> cheques_eventos
   (la plata)          (el instrumento)      (su curso)
```

**La plata no se duplica.** Los importes siguen viviendo en `movimientos_caja`. Las dos
tablas nuevas guardan el instrumento y su historia, nunca una segunda contabilidad.

`cheques_descuadrados()` existe para avisar si las dos se despegan: la suma de los
cheques de un movimiento tiene que dar su columna `CHEQUES`. Es la misma clase de regla
que valida `scripts/validar-posicion.mts` — dos lugares que muestran lo mismo tienen
que dar lo mismo. **Devuelve vacío cuando está todo bien.**

### Papel y echeq son el mismo instrumento

Lo que cambia es la **puerta de entrada**, no el objeto:

| | Papel | Echeq |
|---|---|---|
| Identificador | banda CMC7 | ID de COELSA |
| Cómo entran los datos | a mano, después OCR | archivo estructurado |
| Endoso | físico | electrónico y trazable |
| Calendario, estados, alertas, riesgo | **idénticos** | **idénticos** |

Separarlos en dos tablas duplicaría todo lo que está en la última fila. Una tabla,
columna `tipo`, dos caminos de ingreso.

---

## Flujo 1 · El alta: el cheque entra por la operación

**Un cheque nunca se carga suelto.** Aparece porque alguien hizo una transacción, y esa
transacción tiene su contrapartida en plata. Un inventario cargado aparte no cerraría
nunca contra la caja.

Y **una operación trae N cheques**: el cliente llega con cinco y se lleva un solo pago.

```
Nueva operación · COMPRA · CHEQUES
├─ Cliente, fecha
├─ Cheques
│    + Cheque 1   nº · banco · librador · CUIT · importe · fecha de pago
│    + Cheque 2   …
│    Total nominal                    $ 1.250.000   ← calculado, no se tipea
├─ Pesos entregados                   $ 1.180.000
└─ Margen del descuento               $    70.000   ← lo que ya calcula el motor
```

Al guardar:

1. Se escribe el movimiento en `movimientos_caja` como hoy, con el **total** en
   `CHEQUES` — el motor de cálculo no se toca.
2. Se escribe **una fila en `cheques`** por cada cheque, con `movimiento_id` apuntando
   al movimiento.
3. Se escribe **una fila en `cheques_eventos`** por cada uno, con estado `en_cartera`.
4. Si la operación es de cuenta corriente, además va a `diario` como cualquier otra:
   la regla de las dos tablas que van a la par no cambia.

**Validación al guardar:** la suma de los cheques tiene que dar el total. Si no da, no
se guarda.

**Duplicados.** Si entra un cheque papel con el mismo número y banco que uno que ya está
en cartera, la pantalla **avisa y deja seguir**: el mismo número se repite entre bancos y
un cheque rechazado puede volver a entrar legítimamente. Un echeq con un ID ya cargado,
en cambio, se rechaza: ese identificador es único de verdad.

**El caso simple.** Recibir un cheque al día como pago, sin descuento, usa el mismo
circuito: el cheque cuelga del movimiento que sea. No hace falta un flujo aparte.

### Los tres números del alta, y quién pone cada uno

| | Quién lo pone |
|---|---|
| **Nominal** | La suma de los cheques de la lista. No se tipea. |
| **Cotización** | El operador. Es obligatoria. |
| **Pesos que salen** | El motor: nominal × cotización. No se tipea. |

La cotización es **pesos por peso de nominal**: 0,88 quiere decir que se pagan 88 por
cada 100 de cheque. Es lo que la app guarda y lo que el motor usa.

### La tasa, segunda entrada de la cotización

Agregada el 27/11/2026. **Nadie negocia en cotización.** El cliente dice *"te lo tomo al
tres y medio mensual"* y el operador tiene que convertir de cabeza, con el plazo en el
medio. Esa cuenta es donde se pierde plata.

Entonces en una COMPRA de CHEQUES aparece una casilla **Tasa mensual** al lado de
Cotización, y las dos están atadas: se escribe una y se completa la otra.

```
Cotización      0,9125        Tasa mensual     3,50
75 días de plazo promedio     Directa sobre el nominal
```

Cuatro decisiones, todas en `src/lib/cheques-tasa.ts`:

- **La tasa es DIRECTA y MENSUAL.** Directa es sobre el nominal, que es como se habla en
  el mostrador; la efectiva —sobre la plata puesta— se muestra en la ficha del cheque
  pero no se tipea. Mensual porque nadie cotiza "tasa del período".
- **Escala lineal, no capitaliza.** 3,5 % a 60 días es 7 %, no 7,12 %. Es la convención
  de la calle.
- **El plazo sale de los cheques**, promedio ponderado por importe. Por eso la casilla
  está apagada hasta que haya cheques cargados, y lo dice.
- **Lo que se guarda sigue siendo la cotización.** La tasa no se persiste: es una ayuda
  de carga, no un dato nuevo. Nada cambia en la base ni en el motor.

Si se agrega un cheque después de tipear la tasa, el plazo cambia y **la cotización se
recalcula sola** para respetar la tasa pactada. Al revés sería peor que no tener el
campo: la pantalla mostraría una tasa que no es la de la cotización que se va a guardar.

La aritmética la cubre `scripts/validar-tasa-cheques.mts`, incluida la ida y vuelta entre
las dos casillas.

## Flujo 2 · La cartera: lo que se mira todos los días

Pantalla nueva, **Cartera de cheques**. Es el producto de todo esto; lo demás es
alimentarla.

```
Vencen hoy            3 cheques     $   420.000
Vencen esta semana   11 cheques     $ 2.180.000
Vencidos sin depositar  2 cheques   $   310.000   ← en rojo
Rechazados en gestión   1 cheque    $    85.000   ← en rojo
────────────────────────────────────────────────
Total en cartera     47 cheques     $ 9.640.000
```

Debajo, la lista ordenada por `fecha_pago`, filtrable por estado, con el librador y los
días que faltan. Y una vista de **concentración por librador**: diez cheques del mismo
librador son **un** riesgo, no diez. Esa es la pregunta que no se puede contestar hoy
ni en la planilla.

## Flujo 3 · Depósito

Se eligen uno o varios cheques en cartera y se marcan como depositados, con la fecha.

- `cheques.estado` → `depositado`
- una fila en `cheques_eventos`

**No mueve plata.** El cheque ya se pagó cuando se descontó; depositarlo es un trámite.

## Flujo 4 · Acreditación

El banco pagó. `estado` → `acreditado`, su fila de evento, el cheque sale del calendario
**y se registra el movimiento de plata**.

> **Esto cambió el 27/11/2026.** Antes la acreditación no movía nada: se suponía cargada
> aparte, a mano, como cualquier otro ingreso. Nadie lo enlazaba ni avisaba si no se
> hacía, y la consecuencia era visible — la tarjeta CHEQUES de Inicio nunca se vaciaba.
> No era la cartera: era el acumulado histórico de compras, cobrados incluidos.

### El movimiento que genera

| Campo | Valor |
|---|---|
| Operación | VENTA |
| Moneda propia | CHEQUES |
| Moneda externa | PESOS |
| Monto | El nominal de los cheques acreditados |
| Cotización | **1** — el banco paga el valor escrito, no hay quita |
| Cliente | **El banco del cheque**, o `COBRO DE CHEQUES` si no está cargado |
| Resultado | `cheques = −nominal` · `pesos = +nominal` |

**El cliente es el banco, no quien trajo el cheque.** Poner al cliente original le
duplicaría el volumen operado —te vendió el cheque y después te lo "compró"— y ensuciaría
cualquier reporte por cliente.

### Por qué no cambia Ganancias

Un cheque de 100 comprado en 88:

| | Antes | Ahora |
|---|---|---|
| Calce | 0 | 100 × (1,00 − 0,88) = 12 |
| Valuación del stock a nominal | 12 | 0 |
| **Ganancia** | **12** | **12** |

Valuar la cartera a nominal **es** anticipar este cobro. Registrarlo no agrega ganancia:
le saca el supuesto.

### Las reglas que respeta

- **`diario` Y `movimientos_caja`**, con el mismo `vinculo`. Regla del dominio del
  1/9/2026.
- **`origen = 'app'`**, y no se escribe a la planilla. Esta fila no existe allá: la genera
  la app al marcar el cheque. Un sync la borraría igual que borraría las de USDT, y si la
  oficina además carga el cobro en la planilla, se duplicaría.
- **La fecha es la del hecho**, no la del día en que se marca. El diálogo la pide. Un
  cobro cargado tres días tarde tiene que entrar con la fecha en que el banco pagó, o el
  arqueo de ese día no cierra.
- **La plata primero, el estado después.** Si fallara al revés, el cheque quedaría
  acreditado sin su plata y nadie lo notaría hasta el arqueo.
- **Un movimiento por banco.** Acreditar de una tanda cheques de bancos distintos son
  cobros distintos; mezclarlos obligaría a inventar un cliente que no es ninguno.

### Cobro por ventanilla

No todo cheque pasa por el banco. Si se cobra en la ventanilla el día de pago, va de
`en_cartera` directo a `acreditado`, **sin depositarse**.

> Antes la máquina asumía que todo cheque se depositaba, y para registrar un cobro de
> ventanilla había que marcarlo `depositado` primero: un hecho que no ocurrió, anotado en
> un historial que después nadie puede desmentir.

Es el **mismo estado** que la acreditación bancaria y el mismo movimiento de plata. La
diferencia —si pasó o no por el banco— ya la dice el evento anterior; dos estados para el
mismo hecho duplicarían las reglas sin agregar información.

### Deshacer

`acreditado` **dejó de ser terminal** y deshacer **borra el movimiento** de las dos tablas.
Antes un clic equivocado solo ponía mal un estado; ahora mete dinero en la caja, y una
operación que mueve plata sin forma de deshacerse se arregla tocando la base.

**Vuelve de donde vino**, no siempre al mismo lugar: a `depositado` si se cobró por banco,
a `en_cartera` si fue por ventanilla. Lo resuelve `estadoAnterior()` leyendo el historial.
Mandarlo siempre a `depositado` inventaría un depósito que nunca ocurrió — el mismo error
que el cobro de ventanilla obligaba a cometer.

Por eso la ficha ofrece **un solo botón** aunque la máquina admita dos destinos: no es una
elección del operador, y pedirle que recuerde cómo se cobró ese cheque sería pedirle que
haga el trabajo del historial.

El movimiento se ubica por `cheques_eventos.movimiento_id` — la columna que la tabla tenía
declarada y vacía desde el 22/11/2026, porque hasta ahora solo la escribía el alta. Si un
cheque se acreditó antes de esa fecha no hay movimiento que borrar, y la pantalla lo dice
en vez de quedarse callada.

### Dónde se hace

Desde la ficha de a uno, o **desde la cartera en tanda**: se eligen los depositados y se
acreditan juntos. Es el caso normal —el banco paga veinte el mismo día— y antes obligaba a
entrar cheque por cheque.

La selección no puede mezclar estados: con unos en cartera y otros depositados ninguna de
las dos acciones vale para todos, y la pantalla lo explica en vez de dejar un botón
apagado sin motivo.

## Flujo 5 · Rechazo — el único que cuesta

Es el evento que justifica todo lo anterior. La casa ya pagó por un documento que no se
cobró.

```
estado → rechazado
└─ ¿qué se hace con la plata?
   ├─ se le debita al cliente en su cuenta corriente   → movimiento
   ├─ el cliente lo repone en efectivo                 → movimiento
   └─ se asume la pérdida                              → movimiento
```

### Las salidas, una por una (27/11/2026)

Cheque de **100.000** comprado en **88.000** (cotización 0,88).

**Marcar `rechazado` no mueve plata.** El cheque todavía puede reintentarse: no pasó nada
definitivo. La plata se mueve al **resolver** el rechazo, que es un segundo momento.

| Salida | Estado | Movimientos |
|---|---|---|
| Reintentar el depósito | `depositado` | ninguno |
| Repone en efectivo | `devuelto` | VENTA · CHEQUES → PESOS · 100.000 · cot 1 |
| Se lo debito en cuenta | `devuelto` | esa VENTA **+** CTA CTE · EGRESAN · PESOS · 100.000 |
| Canje por otro cheque | `devuelto` | esa VENTA **+** COMPRA del cheque nuevo |
| Nadie lo levanta | `incobrable` | esa VENTA **+** GASTOS · PESOS · 100.000 |

**Se le cobra el NOMINAL, no lo adelantado.** El cliente endosó un documento de 100.000 y
garantizó que se pagaba: debe 100.000. Devolver solo los 88.000 dejaría a la casa
trabajando gratis, habiendo puesto la plata y corrido el riesgo. El campo queda editable
para negociar caso por caso.

**La cuenta corriente necesita dos filas, no una.** El motor no tiene columna
`CC CHEQUES` y corta con un error explícito, así que el cheque sale contra caja y la
cuenta del cliente se debita por separado. Neto: el cheque sale, la caja de pesos no se
mueve, el cliente queda debiendo.

### Cómo se resuelve en pantalla

Desde la ficha de un cheque rechazado, el botón **Resolver el rechazo** abre un panel con
las tres salidas con plata, la fecha y el importe recuperado. Las otras dos —reintentar y
dar por incobrable— siguen siendo botones de la máquina de estados, porque no hay nada que
preguntar.

El panel es una pantalla y no un botón más porque **cuánto se recupera y de dónde viene
son decisiones del momento**: no están en ningún dato previo.

- El importe **arranca en el nominal** y es editable. No puede superarlo: si hay
  intereses, van como una operación aparte.
- En el canje se muestra, mientras se carga, cuánto vale de más el cheque nuevo. Esa
  diferencia es la ganancia del canje, y sale sola del spread entre las dos cotizaciones.
- El cheque nuevo queda con el vínculo al que rebotó en sus notas.

Las tres terminan en `devuelto` y **la plata se escribe antes que el estado**, igual que en
la acreditación: si fallara al revés, el cheque quedaría resuelto sin su plata y nadie lo
notaría hasta el arqueo. Si falla cualquier paso se deshace todo lo anterior.

El endpoint es `/api/cheques/resolver-rechazo`, aparte de `/api/cheques/estado` porque
este último solo cambia estados.

### El incobrable

Estado propio, no `devuelto`: ahí el cliente resolvió y se llevó el papel; acá la casa se
quedó con un documento que no vale. Mezclarlos haría que la pérdida por incobrables deje
de poder consultarse.

**Son dos movimientos, y el porqué importa.** Lo natural sería una venta a cotización
cero, pero el motor convierte el cero en uno y registraría un cobro que nunca pasó. Y un
`FALTANTE` deja la caja bien pero **Ganancias peor**: esa operación no entra al cálculo,
así que el cheque seguiría contando como stock valuado a nominal y mostraría ganancia por
algo que nunca se cobró.

| | Caja | Ganancias |
|---|---|---|
| Compra | −88.000 | — |
| Salida del cheque a nominal | +100.000 | +12.000 (calce) |
| Gasto | −100.000 | −100.000 |
| **Neto** | **−88.000** | **−88.000** |

**El gasto es por el nominal y no por lo pagado** porque los 12.000 de descuento ya se
habían reconocido al comprar. Dar de baja el documento entero borra la ganancia que no
existió y el capital que sí se puso. Si el gasto fuera 88.000, la pérdida informada sería
76.000.

El gasto lleva el concepto fijo `CHEQUE INCOBRABLE` en el campo CLIENTE, que es por donde
la pantalla de Gastos busca: así la pérdida por cheques se consulta aparte del alquiler y
los sueldos.

**Se puede deshacer:** vuelve a `rechazado` y se borran las dos filas. El gasto se ubica
por la referencia, que lleva el id del cheque para que la coincidencia sea única.

---

En los tres casos hay un movimiento, y **su id va guardado en el evento**
(`cheques_eventos.movimiento_id`). Para eso existe esa columna: para poder
reconstruir, meses después, qué se hizo con cada rechazo y cuánto costó.

> **Esto todavía no está conectado a la pantalla (23/11/2026).** El botón de rechazo
> cambia el estado y deja el evento, pero no ofrece las tres salidas ni arma el
> movimiento: hoy hay que cargarlo por separado en Nueva operación, y el enlace entre el
> evento y ese movimiento queda sin hacer. Es la entrada **6.6** del roadmap.

Desde `rechazado` el cheque puede ir a `devuelto` (se le devolvió el papel al cliente) o
quedarse en gestión de cobro.

## Flujo 6 · Endoso

### Qué es

Un cheque es un **título de crédito**: circula. Endosarlo es firmarlo al dorso y
transferirle la propiedad a un tercero, que pasa a ser el nuevo tenedor con derecho a
cobrarlo.

No es ni un cobro ni una venta: es **usar el cheque como medio de pago**. En vez de darle
plata al proveedor se le da un documento que alguien más le va a pagar. La casa deja de ser
tenedora y pasa a ser **endosante**, que no es lo mismo que no ser nada.

### El riesgo no se va con el papel

Todos los que firman un cheque quedan **solidariamente obligados**. Si rebota, el que lo
recibió se lo reclama a la casa, que ya no lo tiene pero sigue respondiendo.

**Salir de la cartera y salir de la exposición son dos cosas distintas.** Hasta el
30/11/2026 la app las trataba como una sola: un endosado desaparecía de la concentración
por librador, que es justo donde hay que verlo.

La excepción es el **endoso sin garantía**, que libera de responder. Entregar un cheque al
portador sin firmarlo es el mismo caso —no se es endosante— y entra por la misma puerta.
Por eso se guarda en `cheques.endoso_con_garantia`: decide si el cheque sigue contando.

Como la casa **nunca se entera** de que un cheque endosado se cobró —el papel ya no es
suyo y de un cobro normal nadie avisa—, la regla es por descarte: sigue contando hasta la
fecha de pago más 30 días, y pasado eso se asume cobrado. Si hubiera rebotado, alguien
habría vuelto.

### Cuántos endosos admite

El tope no está en la Ley 24.452 sino en la **Reglamentación de la Cuenta Corriente
Bancaria del BCRA, punto 5.1.1**:

| | Endosos |
|---|---|
| Cheque común, papel | 1 |
| Cheque de pago diferido, papel | 2 |
| E-cheq | sin límite |

No cuentan los endosos que las entidades financieras hacen para obtener financiación, ni
los hechos a favor de una entidad financiera o de un fiduciario de un fideicomiso
financiero. **Una casa de cambio no es entidad financiera**, así que el endoso que el
cliente le hace al descontar sí consume uno.

Consecuencia práctica: **un cheque común en papel que llegó por descuento ya no se puede
endosar.** La clase se deduce de los datos que ya hay —si `fecha_emision` es igual a
`fecha_pago` es al día, si es anterior es diferido— y la pantalla **avisa, no bloquea**: el
dato puede estar incompleto (la fecha de emisión es opcional, un cheque al portador no
consumió endoso, un endoso en procuración tampoco cuenta) y frenar una operación legítima
sobre algo incierto es peor que informar.

> El texto del BCRA fija el régimen para cheques presentados hasta el **31/12/27** y esas
> fechas se prorrogan seguido. Si deja de coincidir, se corrige en `cheques-endoso.ts`.

### Los tres casos

En la acreditación y el rechazo la contrapartida siempre era pesos. Acá depende de qué se
pagó:

| Caso | Movimientos | Estado |
|---|---|---|
| Cancelar saldo de un proveedor con cuenta corriente | VENTA · CHEQUES → PESOS **+** CTA CTE · EGRESAN · PESOS | **hecho** |
| Pagar un gasto | VENTA · CHEQUES → PESOS **+** GASTOS · PESOS | **hecho** |
| Entregarlo como pago de una compra de moneda | COMPRA · DOLARES → CHEQUES, una sola fila | **hecho** |

### El tercer caso se resuelve en el alta, no en la ficha

Pagar una compra de moneda con cheques **ya funcionaba**: es una operación común con
CHEQUES como moneda externa, y el motor la calcula sin nada especial. Lo que faltaba era
poder decir **cuáles** cheques se entregaban, así que seguían en la cartera y en el
calendario de vencimientos para siempre.

Ahora, en Nueva operación, aparece un selector de la cartera cuando corresponde. **La
condición la da el motor y no una lista de operaciones escrita a mano**: si la pata de
CHEQUES del movimiento es negativa, salen cheques. Cualquier combinación nueva que los
haga salir queda cubierta sola.

**No genera movimientos propios.** La operación ya tiene su pata de cheques; lo único que
falta es sacarlos de la cartera, marcarlos `endosado` y dejar la referencia al movimiento.
Por eso este caso es más simple que los otros dos, no más complejo.

**La regla espejo del alta:** cuando el cheque entra, la suma de los cheques define el
nominal de la operación; cuando sale, la suma de los elegidos tiene que dar la pata de
CHEQUES. Lo valida el formulario y lo vuelve a validar el servidor, contra el estado real
de cada cheque: entre que se dibujó la lista y se apretó guardar, otro operador pudo mover
alguno.

Una operación **no puede traer y entregar cheques a la vez**. Son dos cosas distintas y
mezclarlas en una fila haría que la suma no pudiera cerrar contra nada.

Los dos primeros comparten todo salvo la contrapartida. En los dos el cheque sale y entran
los mismos pesos, que salen enseguida, así que **la caja de pesos no se mueve**:

- **A una cuenta corriente** → un `EGRESAN` que le baja la deuda al proveedor.
- **Para pagar un gasto** → un `GASTOS` en pesos con el concepto que se escriba, que es
  por donde después lo busca la pantalla de Gastos. Mismo mecanismo que la baja de un
  incobrable, con otro concepto y otro importe.

### El importe no es el nominal

Si el proveedor lo toma "al 95", se entrega un cheque de 100.000 para cancelar 95.000 de
deuda. La cotización es 0,95 y la ganancia son 7.000 sobre los 88.000 que se pusieron. Por
eso el panel pregunta cuánto reconocieron.

### Deshacer, y el rebote posterior

`endosado` **dejó de ser terminal**. El endosante responde solidariamente, así que si el
cheque rebota después de entregarlo hay que poder registrarlo: `endosado → rechazado`.
Antes no había forma y el reclamo vivía en un mail.

---

## Flujo 7 · Devolución desde la cartera

El cliente se arrepiente, o la casa no quiere el cheque: se le devuelve el papel y él
devuelve la plata que se le adelantó. **No rebotó nada** — la operación se deshace.

### Es el revés de la devolución que sale de un rechazo

Aunque el estado final sea el mismo, el importe que propone la pantalla es distinto, y esa
diferencia es el negocio entero:

| | Importe que arranca | Por qué |
|---|---|---|
| Devolución desde cartera | **lo que costó** | No pasó nada malo: se devuelve lo adelantado |
| Devolución al resolver un rechazo | **el nominal** | El cliente endosó un documento que no se pagó |

Si devuelve exactamente lo que se le dio, la cotización de salida es la de compra, el
spread es cero y la casa no gana ni pierde — que es lo correcto. Si devuelve algo más por
los días que la casa estuvo sin la plata, la diferencia aparece como ganancia sin ninguna
cuenta aparte.

Si no se encuentra la operación que trajo el cheque, el campo queda **vacío** en vez de
proponer el nominal: sugerir cobrarle de más a un cliente que no hizo nada mal sería peor
que no sugerir nada.

### Por dónde vuelve la plata

| | |
|---|---|
| En efectivo | La salida del cheque ya la hace entrar a la caja. Nada más |
| Debitada en su cuenta | Además un `EGRESAN` que lo deja debiendo, y los pesos se cancelan |

### Desde un rechazo no se ofrece como botón

Es una de las salidas del panel de resolución, que además registra la plata. Como botón
suelto quedaban **dos caminos al mismo estado**, uno con movimiento y otro sin, y el que
no registra nada no avisa.

## Flujo 8 · Venta — el redescuento

Volver a descontar el cheque en otra financiera. La casa lo tomó al 88 y lo vende al 92:
**la diferencia entre los dos descuentos es el resultado.** Para algunas oficinas ese es
el negocio, no una variante.

### Dónde se carga, y por qué

**En Nueva operación**, como `VENTA · CHEQUES → PESOS`. No hay panel en la ficha.

Es la línea que ordena todo el circuito:

| | |
|---|---|
| **Nueva operación** | El cheque es la **mercadería** de un intercambio que se está decidiendo ahora |
| **La cartera / la ficha** | El cheque es un **instrumento** al que le pasó algo |

Comprar, vender y entregar cheques como pago de una compra de moneda son intercambios:
el motor calcula las dos patas y no hay nada que agregar. Depositar, acreditar y rechazar
son constataciones. Y endosar contra una cuenta corriente o contra un gasto va por la
ficha **además** por una razón técnica: el motor no puede expresarlos en una fila, porque
no existe `CC CHEQUES` y GASTOS solo existe en pesos.

Ofrecer la venta como botón de la ficha habría obligado a una segunda forma de registrar
la misma operación, con su propio cálculo. Es exactamente así como se desincronizan dos
números. `SOLO_POR_OPERACION` lo deja escrito y el validador lo cuida.

### Estado propio, no `endosado`

Para entregarle el cheque a la financiera hay que endosarlo: **el acto jurídico es el
mismo.** Pero la operación no: endosar cancela una deuda, vender da liquidez. Con un solo
estado, la pregunta *"¿cuánto gano redescontando?"* no se puede contestar.

**El estado sale de la operación, no de una pregunta más en el formulario.** Si lo que se
vende son los CHEQUES, es un redescuento → `vendido`. Si los cheques son la pata externa
—se pagó una compra de moneda con ellos— es un endoso → `endosado`.

Lo que sí se comparte es todo lo que depende del acto jurídico: la responsabilidad
solidaria (misma columna `endoso_con_garantia`, mismo cómputo en la exposición) y el
límite de endosos del BCRA. Un vendido con garantía sigue contando en la concentración por
librador, igual que un endosado.

### El resultado, antes de confirmar

El selector muestra **cuánto costó el paquete elegido, cuánto pagan y cuánto se gana**.
Sin eso, vender sería apretar un botón a ciegas: la pantalla diría cuánto te pagan pero no
cuánto te costó, que es la mitad de la decisión.

El costo sale de la operación que trajo cada cheque, **prorrateado por importe** (decisión
del 30/11/2026). Es aproximado cuando los cheques de una misma tanda vencen en fechas
distintas, y la pantalla lo dice en vez de presentarlo como exacto. Si de alguno no se
encuentra la operación, no se muestra resultado: con un solo dato faltante el número sería
optimista y no habría forma de notarlo.

## La máquina de estados

| Desde | Puede ir a |
|---|---|
| `en_cartera` | `depositado` · `acreditado` (ventanilla) · `endosado` · `vendido` · `devuelto` |
| `depositado` | `acreditado` · `rechazado` |
| `rechazado` | `devuelto` · vuelve a `depositado` (se reintenta) |
| `acreditado` | vuelve a `depositado` o a `en_cartera`, según de dónde vino — deshace el cobro y borra su movimiento |
| `endosado` | `rechazado` — el endosante responde si rebota después |
| `vendido` | `rechazado` — igual que el endosado: la casa firmó al dorso |
| `devuelto` | — (terminal) |

`cheques.estado` guarda **dónde está hoy**, para consultar rápido. `cheques_eventos`
guarda **cómo llegó**. Los dos se escriben juntos, siempre.

El historial **no se edita ni se borra**: la migración no le pone policies de `update`
ni de `delete`, así que nadie que pase por RLS puede tocarlo.

## Alertas

Las cuatro que se ganan el lugar:

1. **Vence en N días** — para que se deposite a tiempo.
2. **Vencido y sin depositar** — plata parada por olvido.
3. **Rechazado** — arranca la gestión de cobro.
4. **Concentración por librador** por encima de un umbral — el riesgo real.

## La foto

Se guarda en `cheques.archivo_url`, pero vale saber qué hace y qué no.

**No es el instrumento.** El instrumento es el papel, y una vez depositado lo tiene el
banco. La foto sirve en dos momentos, los dos breves: para verificar un dato tipeado
antes de depositar, y para la gestión de cobro si el cheque rebota.

**Lo que sí la justifica a largo plazo es que es el insumo del OCR.** Sin imagen
guardada no hay forma de reprocesar ni de mejorar la lectura.

**Y contiene datos sensibles de terceros**: CUIT, número de cuenta y firma del librador,
que no son del cliente de la casa de cambio sino de quien libró el cheque. Antes de que
haya volumen hay que definir **cuánto tiempo se conservan**. No se resuelve en la v1
porque con cero cheques no hay nada que conservar, pero se decide antes de que sea un
archivo de miles de imágenes y no antes de que alguien lo pregunte.

---

## Poner una base al día y verificar el circuito

### Por qué hace falta

Las bases se desfasan. El 30/11/2026 la de demo tenía las tablas de cheques pero le
faltaban siete migraciones —incluida `vinculo`, de octubre— porque se fueron corriendo
sueltas según lo que hubiera que mostrar. Nada fallaba a la vista: el código pregunta
antes de usar lo que puede no estar, así que la base servía para una demo y a la vez
rechazaba la mitad del circuito nuevo.

Y una trampa que costó una tarde: **el SQL se corre en el editor de Supabase y los
scripts usan `.env.local`.** Nada garantiza que apunten al mismo proyecto, y una corrida
con fallas se puede explicar por dos causas distintas. Ese día las migraciones fueron a
producción mientras la prueba corría contra demo. Por eso la prueba informa el esquema con
sus propias credenciales antes de tocar nada.

Las dos bases y cuál es cuál están en `CLAUDE.md`. **Siempre decir en cuál hay que correr
cada cosa.**

### 1. Poner la base al día

El delta de cada migración está en `migrations/`; `migrations/BOOTSTRAP.sql` las tiene
todas consolidadas y es idempotente, así que **sirve tanto para un proyecto nuevo como
para poner al día uno con datos**. Los archivos que corrigen datos ya cargados quedan
excluidos del generador justamente para que eso sea seguro.

> Si se agrega una migración y no se la clasifica, `scripts/generar-bootstrap.mts` falla y
> avisa. Es a propósito: un consolidado que se desactualiza en silencio es peor que no
> tenerlo.

### 2. Verificar

**En la base de demo** —o cualquiera donde escribir esté bien:

```
npm run base demo
npx tsx scripts/probar-circuito-cheques.mts --confirmo
```

Recorre los ocho caminos con números concretos, verifica el resultado de cada uno y
**borra todo lo que creó**, salga bien o mal. Una corrida completa informa **39 OK, 0
fallidas**; el paso 0 dice qué columnas faltan si la base está atrasada.

Exige `--confirmo`, muestra el proyecto y espera cinco segundos: **escribe movimientos de
verdad**.

**En una base de producción NO se corre el script.** Ahí alcanza con esta consulta, que
solo lee:

```sql
select 'incobrable' as estado,
       pg_get_constraintdef(oid) like '%incobrable%' as admitido
from pg_constraint
where conrelid = 'public.cheques'::regclass and conname = 'cheques_estado_ok'
union all
select 'vendido',
       pg_get_constraintdef(oid) like '%vendido%'
from pg_constraint
where conrelid = 'public.cheques'::regclass and conname = 'cheques_estado_ok'
union all
select 'columna ' || c,
       exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = split_part(c, '.', 1)
                 and column_name = split_part(c, '.', 2))
from unnest(array['cheques.endoso_con_garantia', 'movimientos_caja.vinculo',
                  'diario.vinculo', 'cotizaciones_mercado.fuente']) as c;
```

### Qué cubre la prueba y qué no

**Cubre** que las cuentas lleguen bien a Postgres: que las columnas existan, que los CHECK
admitan los estados, que las dos tablas queden a la par, que la caja de cheques vuelva a
cero y que el resultado de cada camino sea el esperado.

**No cubre** las rutas de la API ni las pantallas: no hay sesión, así que llama a los
mismos helpers que llaman las rutas. Quedan afuera los permisos, la validación de entrada
y el orden en que la ruta deshace las cosas cuando algo falla. Para eso hace falta una
pasada a mano en la app.

> **La prueba se ganó el lugar el primer día.** Encontró dos bugs que ningún validador
> puro iba a ver: el débito en cuenta corriente movía la caja de pesos y dejaba la deuda
> intacta —el motor devuelve una sola pata si la moneda externa va vacía—, y el borrado de
> una salida leía `vinculo` sin preguntar si la columna existe, al revés que el camino de
> escritura.

## Lo que salió de probar la app

Todo lo de esta sección salió de usar la aplicación a mano, no de leer el código, y los
cuatro quedaron resueltos. Se dejan escritos porque la razón de cada uno sigue valiendo
para lo que se construya después.

- **El botón principal tiene que seguir a la selección** (30/11/2026, resuelto el
  2/12/2026). En la solapa "Depositados" el botón azul era "Depositar seleccionados",
  apagado, porque ahí nada se puede depositar; el que aplicaba —acreditar— era un chip
  gris al lado. La regla que quedó: **lo que no se puede hacer ahora no se dibuja**, y hay
  un solo botón lleno por pantalla, el del curso normal. El resto va delineado en el mismo
  color (`.chip-accion`): disponible, sin competir. Un botón apagado obliga a adivinar por
  qué, y esa pregunta no tiene respuesta en pantalla.
- **Filtros en el listado** (30/11/2026, resuelto el 2/12/2026). Una fila de campos bajo el
  encabezado, igual que en Transacciones: número y librador por coincidencia parcial, banco
  y estado con lo que hay en la solapa, importe con la gramática de Transacciones (`>`/`<`
  para rango) y el rango de fechas de vencimiento arriba de la tabla.
  **El corte a cincuenta filas se mudó de la consulta a la pantalla.** Filtrar después de
  cortar daría un buscador que solo encuentra lo que ya estaba a la vista, que es la forma
  más silenciosa de no servir para nada. La selección también se limita a lo visible: si no,
  el botón diría "Depositar 40" con siete filas en pantalla.
- **El link es el número de cheque** (30/11/2026, resuelto el 2/12/2026). Era el librador,
  que firma muchos cheques y se repite en media tabla. El número va segundo y es el link.
- **El curso del cheque se ordenaba por la fecha tipeada** (30/11/2026, corregido el mismo
  día). Un hecho cargado con fecha anterior se leía antes del alta, y el deshacer —que mira
  el evento previo para saber de dónde vino el cobro— devolvía el cheque a *en cartera* en
  vez de a *depositado*. Ahora el historial se ordena por `creado_en`: la secuencia de
  estados es causal y ese orden es el de registro, pase lo que pase con las fechas que
  tipea el operador.

## Lo que queda afuera de la primera versión

| | Por qué |
|---|---|
| **OCR** | Parado por decisión del 23/11/2026. Ver *El OCR*, abajo. |
| **Lectura de archivos de echeq** | El modelo ya lo contempla (`tipo`, `id_echeq`); el parser es trabajo aparte y depende de si los clientes los usan. |
| **Retención de imágenes** | Ver arriba. |
| **Convivencia con el sync** | Estas filas nacen en la app y el Sheet no las tiene, igual que USDT. Si alguna vez se activa en una instancia con sync, hay que decidir qué pasa cuando el sync reescribe el movimiento al que un cheque está atado. Hoy ese caso no existe. |

---

## El OCR

**Parado a propósito el 23/11/2026**, no por falta de tiempo. Tiene adentro una decisión
que no es técnica y la toma el cliente.

### Por qué no es una decisión de implementación

La foto de un cheque muestra **CUIT, número de cuenta y la firma del librador**. El
librador no es el cliente de la casa de cambio: es un tercero que nunca aceptó nada.
Mandar esa imagen a un proveedor externo para que la lea es una decisión del negocio.

Es la misma razón por la que el bucket es privado y la imagen se sirve con un enlace
firmado y de vida corta. Habiendo cuidado eso, no tendría sentido que la primera cosa que
hace la app con la imagen sea mandarla afuera sin que nadie lo haya decidido.

### Las tres opciones, con lo que cada una cuesta de verdad

| | Qué lee | Qué pide | Dónde va la imagen |
|---|---|---|---|
| **Claude (visión)** | Es el único que lee bien una foto de teléfono, torcida y con partes manuscritas | Clave de API y habilitar el host en Netlify. Costo bajo por imagen | A Anthropic |
| **Google Vision / AWS Textract** | Muy bueno con texto impreso, flojo con manuscritos — y el importe y la fecha suelen ir a mano, que es justo lo que importa | Cuenta en el proveedor, clave y habilitar el host | A Google o Amazon |
| **En el navegador (tesseract.js)** | Sobre una foto de cheque real, poco | Nada: no sale del dispositivo. Descarga unos 15 MB la primera vez | A ningún lado |

Esfuerzo, en cualquiera de las tres: **10 a 14 h**, de las cuales unas 5 o 6 son la
pantalla de confirmación, que es común y hay que hacer igual.

### La regla que no cambia según el motor

**El OCR precarga; la persona confirma.** Nunca se registra solo.

No es prudencia genérica: un importe mal leído **no se descubre hasta el día del
rechazo**, cuando ya se pagó por el cheque. Y hay algo peor que un formulario vacío, que
es un formulario mayormente lleno y equivocado: la gente acepta lo que ya está puesto.
Por eso, el día que se haga, la pantalla tiene que mostrar lo leído como **sugerencia por
campo** y no como valor cargado.

### Lo que ya hace que el OCR valga menos de lo que parece

En el alta, al agregar una fila **se heredan librador, CUIT y banco de la anterior**. Una
tanda suele venir de uno o dos libradores, así que de los siete campos de un cheque, tres
ya vienen puestos. Lo que el OCR ahorraría de verdad es el número y el importe.

Conviene tenerlo presente al evaluar el costo: no se está comparando contra cargar todo a
mano, sino contra cargar dos campos.
