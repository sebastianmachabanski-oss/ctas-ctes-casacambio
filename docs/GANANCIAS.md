# Ganancias — cómo se calcula, en pesos y en dólares

Documentación del módulo de Ganancias (`/dashboard/ganancias`). El mismo contenido, en
versión resumida, está visible en la pantalla dentro de **"¿Cómo se calcula este número?"**.

Archivos: `src/app/dashboard/ganancias/page.tsx` (agregación) y
`src/components/ganancias/GananciasView.tsx` (fórmula y presentación).

---

## Idea central: la ganancia es del período, no de la transacción

**Una transacción aislada no tiene ganancia.** Si comprás US$ 1.000 a $ 1.000, tu
ganancia es cero hasta que los vendas: lo único que hiciste fue cambiar pesos por
dólares. La ganancia aparece cuando ese stock se vende a un precio mayor.

Por eso el cálculo se hace sobre el **calce** entre lo comprado y lo vendido en el
período elegido, con tasas promedio, y no operación por operación.

> Consecuencia práctica: **la suma de las ganancias diarias no da la ganancia del mes.**
> Una compra del lunes puede calzar contra una venta del viernes. Al cambiar el período
> cambian las tasas promedio y por lo tanto el resultado.

---

## Paso 1 — Qué operaciones entran

El servidor trae de `movimientos_caja` las filas del período con operación **COMPRA**,
**VENTA** o **GASTOS**, y usa las **columnas de impacto ya calculadas** (`pesos`,
`dolares`, `euros`, `reales`, `usdt` y sus equivalentes `cc_*`). No recalcula importes.

Para cada fila mira dos patas a la vez —la de la moneda y la de pesos— y clasifica por
los signos:

| Operación | Volumen | Pesos | Interpretación |
|---|---|---|---|
| COMPRA | > 0 | < 0 | entró moneda, salieron pesos |
| VENTA | < 0 | > 0 | salió moneda, entraron pesos |

Acumula cuatro cantidades por par de monedas, separando la pata de caja de la de cuenta
corriente:

| Símbolo | Qué es |
|---|---|
| `vC` | volumen comprado |
| `aC` | pesos pagados por esas compras |
| `vV` | volumen vendido |
| `aV` | pesos recibidos por esas ventas |

Cada par (dólares, euros, reales, USDT, cheques) se acumula por separado y **nunca se
mezclan**: se elige uno en la configuración y ese es el resultado.

### Qué queda afuera: los canjes moneda contra moneda

La condición es que la fila tenga **volumen y pesos** en la misma pata. Una operación
que cambia una moneda por otra sin pasar por pesos —comprar dólares pagando con euros,
cambiar cheques por dólares— tiene la columna `pesos` en cero, así que **no entra en el
cálculo de ningún par**.

No es un olvido: la fórmula mide el margen *contra pesos* (`t2 − t1` está expresado en
pesos por unidad). En un canje no hay tasa en pesos que comparar, y forzar una la
inventaría. Es la misma limitación que tiene la solapa COLO de la planilla, que este
módulo replica. La contracara es que esas operaciones tampoco mueven el **stock** que ve
la pantalla (`stock = |vC − vV|`), porque el stock se deriva de las mismas cantidades
acumuladas.

Medición sobre un mes real de producción, para dimensionar el efecto:

| Moneda | Volumen que entra | Volumen excluido | % excluido |
|---|---:|---:|---:|
| Dólares | 4.844.586,25 | 75.373,53 | 1,5 % |
| Euros | 24.060,00 | 59.820,00 | 71,3 % |
| Reales | 2.340,00 | 15.315,00 | 86,7 % |

En dólares —que concentran más del 98 % del margen calzado— la exclusión es marginal y
el resultado de la pantalla es representativo. En euros y reales la mayor parte del
movimiento son canjes, así que **esos paneles muestran solo la porción operada contra
pesos**; los importes involucrados son chicos frente a los dólares, pero conviene tenerlo
presente antes de leer el panel de euros como "la ganancia en euros del mes".

### La cuenta corriente: por qué hoy no incide, y qué pasaría si incidiera

Los movimientos de cuenta corriente **no generan resultado** y no entran: el filtro por
operación (COMPRA / VENTA / GASTOS) ya deja afuera INGRESAN, EGRESAN, SWITCH y TT. Al
11/8/2026 la operatoria de cta cte es exclusivamente INGRESAN/EGRESAN, así que el módulo
está midiendo todo lo que hay que medir.

