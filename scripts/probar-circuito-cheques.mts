// Recorre el circuito de cheques CONTRA UNA BASE REAL y verifica que cierre.
//
//   npm run base demo
//   npx tsx scripts/probar-circuito-cheques.mts --confirmo
//
// QUÉ PRUEBA, Y QUÉ NO
// Los validadores puros (`validar-cheques-estados`, `validar-tasa-cheques`) cubren la
// aritmética sin tocar la base. Lo que NO pueden cubrir es si esas cuentas llegan bien a
// Postgres: si las columnas existen, si los CHECK admiten los estados nuevos, si las dos
// tablas quedan a la par, si la caja de cheques efectivamente vuelve a cero. Eso es lo
// que hace este script.
//
// NO prueba las rutas de la API ni la pantalla: no hay sesión, así que llama a los mismos
// helpers que llaman las rutas. Quedan afuera los permisos, la validación de entrada y el
// orden en que la ruta deshace las cosas cuando algo falla.
//
// ── LIMPIA LO QUE CREA ─────────────────────────────────────────────────────
// Todo lo que escribe lleva una marca única en `notas`, y al terminar —salga bien o mal—
// borra por esa marca. Si el script se corta de golpe, el borrado se puede repetir a mano
// con la consulta que imprime al final.
//
// ── CUIDADO ────────────────────────────────────────────────────────────────
// Escribe movimientos de verdad en la base que esté seleccionada. Por eso exige
// `--confirmo`, muestra el proyecto antes de empezar y espera cinco segundos.

import { createClient } from '@supabase/supabase-js'
import { credenciales } from './env-local'
import { chequeNuevoVacio, type ChequeNuevo } from '../src/lib/cheques'
import {
  registrarCompraDeCheques, registrarSalidaDeCheques, borrarSalidaDeCheques,
  registrarEgresoCuenta, registrarGasto, registrarBajaIncobrable, insertarCheques,
} from '../src/lib/cheques-movimiento'
import { costoDeCheque } from '../src/lib/cheques-tasa'

function salir(msg: string): never { console.error(`\n❌ ${msg}\n`); process.exit(1) }

if (!process.argv.includes('--confirmo')) salir(
  'Falta la bandera --confirmo\n'
  + '   Este script ESCRIBE movimientos en la base seleccionada. Correlo contra la demo.')

const cred = credenciales()
if ('problema' in cred) salir(cred.problema)
const db = createClient(cred.url, cred.key, {
  auth: { persistSession: false, autoRefreshToken: false },
}) as any

// ── Marca única y limpieza ────────────────────────────────────────────────
const SELLO = `PRUEBA-CIRCUITO-${Date.now()}`
const ref = (que: string) => `${SELLO} · ${que}`
const AUTOR = 'prueba automática'
const HOY = new Date().toISOString().slice(0, 10)