> **Corrección del 1/9/2026.** El párrafo de arriba se quedó corto en un punto: hablaba de
> las OPERACIONES llamadas TT (`ENTRA TT` / `SALE TT`), no del marcador `op = 'T'`, que son
> cosas distintas. Las transferencias del negocio se marcan con `op = 'T'` y su operación es
> INGRESAN o EGRESAN, así que quedaban afuera del cálculo — y su ganancia no se medía en
> ningún lado. Ver la sección siguiente.

## Transferencias (`op = 'T'`)

**La ganancia de una transferencia es lo que ENTRA menos lo que SALE de cada par de
movimientos** (criterio confirmado por el cliente el 1/9/2026).

No pasa por el calce de compras y ventas, y no es una omisión: **no tienen pata en pesos**.
Al 1/9/2026 las 1.683 filas con `op = 'T'` tienen `pesos = 0` y todo el movimiento en
dólares. Sin pata en pesos no hay tasa de compra ni de venta, y sin tasas no hay spread que
calcular. Aunque se les sacara el filtro de operación, la agregación las ignoraría igual:
exige que volumen e importe en pesos estén en la misma pata.

Cómo se calcula:

1. Se agrupan las filas con `op = 'T'` por **NOTAS**, que es donde el cliente anota los
   participantes, y dentro de cada nota las patas se agrupan por **orden cronológico y por
   importe**: cada pata abre una transferencia que queda esperando que la cubran del otro
   lado, y las del lado contrario le van descontando su importe hasta cubrirla.
2. Una transferencia **realizada** cuenta **entera**, en la fecha de la pata que terminó de
   cubrirla. Se suman sus **columnas de caja**, que ya traen el signo puesto (INGRESAN
   suma, EGRESAN resta), así que la suma **es** la diferencia. Lo que no tiene
   contrapartida no entra: todavía no se realizó.
3. Ese neto nace en la moneda de la operación. Para sumarlo al total en pesos se convierte
   con la **cotización implícita del par en el período**, la misma que usa el panel de
   dólares. Las transferencias que ya son en pesos entran directo, sin convertir.
4. Si en el período no hubo compras ni ventas del par, no hay cotización: el resultado **no
   se suma** y la pantalla lo avisa en un cartel, en vez de sumar cero como si nada.

### Transferencias con una sola punta (1/9/2026)

Hay grupos con el ingreso cargado y sin el egreso, o al revés. Eso **no es ganancia**: es
plata que entró y todavía no se entregó. Contarla como resultado sería dar por ganado algo
que puede no volver nunca; esconderla sería peor, porque es plata real inmovilizada.

Se resolvió mostrándola aparte, como **posición abierta**: un panel propio, acumulado hasta
el cierre del período (no del período: es un saldo, no un flujo) y rotulado como posición.
Entra al resultado apenas se carga la punta que falta.

### La ganancia se computa cuando se realiza (1/10/2026)

Definiciones del negocio, confirmadas por el cliente:

1. Una transferencia tiene lo que **ingresa** y lo que **egresa**. Lo habitual es una pata
   de cada lado, pero lo que entra de una vez puede salir repartido en varios pagos.
2. El ingreso **siempre** es mayor o igual al egreso. Si no, no hay negocio — una
   transferencia que da negativa es un **error de carga**, no una pérdida, y la pantalla lo
   avisa aparte.
3. **Hasta que lo que entró no queda cubierto por lo que salió, no se computa nada.**
   Cuando se cubre, la transferencia **entera** cuenta en esa fecha.

**Qué cambió.** Antes cada pata se imputaba a su propia fecha y lo único que decidía el
grupo era si contaba o no. Con eso, una transferencia con el ingreso en agosto y el egreso
en septiembre dejaba el ingreso entero en agosto y el egreso entero —negativo— en
septiembre: los meses quedaban partidos al medio y uno de los dos daba pérdida.

**Cómo se parea.** Las notas son contrapartes que se REPITEN: "MATI - EDY" tiene 164 patas
en 19 meses. La nota sola no identifica una transferencia, así que dentro de cada nota se
agrupa por orden cronológico y por importe:

- Una pata abre una transferencia y queda esperando que la cubran del otro lado.
- Cada pata del lado contrario va contra la transferencia abierta **más vieja** y le
  descuenta su importe. Pueden hacer falta varias.
- La transferencia **se cierra** cuando lo que falta cubrir cae por debajo de
  `TOLERANCIA_CIERRE` (5%), porque eso que sobra ya no es una salida pendiente: es el
  **spread**, o sea la ganancia.
- Una pata del **mismo lado** nunca se suma a una transferencia abierta: abre la suya y se
  pone en la cola detrás. Dos ingresos seguidos son dos transferencias esperando su salida,
  no un ingreso en dos veces.
- Si llega una pata que ya no entra en lo que falta cubrir, la de adelante se da por
  terminada con lo que tiene y la nueva pasa a la siguiente de la cola.

### Una transferencia repartida en varias salidas (16/11/2026)

Hasta esta fecha el emparejamiento era **una pata contra una pata**. Con eso, una
transferencia repartida en dos salidas dejaba el grupo **corrido un lugar para siempre**:
desde ahí cada par mezclaba patas de transferencias distintas. El total seguía cerrando,
pero caía en fechas equivocadas y la última pata quedaba sin pareja y se informaba como "en
curso" sin estarlo.

Pasó en tres referencias. Se vio en **"CAR - EDY"**: el 30/1/2026 entraron 52.330 y
salieron 34.780 + 16.830, con 720 de spread. La consecuencia recién apareció en noviembre,
con **US$ (14.198) en curso** de una transferencia que había cerrado el mismo día, mayo
inflado en 22.245 y el 13/11 hundido en 24.095.

Para encontrar estos casos está `scripts/transferencias-sin-pareja.sql`: lista las
referencias con distinta cantidad de ingresos que de egresos, las patas que quedan sueltas
y las transferencias cuyo egreso superó al ingreso.

Para saber si un grupo está cerrado hay que mirar su historia completa, no solo el período:
una punta puede haberse cargado meses antes. Por eso la consulta de transferencias trae
todo hasta el fin del período (`lte('fecha', fin)`), no solo el rango.

### Desde cuándo se avisan las transferencias en curso (2/10/2026)

El panel *Transferencias en curso* solo reporta patas sin pareja desde el **1/9/2026**
(`DESDE_EN_CURSO` en `src/lib/ganancias-tt.ts`).

Antes de esa fecha hay patas sueltas del histórico migrado que **nunca van a encontrar
pareja**: el movimiento que las cancelaba no se cargó en su momento y ya nadie lo va a
cargar. Mostrarlas es afirmar que hay plata en tránsito que no está en tránsito — ruido
permanente en un panel cuyo valor es avisar lo que falta cerrar hoy.

Las patas anteriores al corte **no se reportan y tampoco se computan**: no son ganancia
(nunca se realizaron) ni posición abierta (no hay nada que esperar). Siguen en la base y
siguen pudiendo parearse: si algún día aparece el movimiento que falta, el par se arma y
cuenta en la fecha en que se completó. **El corte decide qué se avisa, no qué existe.**

### Una fila SIN NOTA no se agrupa con ninguna otra (22/9/2026)

Hasta esta fecha, todas las filas sin nota compartían la clave `'(sin nota)'`. Ese cajón
junta movimientos que no tienen nada que ver entre sí, así que terminaba teniendo ingresos
**y** egresos, pasaba la prueba de "cerrado" y entraba al resultado como si fuera una
transferencia real.

**Lo que provocó.** En septiembre de 2026 había 5 filas sin nota —3 de septiembre y 2 de
junio— que juntas daban US$ (24.725). Los 21 grupos con nota sumaban US$ 11.726 y todos
eran positivos, pero la pantalla mostraba **US$ (12.999)**: el cajón daba vuelta el signo
del mes. Agosto, que no tenía ninguna fila sin nota, salía bien y por eso el error parecía
venir del dato migrado.

Sin nota no hay con qué parear, así que **cada fila es su propio grupo**: queda con una
sola punta, nunca cierra y sale del resultado hacia *Transferencias en curso*. Es la
lectura honesta —no sabemos qué cancela— y además las deja **a la vista** en pantalla en
lugar de esconderlas adentro de la ganancia. Se corrigen cargándoles la nota que les
corresponde; ahí se van solas a su grupo real.

Para encontrarlas:

```sql
select id, fecha, cliente, operacion, dolares, pesos, fila_sheet, creado_por
  from movimientos_caja
 where op = 'T' and coalesce(btrim(notas), '') = ''
 order by fecha;
```

Dos decisiones que conviene tener presentes:

- **Se suma la pata de CAJA, no la de cuenta corriente.** En una fila de cta cte las dos son
  la misma plata con signo opuesto; sumar ambas daría siempre cero.
- **La consulta principal excluye `op = 'T'`.** Hoy ninguna transferencia tiene operación
  COMPRA o VENTA, así que no cambia ningún número; es una guarda para que, si alguna vez se
  marcara una compra con T, no se cuente en los dos lados.

Se puede desactivar desde ⚙ Configuración, igual que los gastos.

Queda anotado, para cuando eso cambie, que **una COMPRA o VENTA con `tipo = 'CTA CTE'`
hoy quedaría afuera del cálculo**. El motor le da patas cruzadas —la moneda en la columna
de caja y la contrapartida en `cc_pesos`, o al revés— y la agregación exige que volumen y
pesos estén en la misma pata:

```
CTA CTE COMPRA dólares (propio DOLARES) →  DOLARES 1.000   CC PESOS -1.500.000
CTA CTE COMPRA dólares (propio PESOS)   →  PESOS 1.500.000   CC DOLARES -1.000
```

Ninguna de las dos formas coincide con los pares que busca la pantalla (`dolares`+`pesos`
o `cc_dolares`+`cc_pesos`). Como efecto colateral, los acumuladores `vCcc`/`vVcc` nunca
se llenan para COMPRA/VENTA y **el interruptor "incluir cuenta corriente" no modifica el
resultado**. Lo mismo aplica a `d.gcc`: GASTOS siempre va a `PESOS`, nunca a `cc_pesos`.

Antes de habilitar compras o ventas en cuenta corriente —el caso más probable es el
descuento de documentos contra la cuenta del cliente— hay que corregir la agregación para
reconocer las patas cruzadas.

Lo mismo vale para los pares **cheques** y **USDT**: al 10/8/2026 no existe en toda la
base ni una sola COMPRA o VENTA con esas monedas, así que ambos paneles están sin
contrastar contra datos reales.

---

## Paso 2 — La fórmula, en pesos

```
t1      = aC / vC        tasa promedio de COMPRA, ponderada por volumen
t2      = aV / vV        tasa promedio de VENTA, ponderada por volumen
spread  = t2 - t1

calzado = min(vC, vV)    volumen que se compró Y se vendió
stock   = |vC - vV|      volumen que quedó sin calzar

ganancia = calzado x spread  +  valuación del stock  +  gastos
```

### Valuación del stock

Lo comprado que todavía no se vendió no generó ganancia realizada, pero se le asigna un
valor. Tres criterios, configurables en el drawer:

| Criterio | Cálculo | Cuándo |
|---|---|---|
| **Margen fijo** (estándar) | `stock x 0,050` | Es el supuesto por defecto del negocio |
| **Al costo** | `0` | Postura conservadora: sin ganancia hasta vender |
| **A precio de cierre** | `stock x (cierre - t1)` si sobran compras; `stock x (t2 - cierre)` si sobran ventas | Valuación a mercado |

Los supuestos **son propios de cada par** (`SUPUESTOS_PAR`, hoy en
`src/lib/ganancias-composicion.ts`) y se reponen al cambiar de moneda: arrastrar los de
la anterior daría un número sin sentido.

> **El criterio elegido en el drawer NO se guarda, y las otras dos pantallas no lo ven**
> (24/11/2026). Es estado de React: se pierde al recargar y es por navegador, así que es
> un "qué pasaría si" y no una configuración de la casa. Las pantallas de composición y
> tablero usan siempre `SUPUESTOS_PAR`, de modo que elegir "a precio de cierre" acá no
> las cambia. No son números mal calculados —cada pantalla dice con qué supuesto
> trabaja— pero sí dos respuestas distintas para el mismo mes.
> Está anotado como punto 4.7 del roadmap: el criterio pasa a `app_config`, por moneda,
> y lo leen las tres.

#### Cheques: valuación a valor nominal

El cliente reconoce la ganancia del descuento de documentos **en el momento del
descuento** (definido 11/8/2026), no cuando el cheque se cobra. Ese criterio se obtiene
valuando la cartera a **valor nominal**: es el criterio "a precio de cierre" con
`cierre = 1,00`, un peso por cada peso de valor nominal.

Verificado sobre el caso de un cheque de 1.000.000 tomado a 0,95:

| Escenario | Margen fijo 0,050 | Cierre 1.500 (default divisas) | **Nominal 1,00** |
|---|---:|---:|---:|
| Descuento y cobro en el mismo período | 50.000 | 50.000 | **50.000** |
| Período del descuento, sin cobrar aún | 50.000 | 1.499.050.000 | **50.000** |
| Período del cobro, descontado antes | 50.000 | −1.499.000.000 | **0** |
| Descuento sin cobro nunca registrado | 50.000 | 1.499.050.000 | **50.000** |

Solo el criterio nominal da bien las cuatro filas: reconoce los 50.000 en el período del
descuento y deja el período del cobro en cero, sin duplicar. El margen fijo acierta acá
únicamente por coincidencia —0,050 por peso nominal *es* un descuento del 5 %—; con un
descuento del 3 % seguiría informando 50.000 cuando la ganancia real es 30.000. Y heredar
el default de divisas produciría cifras absurdas, de ahí que los supuestos sean por par.

#### El principio de prudencia y por qué cada moneda se trata distinto (24/11/2026)