/** Fecha de pago a N días, para que los cheques no nazcan vencidos. */
function enDias(n: number): string {
  const d = new Date(`${HOY}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

let ok = 0
let fail = 0

function assert(cond: boolean, msg: string, detalle?: string) {
  if (cond) { ok++; console.log(`   ✅ ${msg}`) }
  else { fail++; console.error(`   ❌ ${msg}${detalle ? ` — ${detalle}` : ''}`) }
}

const redondo = (v: number) => Math.round(v * 100) / 100

function assertCasi(actual: number, esperado: number, msg: string) {
  // Medio centavo: los importes son numeric(18,2).
  assert(Math.abs(actual - esperado) < 0.005, msg,
    `esperado ${redondo(esperado)}, dio ${redondo(actual)}`)
}

/**
 * Suma las columnas de caja de TODO lo que escribió esta corrida.
 *
 * `resultado` es pesos MÁS cuenta corriente, y no solo pesos: cuando una operación se
 * liquida contra la cuenta de un cliente —el endoso a un proveedor, el débito de un
 * rechazo— la ganancia no está en el cajón sino en la deuda que bajó. Mirando solo
 * `pesos` el endoso parecía una pérdida de 64.400.
 */
async function sumasDeLaPrueba(): Promise<
  { cheques: number; pesos: number; cc: number; resultado: number; filas: number }
> {
  const { data } = await db
    .from('movimientos_caja').select('cheques,pesos,cc_pesos').like('notas', `${SELLO}%`)
  const filas = (data ?? []) as { cheques: number | null; pesos: number | null; cc_pesos: number | null }[]
  const sum = (f: (x: typeof filas[number]) => number | null) =>
    filas.reduce((a, x) => a + (Number(f(x)) || 0), 0)
  const pesos = sum(f => f.pesos)
  const cc = sum(f => f.cc_pesos)
  return { cheques: sum(f => f.cheques), pesos, cc, resultado: pesos + cc, filas: filas.length }
}

/** Un cheque listo para el alta. */
function chequeNuevo(numero: string, importe: number, dias: number): ChequeNuevo {
  return {
    ...chequeNuevoVacio(),
    numero, importe,
    fecha_pago: enDias(dias),
    fecha_emision: HOY,
    librador: 'LIBRADOR DE PRUEBA',
    banco: 'BANCO DE PRUEBA',
  }
}

/**
 * Carga un descuento: la COMPRA y sus cheques. Devuelve los ids de los cheques.
 *
 * Es lo mismo que hace `/api/transacciones`, con los mismos helpers.
 */
async function descontar(
  etiqueta: string, nominales: number[], cotizacion: number,
): Promise<{ movimiento: string; cheques: string[] }> {
  const nuevos = nominales.map((n, i) => chequeNuevo(`${SELLO.slice(-6)}-${etiqueta}-${i}`, n, 30 + i * 15))
  const nominal = nominales.reduce((a, v) => a + v, 0)

  const mov = await registrarCompraDeCheques(db, {
    fecha: HOY, cliente: 'CLIENTE DE PRUEBA', nominal, cotizacion,
    referencia: ref(`alta ${etiqueta}`), autor: AUTOR,
  })
  if ('error' in mov) salir(`No se pudo crear la compra ${etiqueta}: ${mov.error}`)

  const ins = await insertarCheques(db, {
    movimientoId: mov.id, cheques: nuevos, fecha: HOY,
    creadoPor: null, nota: ref(`alta ${etiqueta}`),
  })
  if ('error' in ins) salir(`No se pudieron insertar los cheques de ${etiqueta}: ${ins.error}`)

  return { movimiento: mov.id, cheques: ins.ids }
}

const estadoDe = async (id: string): Promise<string | null> => {
  const { data } = await db.from('cheques').select('estado').eq('id', id).maybeSingle()
  return (data as { estado: string } | null)?.estado ?? null
}

/**
 * Cambia el estado y escribe el evento, QUEJÁNDOSE SI FALLA.
 *
 * La primera versión ignoraba el error y las fallas aparecían después, en una aserción
 * sobre el estado, sin decir por qué. Tres de las nueve fallas de la primera corrida eran
 * en realidad un `CHECK` que no admitía el valor, y el mensaje no lo decía.
 */
const marcar = async (ids: string[], estado: string, movimientoId: string | null, nota: string) => {
  const { error } = await db.from('cheques').update({ estado }).in('id', ids)
  if (error) { fail++; console.error(`   ❌ no se pudo marcar \`${estado}\` — ${error.message}`) }
  const { error: errorEv } = await db.from('cheques_eventos').insert(ids.map(id => ({
    cheque_id: id, fecha: HOY, estado, movimiento_id: movimientoId,
    notas: `${SELLO} · ${nota}`, creado_por: null,
  })))
  if (errorEv) { fail++; console.error(`   ❌ no se pudo escribir el evento \`${estado}\` — ${errorEv.message}`) }
}

/** Guarda la garantía del endoso, avisando si la columna no está. */
const marcarGarantia = async (ids: string[], con: boolean) => {
  const { error } = await db.from('cheques').update({ endoso_con_garantia: con }).in('id', ids)
  if (error) { fail++; console.error(`   ❌ no se pudo guardar la garantía — ${error.message}`) }
}

async function limpiar() {
  // Los cheques PRIMERO: `movimiento_id` es `on delete restrict`, así que un movimiento
  // con cheques colgando no se puede borrar. Los eventos se van en cascada.
  const { data: movs } = await db
    .from('movimientos_caja').select('id').like('notas', `${SELLO}%`)
  const ids = ((movs ?? []) as { id: string }[]).map(m => m.id)
  if (ids.length) await db.from('cheques').delete().in('movimiento_id', ids)
  await db.from('movimientos_caja').delete().like('notas', `${SELLO}%`)
  await db.from('diario').delete().like('notas', `${SELLO}%`)
}

// ═════════════════════════════════════════════════════════════════════════
console.log(`
  Proyecto   ${cred.proyecto}
  Marca      ${SELLO}

  Escribe movimientos de prueba y los borra al terminar.
`)
console.log('⚠️  Si el proyecto no es el que esperabas, cortá ahora con Ctrl+C.')
for (let i = 5; i > 0; i--) {
  process.stdout.write(`\r   Empezando en ${i}… `)
  await new Promise(r => setTimeout(r, 1000))
}
process.stdout.write('\r                        \r')

try {
  // ── 0. El esquema de ESTA base ──────────────────────────────────────────
  //
  // Va primero y con las MISMAS credenciales que el resto. Antes, el estado del esquema
  // se consultaba a mano en el editor de Supabase y el script corría contra lo que dijera
  // `.env.local`: no había forma de saber si eran la misma base, y una corrida con siete
  // fallas se podía explicar por dos causas distintas. Acá no queda ambigüedad.
  //
  // Se prueba pidiendo la columna con `limit 0`: si no existe, PostgREST contesta error y
  // no se lee ni una fila.
  console.log('\n0. Esquema de esta base')
  {
    const hay = async (tabla: string, col: string) => {
      const { error } = await db.from(tabla).select(col).limit(0)
      return !error
    }
    const esperadas: [string, string][] = [
      ['movimientos_caja', 'vinculo'],
      ['movimientos_caja', 'usdt'],
      ['movimientos_caja', 'libras'],
      ['movimientos_caja', 'cc_usdt'],
      ['movimientos_caja', 'cc_libras'],
      ['movimientos_caja', 'origen'],
      ['diario', 'vinculo'],
      ['diario', 'origen'],
      ['cheques', 'endoso_con_garantia'],
      ['cheques', 'archivo_url'],
      ['cheques_eventos', 'movimiento_id'],
      ['cotizaciones_mercado', 'fuente'],
    ]
    const faltan: string[] = []
    for (const [t, c] of esperadas) {
      if (!(await hay(t, c))) faltan.push(`${t}.${c}`)
    }
    assert(faltan.length === 0, 'están todas las columnas que el circuito necesita',
      faltan.length ? `faltan: ${faltan.join(', ')}` : undefined)

    const { error: errRpc } = await db.rpc('cheques_descuadrados')
    assert(!errRpc, 'existe la función `cheques_descuadrados()`', errRpc?.message)

    if (faltan.length) {
      console.log('\n   ⚠️  Esta base está atrasada de migraciones. Lo que sigue va a fallar')
      console.log('       por eso y no por el código. Corré `migrations/BOOTSTRAP.sql` acá.')
    }
  }

  // ── 1. El alta ──────────────────────────────────────────────────────────
  console.log('\n1. Alta: descuento de 2 cheques por 150.000, al 0,88')
  {
    const { movimiento, cheques } = await descontar('A', [100_000, 50_000], 0.88)
    assert(cheques.length === 2, 'se crearon los dos cheques')

    const { data: mov } = await db
      .from('movimientos_caja').select('cheques,pesos,operacion,propio,externo')
      .eq('id', movimiento).maybeSingle()
    const m = mov as any
    assertCasi(Number(m.cheques), 150_000, 'la pata de cheques es el nominal')
    assertCasi(Number(m.pesos), -132_000, 'salieron 132.000 en pesos (150.000 × 0,88)')
    assert(m.operacion === 'COMPRA' && m.propio === 'CHEQUES' && m.externo === 'PESOS',
      'la operación quedó bien tipificada')

    // La regla del dominio del 1/9/2026: las dos tablas van a la par.
    const { data: dia } = await db
      .from('diario').select('id').like('notas', `${SELLO}%`)
    assert(((dia ?? []) as any[]).length === 1, 'quedó su fila gemela en `diario`')

    // La función que cuida que los cheques cuadren contra la caja.
    const { data: desc } = await db.rpc('cheques_descuadrados')
    const descuadrados = ((desc ?? []) as any[]).filter(d => d.movimiento_id === movimiento)
    assert(descuadrados.length === 0, '`cheques_descuadrados()` no encuentra diferencias')

    // El costo prorrateado de cada uno, que es lo que después muestra la ficha.
    const { data: ch } = await db
      .from('cheques').select('id,importe,fecha_pago,tipo,fecha_emision,movimiento_id,estado')
      .in('id', cheques)
    const grande = ((ch ?? []) as any[]).find(c => Number(c.importe) === 100_000)
    const costo = costoDeCheque(grande, { id: movimiento, fecha: HOY, cheques: 150_000, pesos: -132_000 })
    assertCasi(costo?.tasa.pagado ?? 0, 88_000, 'el cheque de 100.000 costó 88.000 prorrateado')
    assert(costo?.prorrateado === true, 'y queda marcado como prorrateado')

    // ── 2. Depósito y acreditación ────────────────────────────────────────
    console.log('\n2. Depósito y acreditación de los dos')
    await marcar(cheques, 'depositado', null, 'depósito')
    assert(await estadoDe(cheques[0]) === 'depositado', 'el estado cambió a depositado')

    const cobro = await registrarSalidaDeCheques(db, {
      fecha: HOY, cliente: 'BANCO DE PRUEBA', nominal: 150_000, cotizacion: 1,
      referencia: ref('acreditación'), autor: AUTOR,
    })
    if ('error' in cobro) salir(`No se pudo registrar el cobro: ${cobro.error}`)
    await marcar(cheques, 'acreditado', cobro.id, 'acreditación')

    assert(await estadoDe(cheques[0]) === 'acreditado', 'el CHECK admite `acreditado`')

    const s = await sumasDeLaPrueba()
    assertCasi(s.cheques, 0, 'LA CAJA DE CHEQUES VOLVIÓ A CERO')
    assertCasi(s.resultado, 18_000, 'quedaron 18.000 de ganancia (150.000 − 132.000)')
  }

  // ── 3. Rechazo resuelto en efectivo ─────────────────────────────────────
  console.log('\n3. Rechazo: el cliente repone el nominal en efectivo')
  {
    const antes = await sumasDeLaPrueba()
    const { cheques } = await descontar('B', [80_000], 0.90)
    await marcar(cheques, 'depositado', null, 'depósito')
    await marcar(cheques, 'rechazado', null, 'rechazo')
    assert(await estadoDe(cheques[0]) === 'rechazado', 'el CHECK admite `rechazado`')

    const salida = await registrarSalidaDeCheques(db, {
      fecha: HOY, cliente: 'CLIENTE DE PRUEBA', nominal: 80_000, cotizacion: 1,
      referencia: ref('rechazo repuesto'), autor: AUTOR,
    })
    if ('error' in salida) salir(`No se pudo registrar la reposición: ${salida.error}`)
    await marcar(cheques, 'devuelto', salida.id, 'devuelto tras reponer')

    const s = await sumasDeLaPrueba()
    assertCasi(s.cheques - antes.cheques, 0, 'el cheque salió de la caja')
    // Pagó 72.000 por un cheque de 80.000 y el cliente le devolvió el nominal: ganó 8.000.
    assertCasi(s.resultado - antes.resultado, 8_000,
      'la casa ganó 8.000: cobró el nominal de lo que pagó 72.000')
  }

  // ── 4. Rechazo incobrable ───────────────────────────────────────────────
  console.log('\n4. Rechazo: nadie lo levanta, se da de baja')
  {
    const antes = await sumasDeLaPrueba()
    const { cheques } = await descontar('C', [60_000], 0.85)
    await marcar(cheques, 'depositado', null, 'depósito')
    await marcar(cheques, 'rechazado', null, 'rechazo')

    const baja = await registrarBajaIncobrable(db, {
      fecha: HOY, cliente: 'INCOBRABLE DE PRUEBA', nominal: 60_000,
      referencia: ref('baja incobrable'), autor: AUTOR,
    })
    if ('error' in baja) salir(`No se pudo dar de baja: ${baja.error}`)
    await marcar(cheques, 'incobrable', baja.idSalida, 'incobrable')

    assert(await estadoDe(cheques[0]) === 'incobrable', 'el CHECK admite `incobrable`')

    const s = await sumasDeLaPrueba()
    assertCasi(s.cheques - antes.cheques, 0, 'el cheque salió de la caja')
    // Puso 51.000 y no recuperó nada: la pérdida tiene que ser exactamente eso.
    assertCasi(s.resultado - antes.resultado, -51_000, 'LA PÉRDIDA ES LO QUE SE PUSO: 51.000')

    const { data: gasto } = await db
      .from('movimientos_caja').select('cliente,monto')
      .like('notas', `${SELLO}%`).eq('operacion', 'GASTOS')
    const g = ((gasto ?? []) as any[])[0]
    assert(!!g && g.cliente === 'CHEQUE INCOBRABLE',
      'la pérdida quedó en Gastos con su concepto propio')
    assertCasi(Number(g?.monto ?? 0), 60_000, 'y el gasto es por el NOMINAL, no por lo pagado')
  }

  // ── 5. Endoso contra la cuenta de un proveedor ──────────────────────────
  console.log('\n5. Endoso: se le paga a un proveedor con el cheque')
  {
    const antes = await sumasDeLaPrueba()
    const { cheques } = await descontar('D', [70_000], 0.92)

    const salida = await registrarSalidaDeCheques(db, {
      fecha: HOY, cliente: 'PROVEEDOR DE PRUEBA', nominal: 70_000, cotizacion: 0.95,
      referencia: ref('endoso'), autor: AUTOR,
    })
    if ('error' in salida) salir(`No se pudo registrar el endoso: ${salida.error}`)
    const egreso = await registrarEgresoCuenta(db, {
      fecha: HOY, cuenta: 'PROVEEDOR DE PRUEBA', monto: 66_500,
      referencia: ref('endoso'), autor: AUTOR,
    })
    if ('error' in egreso) salir(`No se pudo debitar la cuenta: ${egreso.error}`)

    await marcar(cheques, 'endosado', salida.id, 'endoso')
    await marcarGarantia(cheques, true)

    assert(await estadoDe(cheques[0]) === 'endosado', 'el CHECK admite `endosado`')
    const { data: ch } = await db
      .from('cheques').select('endoso_con_garantia').eq('id', cheques[0]).maybeSingle()
    assert((ch as any)?.endoso_con_garantia === true, 'la columna `endoso_con_garantia` guarda el dato')

    const s = await sumasDeLaPrueba()
    assertCasi(s.cheques - antes.cheques, 0, 'el cheque salió de la caja')
    // Pagó 64.400 y canceló 66.500 de deuda: ganó 2.100. La caja de pesos no se mueve
    // (entran 66.500 por la salida y la cuenta corriente los toma), así que el neto en
    // pesos es solo lo que costó el cheque.
    assertCasi(s.resultado - antes.resultado, 66_500 - 64_400,
      'ganó 2.100: canceló 66.500 de deuda con un cheque que costó 64.400')
    assertCasi(s.cc - antes.cc, 66_500, 'la deuda del proveedor bajó 66.500')
    assertCasi(s.pesos - antes.pesos, -64_400, 'y la caja de pesos solo perdió lo que costó el cheque')

    const { data: cc } = await db
      .from('movimientos_caja').select('cc_pesos').like('notas', `${SELLO} · endoso%`)
      .eq('operacion', 'EGRESAN')
    assert(((cc ?? []) as any[]).length === 1, 'quedó el movimiento de cuenta corriente')
  }

  // ── 6. Venta: el redescuento ────────────────────────────────────────────
  console.log('\n6. Venta: se redescuenta en otra financiera')
  {
    const antes = await sumasDeLaPrueba()
    const { cheques } = await descontar('E', [120_000], 0.88)

    const venta = await registrarSalidaDeCheques(db, {
      fecha: HOY, cliente: 'FINANCIERA DE PRUEBA', nominal: 120_000, cotizacion: 0.93,
      referencia: ref('venta'), autor: AUTOR,
    })
    if ('error' in venta) salir(`No se pudo registrar la venta: ${venta.error}`)
    await marcar(cheques, 'vendido', venta.id, 'venta')
    await marcarGarantia(cheques, true)

    assert(await estadoDe(cheques[0]) === 'vendido', 'EL CHECK ADMITE `vendido`')

    const s = await sumasDeLaPrueba()
    assertCasi(s.cheques - antes.cheques, 0, 'el cheque salió de la caja')
    // Lo tomó al 0,88 y lo vendió al 0,93: la diferencia entre los dos descuentos.
    assertCasi(s.resultado - antes.resultado, 120_000 * (0.93 - 0.88),
      'LA GANANCIA ES LA DIFERENCIA DE DESCUENTOS: 6.000')
  }

  // ── 7. Devolución desde cartera ─────────────────────────────────────────
  console.log('\n7. Devolución: el cliente se arrepiente y devuelve lo adelantado')
  {
    const antes = await sumasDeLaPrueba()
    const { cheques } = await descontar('F', [90_000], 0.86)

    const dev = await registrarSalidaDeCheques(db, {
      fecha: HOY, cliente: 'CLIENTE DE PRUEBA', nominal: 90_000, cotizacion: 0.86,
      referencia: ref('devolución'), autor: AUTOR,
    })
    if ('error' in dev) salir(`No se pudo registrar la devolución: ${dev.error}`)
    await marcar(cheques, 'devuelto', dev.id, 'devolución')

    const s = await sumasDeLaPrueba()
    assertCasi(s.cheques - antes.cheques, 0, 'el cheque salió de la caja')
    assertCasi(s.resultado - antes.resultado, 0,
      'NO HAY RESULTADO: devolvió exactamente lo que se le adelantó')
  }

  // ── 8. Deshacer ─────────────────────────────────────────────────────────
  console.log('\n8. Deshacer: borrar una salida limpia las dos tablas')
  {
    const salida = await registrarSalidaDeCheques(db, {
      fecha: HOY, cliente: 'A DESHACER', nominal: 10_000, cotizacion: 1,
      referencia: ref('a deshacer'), autor: AUTOR,
    })
    if ('error' in salida) salir(`No se pudo crear el movimiento de prueba: ${salida.error}`)

    const antes = await sumasDeLaPrueba()
    const res = await borrarSalidaDeCheques(db, salida.id)
    assert(!('error' in res), 'el borrado no falló',
      'error' in res ? res.error : undefined)

    const despues = await sumasDeLaPrueba()
    assert(despues.filas === antes.filas - 1, 'se fue de `movimientos_caja`')

    // La fila gemela se ubica por `vinculo`. Sin esa columna no hay forma de encontrarla
    // sin adivinar por contenido, y el borrado AVISA en vez de hacerlo: eso también es
    // comportamiento correcto, así que la prueba acepta las dos salidas mientras una de
    // las dos ocurra.
    const { data: dia } = await db
      .from('diario').select('id').like('notas', `${SELLO} · a deshacer%`)
    const quedo = ((dia ?? []) as any[]).length
    const aviso = !('error' in res) && !!res.avisoDiario
    assert(quedo === 0 || aviso,
      'se fue de `diario`, o se avisó por qué no se pudo',
      quedo > 0 && !aviso ? 'quedó la fila y nadie avisó' : undefined)
    if (aviso) console.log('      (sin columna `vinculo`: el borrado avisó, como corresponde)')
  }

  // ── Cierre ──────────────────────────────────────────────────────────────
  console.log('\n── El total de la prueba ──')
  {
    const s = await sumasDeLaPrueba()
    assertCasi(s.cheques, 0, 'TODOS LOS CHEQUES SALIERON DE LA CAJA')
    // 18.000 (alta A) + 8.000 (rechazo) − 51.000 (incobrable) + 2.100 (endoso)
    //   + 6.000 (venta) + 0 (devolución)
    assertCasi(s.resultado, 18_000 + 8_000 - 51_000 + 2_100 + 6_000,
      'el resultado acumulado es el esperado')
  }
} finally {
  console.log('\nLimpiando lo que creó la prueba…')
  try {
    await limpiar()
    const s = await sumasDeLaPrueba()
    if (s.filas === 0) console.log('   ✅ No quedó nada.')
    else console.log(`   ⚠️  Quedaron ${s.filas} filas. Borralas con:\n`
      + `      delete from public.cheques where movimiento_id in (select id from public.movimientos_caja where notas like '${SELLO}%');\n`
      + `      delete from public.movimientos_caja where notas like '${SELLO}%';\n`
      + `      delete from public.diario where notas like '${SELLO}%';`)
  } catch (e: any) {
    console.error(`   ⚠️  Falló la limpieza: ${e?.message}. Borrá a mano lo que tenga la marca ${SELLO}.`)
  }
}

console.log(`\n${ok} OK, ${fail} fallidas\n`)
process.exit(fail > 0 ? 1 : 0)