La pregunta aparece sola: si la ganancia se reconoce cuando se realiza, ¿no habría que
esperar a vender la moneda y a cobrar el cheque? La respuesta es distinta en cada caso, y
conviene tenerla escrita porque el cliente la va a hacer.

**La moneda extranjera es la excepción clásica a la prudencia.** La norma argentina
(RT 17) la mide al tipo de cambio de cierre y manda la diferencia a resultados del
período. No es un criterio agresivo: es el estándar. La prudencia rige donde el precio de
venta es incierto, y acá no lo es — hay mercado transparente y precio conocido. Diferir
esa diferencia no sería prudente, sería esconder información, y para una casa de cambio
más que para cualquier otro negocio: **tener posición es parte del negocio**, no un
accidente. Sin valuarla, un mes en que el dólar saltó 10 % con stock en caja se ve igual
que un mes plano.

**La ganancia del cheque es interés, y los intereses se devengan.** Hoy se reconoce
entera el día del descuento, que es la más agresiva de tres posturas:

| Criterio | Cuándo reconoce | |
|---|---|---|
| Al descuento | Todo el día 1 | Lo que hace hoy |
| **Devengado** | Repartido hasta el vencimiento | Lo técnicamente correcto |
| Al cobro | Todo el último día | Lo más prudente, pero es criterio de caja |

Descontar un cheque a 90 días es prestar plata 90 días: reconocer todo en el mes del
descuento infla ese mes y deja los dos siguientes en cero, cuando el dinero estuvo
prestado los tres.

**Lo que de verdad falta por prudencia en los cheques no es el momento, es el riesgo.**
Un cheque puede rebotar y hoy la ganancia se reconoce completa sin previsión por
incobrabilidad. Ver 6.6 en el roadmap.

**Y hay un problema más grande que los dos anteriores:** el `stock` que la pantalla valúa
NO es la posición de la casa. Es `|vC − vV|` *del período*, que en un mes cualquiera es
ruido de calendario y no inventario — medido sobre la base real, los desbalances
mensuales sumaban **36,5 veces** el desbalance anual, porque se compensan entre sí. Antes
de discutir con qué criterio valuar, hay que valuar **la posición acumulada**.

**Criterio al que se apunta**, pendiente de confirmar con el cliente: posición acumulada
a cotización de cierre para las monedas, y devengamiento hasta el vencimiento para los
cheques. Hasta que el cliente lo confirme NO SE CAMBIÓ NADA: la pantalla sigue con el
margen fijo y con los cheques a valor nominal. Ver 4.6 en el roadmap.

### Gastos

Solo existen en **pesos** (regla del dominio) y entran con su signo, restando. Se pueden
excluir desde la configuración para ver la ganancia bruta.

Dos precisiones al leerlos:

- **No están prorrateados entre monedas.** Se restan enteros en el par que se esté
  mirando. En dólares el efecto es despreciable frente al margen; en euros o reales los
  gastos del período pueden superar el margen y dar negativo. No es un error de cálculo
  —los gastos son en pesos y no pertenecen a ninguna moneda— pero condiciona la lectura
  de los paneles chicos.
- La rama `d.gcc` (gastos de cuenta corriente) **siempre suma cero**: el motor manda
  GASTOS a `PESOS` incluso con `tipo = 'CTA CTE'`, y en ese caso además devuelve
  `cuenta = null` porque la planilla no contempla la combinación.

### Costo %

El campo **no lo lee esta pantalla**, y sin embargo **está incluido en el resultado**. El
motor lo aplica sobre la pata en pesos al calcular el movimiento (`factor = 1 + costo x
signo de la pata externa`), así que la columna `pesos` que Ganancias suma ya lo tiene
incorporado:

```
COMPRA 1.000 dólares a 1.500, costo 0 %  →  DOLARES  1.000   PESOS -1.500.000
COMPRA 1.000 dólares a 1.500, costo 1 %  →  DOLARES  1.000   PESOS -1.485.000
VENTA  1.000 dólares a 1.500, costo 1 %  →  DOLARES -1.000   PESOS  1.515.000
```

Funciona como una comisión sobre la cotización: comprando se pagan menos pesos, vendiendo
se cobran más — un costo positivo siempre juega a favor de la casa. La consecuencia para
la lectura de la pantalla es que `t1` y `t2` son **tasas efectivas con comisión incluida**,
no la cotización de pizarra.

En cheques rige igual, y eso vuelve equivalentes dos formas de cargar un descuento de
documentos:

```
COMPRA 1.000.000 en cheques, cot 0,95, costo —    →  PESOS -950.000   CHEQUES 1.000.000
COMPRA 1.000.000 en cheques, cot 1,00, costo 5 %  →  PESOS -950.000   CHEQUES 1.000.000
```

La ganancia informada es idéntica en los dos casos, porque ambas dejan la misma columna
`pesos`. La diferencia es solo de registro: la primera guarda el precio efectivo, la
segunda deja la tasa de descuento como dato separado y auditable.

### Ejemplo

Compraste US$ 10.000 a $ 1.000 y US$ 5.000 a $ 1.020. Vendiste US$ 12.000 a $ 1.060.

```
t1      = (10.000 x 1.000 + 5.000 x 1.020) / 15.000 = $ 1.006,67
t2      = $ 1.060
spread  = $ 53,33

calzado = min(15.000, 12.000) = US$ 12.000  ->  12.000 x 53,33 = $ 640.000
stock   = US$ 3.000 x 0,050                 ->  $ 150

ganancia = $ 640.150 (antes de gastos)
```

---

## Paso 3 — El mismo resultado, en dólares

El panel de dólares **no es un cálculo distinto**: es el mismo número convertido.

```
ganancia en dólares = ganancia en pesos / cotización del período
```

### Qué cotización se usa y por qué

Es el **promedio ponderado por volumen de todas las operaciones en dólares del propio
período** — compras y ventas, caja y cuenta corriente:

```
cotización = (aC + aCcc + aV + aVcc) / (vC + vCcc + vV + vVcc)     [del par dólares]
```

Tres decisiones de diseño detrás de esto:

1. **Sale de las operaciones reales, no de una cotización externa ni de la del día de
   hoy.** El divisor lo construyen las propias transacciones del período, ponderadas por
   su volumen: una operación de US$ 50.000 pesa más que una de US$ 500.

2. **Se toma siempre del par dólares, sin importar el par elegido.** Si el usuario está
   mirando euros y se usara la cotización del euro, el resultado serían *euros rotulados
   como dólares*. Por eso la cotización se deriva siempre de las operaciones en dólares,
   aunque el resultado que se está midiendo sea de otro par.

3. **Consistencia garantizada.** No es un cálculo independiente: es el mismo importe
   dividido por la cotización, así que los dos paneles nunca pueden contradecirse. La
   cotización usada se muestra en pantalla para que el número sea verificable.

   > Los tres valores se presentan **redondeados**, de modo que rehacer la multiplicación
   > a mano puede dar una diferencia de unos pesos. No es un error de cálculo: internamente
   > se opera con la precisión completa.

### Cuándo no se puede mostrar

Si en el período **no hubo ninguna operación en dólares**, no hay de dónde derivar la
cotización y el panel muestra `—` con la explicación. No se inventa un valor ni se cae a
una cotización externa.

---

## Alternativas evaluadas y descartadas

**Ganancia por transacción (FIFO o costo promedio móvil).** Sería necesario asignarle a
cada venta un costo de adquisición por lotes. Se descartó porque es un modelo de cálculo
distinto del que el negocio viene usando: cambiaría el resultado y requeriría revalidarlo
con el cliente. Queda como mejora futura si alguna vez se necesita rentabilidad por
operación o por cliente.

**Conversión día por día.** Prorratear el resultado del período entre los días y
convertir cada parte a la cotización de ese día. Es más fiel económicamente en períodos
largos con devaluación —mil pesos ganados en enero valen más dólares que en diciembre—,
pero agrega un supuesto de prorrateo y la diferencia solo es relevante en el período
*Año*. Se optó por la conversión única, que es exacta y explicable en una línea.

---

## Configuración disponible en pantalla

| Parámetro | Qué modifica | Valor estándar |
|---|---|---|
| Operaciones | Qué movimientos entran al cálculo | COMPRA + VENTA + GASTOS |
| Par de monedas | Sobre qué moneda se mide la ganancia | Dólares |
| Cuenta corriente | Si lo operado por cta cte suma al volumen | Incluida |
| Stock residual | Cómo se valúa lo comprado sin vender | Margen fijo 0,050 |
| Gastos | Si el número grande resta los gastos | Sí |

Con los valores estándar la pantalla muestra el sello **"✓ Cálculo con los supuestos
estándar"**. Al tocar cualquier parámetro pasa a **"Cálculo con configuración
modificada"**, para que nunca se confunda un resultado exploratorio con el oficial.

### La cotización de cierre sale del mercado (11/12/2026)

El criterio **"a cotización de cierre"** valuaba el stock contra un número tipeado a mano
sobre un valor por defecto de 1.500, que no salía de ningún lado. Desde ahora el valor se
calcula de `cotizaciones_mercado` y se propone en el campo, que sigue siendo editable.

Las cuatro decisiones, tomadas con el cliente:

| | Qué se eligió | Por qué |
|---|---|---|
| Qué cotización | **Blue** | Es a lo que opera la casa |
| Compra o venta | **Comprador** | Es a lo que podría realizar el stock. Valuar al vendedor contaría una ganancia que todavía no hizo |
| Qué fuente | **Promedio de las que publicaron ese día** | Una sola fuente es una apuesta; si se separan más de 1,5 % se avisa |
| De qué día | **El último del período** | Si en diciembre se mira noviembre, el cierre es el del 30/11. Tomar "ayer" haría que el resultado de noviembre cambiara todos los días |

**Detalles que importan y están resueltos en `src/lib/cotizaciones/cierre.ts`:**

- De cada fuente se toma la **última lectura del día**, no el promedio de las
  intradiarias: el cierre es con lo que terminó la jornada.
- Un **sábado** no tiene cotización: se retrocede hasta cinco días y se dice de qué día
  salió el valor. Más allá de eso no se devuelve nada, porque un dato viejo presentado
  como cierre es peor que un campo vacío.
- **monitorargy queda afuera** del promedio: publica un valor único y declara que es la
  venta. Usarlo como compra inventaría justo el dato que se dejó de inventar.
- **Las libras no las publica ninguna fuente**, así que ahí el valor se sigue cargando a
  mano y la pantalla lo dice.
- **Los cheques no se tocan**: siguen a valor nominal, que es la decisión del 11/8/2026 y
  no tiene nada que ver con el mercado.

Debajo del campo la pantalla dice siempre de dónde salió el número y, si se editó a mano,
ofrece volver al de mercado.

### El criterio es de la casa, y lo leen las tres pantallas (11/12/2026)

Antes el criterio era estado de React en el drawer de Ganancias: se perdía al recargar,
era por navegador, y las otras dos pantallas ni se enteraban. Se podía elegir "a
cotización de cierre" en una y ver margen fijo en la siguiente — dos respuestas para el
mismo mes.

Ahora vive en `app_config`, bajo la clave `ganancias_criterio`, y lo leen desde el
servidor **Ganancias, De dónde sale y Tablero**. Se elige en **Ganancias → Criterio**,
pantalla exclusiva de superadmin.

| | |
|---|---|
| Dónde se decide | `/dashboard/ganancias/criterio` |
| Quién puede | Solo superadmin: quien no ve el resultado tampoco decide cómo se calcula |
| Qué se guarda | `resid` y `margen` por moneda. El valor de cierre no: sale del mercado |
| Qué pasa al cambiarlo | Queda en Auditoría con quién, cuándo, y el antes y después de cada moneda |

**Dónde se elige, y qué rige mientras tanto (decidido el 11/12/2026).** El criterio vive
en ⚙ Configuración de Ganancias, al final y separado: todo lo demás de ese panel se
prueba y se pierde al cerrar, esto se guarda. Y hay dos "por defecto" que conviene no
confundir:

| | Qué es |
|---|---|
| Lo que la pantalla **recomienda** | **Al costo**, marcado como tal, con el motivo a la vista |
| Lo que se usa si **nadie configuró nada** | Margen fijo 0,050 — exactamente lo de antes |

El segundo se dejó como estaba a propósito: si el valor por defecto fuera "al costo", el
día que esto se despliegue el resultado del cliente cambiaría solo, sin que nadie toque
nada y sin que quede registro de quién lo decidió. Así, desplegar no mueve ningún número
y el cambio de criterio es un acto deliberado que queda en Auditoría.

**La valuación salió del drawer (11/12/2026).** Durante unas horas estuvo en los dos
lados: los mismos tres criterios en el drawer —temporales, para simular— y en la pantalla
del criterio —guardados—. Con dos lugares para lo mismo, nadie sabía cuál estaba mirando.
Quedó el que decide.

El drawer sigue existiendo para lo que sí es de la vista: qué operaciones entran, qué
moneda se mira, si cuentan las de cuenta corriente, los gastos y las transferencias. La
valuación del stock ya no se toca ahí — se muestra cuál rige y se va a cambiarla.

**Tres reglas que el código hace cumplir, estén o no en lo guardado:**

- **Los cheques nunca heredan el criterio de las divisas.** La cartera va a valor nominal
  y no se puede configurar. Con una cotización de 1.500, un millón en cartera mostraría
  1.499 millones de ganancia inexistente. `leerCriterio()` lo aplica al final, venga lo
  que venga de la base.
- **Lo guardado mal cae al estándar.** Un criterio inexistente, un margen ilegible o un
  JSON corrupto no dejan la pantalla en blanco: vuelven al valor de siempre. Una pantalla
  en blanco no se puede ni diagnosticar.
- **El tablero valúa cada mes con SU cierre.** El de octubre no es el de noviembre, y un
  precio único para los trece meses dibujaría en la línea de tenencia un movimiento que
  nunca existió.

Lo cuida `scripts/validar-criterio-valuacion.mts`, que además comprueba lo que motivó
todo esto: que con el mismo criterio las tres pantallas —que calculan por caminos
distintos— den el mismo número.

### Lo que se valúa es la TENENCIA, no el desbalance del período (11/12/2026)

Hasta hoy, lo que la pantalla llamaba "stock" era `compras − ventas` **del período**. Eso
no es lo que la casa tiene: es cuánto se desbalanceó en los días que se eligieron.

El ejemplo que lo muestra:

| | Compra | Vende | "Stock" que valuaba |
|---|---|---|---|
| Lunes | 1.000 | 0 | **1.000** |
| Martes | 0 | 1.000 | **1.000** |
| La semana | 1.000 | 1.000 | **0** |

Mismos datos, dos respuestas. Por eso la suma de los doce meses no daba el año: sobre la
base real, los desbalances mensuales sumaban **36,5 veces** el anual.

**La fórmula que lo reemplaza**, para el criterio a cotización de cierre:

```
  P₀ × (c₁ − c₀)     lo que ya tenía, que cambió de precio
+ qC × (c₁ − t₁)     lo comprado, más barato que el cierre
+ qV × (t₂ − c₁)     lo vendido, más caro que el cierre
```

Tiene dos propiedades que la anterior no tenía:

- **Generaliza el spread.** Cuando se compró y se vendió lo mismo, los dos últimos
  términos dan exactamente `calzado × (t₂ − t₁)`, el número de siempre, cierre el precio
  donde cierre.
- **Es aditiva.** La suma de los meses da el año, porque el cierre de uno es la apertura
  del siguiente. Eso es lo que hace que el resultado deje de depender de con qué lupa se
  mire.

**Qué significa cada criterio con la tenencia:**

| Criterio | Qué reconoce |
|---|---|
| **Al costo** | Nada de la tenencia. Solo lo comprado y vendido. El más prudente, y el único que no depende de ninguna cotización |
| **Margen fijo** | El margen de lo que ENTRÓ en el período, con signo. No de toda la tenencia: si no, los mismos cincuenta mil dólares dejarían la misma ganancia todos los meses sin que pase nada |
| **A cotización de cierre** | La fórmula completa |

**De dónde sale la tenencia:** del RPC `posicion_acumulada`
(`migrations/2026-12-11_posicion_acumulada.sql`), que suma TODOS los movimientos hasta la
fecha —no solo compras y ventas: un ingreso o un egreso también cambian lo que hay en la
caja—. El tablero pide la apertura de cada uno de sus trece meses.

**Si la base no corrió esa migración**, las tres pantallas siguen andando con el cálculo
anterior. Lo que se pierde es la valuación contra la tenencia, no la pantalla.

Lo cuida `scripts/validar-posicion-acumulada.mts`, que comprueba la aditividad y, de
paso, deja demostrado que el cálculo viejo no la cumplía.

## El histórico de cotizaciones y el precio de venta (11/12/2026)

Se empezó a guardar cotizaciones el 19/11/2026. Para todo lo anterior, Ganancias no
tenía a qué valuar la tenencia y caía al valor por defecto del código —1.500 para el
dólar—, así que el tablero de trece meses mostraba barras enormes y erráticas que no eran
resultados sino la distancia entre 1.500 y la realidad de cada mes.

`scripts/cargar-historico-cotizaciones.mts` trae la serie diaria de monitorargy, que
publica desde 2011, y la carga en `cotizaciones_mercado`.

**El matiz.** El criterio acordado es el blue **comprador**: es a lo que podría realizar
el stock. La serie histórica publica un valor único y declara que es la **venta**. Para
los meses viejos la alternativa no es "comprador o vendedor", es "vendedor o un precio
inventado".

Entonces:

| | Qué se hace |
|---|---|
| La serie se carga | en la columna `venta`, nunca en `compra` |
| `cierreDeMercado` | usa la venta SOLO en los días sin ninguna compra |
| El resultado | queda marcado con `esVenta` |
| La pantalla | dice "Blue vendedor" y avisa que la tenencia queda valuada algo por encima |

Si el mismo día tiene una compra de cualquier fuente, la venta no entra ni al promedio ni
a la lista de fuentes. Y un día viejo con venta no le gana a uno más nuevo con compra: el
día del cierre se elige dentro del grupo que manda.

En la práctica, desde el 19/11/2026 manda el comprador de dolarhoy y dolarapi, y hacia
atrás se ve el vendedor. El escalón está a la vista y es a propósito.
