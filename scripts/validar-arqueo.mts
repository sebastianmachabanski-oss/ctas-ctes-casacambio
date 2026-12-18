/**
 * El arqueo de caja: que las cuentas den y que los casos raros no mientan.
 *
 *   npx tsx scripts/validar-arqueo.mts
 *
 * No toca ninguna base.
 */
import {
  DENOMINACIONES, MONEDAS_ARQUEO, sumaDelConteo, diferenciaDe, estadoDeArqueo,
  pistaDeDiferencia, conteoCoherente, marcasDeArqueo, describirArqueo, TAG_ARQUEO,
  type MonedaContada, type ArqueoEnGrilla,
} from '../src/lib/arqueo'

let ok = 0, fallidas = 0
function assert(cond: boolean, que: string, detalle = '') {
  if (cond) { ok++; console.log(`   ✅ ${que}`) }
  else { fallidas++; console.log(`   ❌ ${que}${detalle ? ` — ${detalle}` : ''}`) }
}

const moneda = (p: Partial<MonedaContada>): MonedaContada => ({
  moneda: 'PESOS', saldoSistema: 0, saldoContado: null, detalle: null, ...p,
})

console.log('\n── La suma de los billetes ────────────────────────────────')
{
  assert(sumaDelConteo({ '10000': 12, '2000': 40, '1000': 30 }) === 230000,
    '12 de 10.000 + 40 de 2.000 + 30 de 1.000 son 230.000',
    String(sumaDelConteo({ '10000': 12, '2000': 40, '1000': 30 })))
  assert(sumaDelConteo(null) === 0, 'sin conteo, cero')
  assert(sumaDelConteo({}) === 0, 'un conteo vacío también')
  // Basura en el conteo: la pantalla puede mandar un campo a medio tipear.
  assert(sumaDelConteo({ '1000': -5, '500': 2 } as any) === 1000,
    'una cantidad negativa se ignora en vez de restar')
  assert(sumaDelConteo({ 'abc': 3, '100': 1 } as any) === 100,
    'una denominación que no es un número se ignora')
}

console.log('\n── La diferencia ──────────────────────────────────────────')
{
  assert(diferenciaDe(moneda({ saldoSistema: 1250000, saldoContado: 1230000 })) === -20000,
    'contar menos de lo que dice el sistema da diferencia negativa')
  assert(diferenciaDe(moneda({ saldoSistema: 1000, saldoContado: 1500 })) === 500,
    'y contar de más, positiva')
  assert(diferenciaDe(moneda({ saldoSistema: 1000, saldoContado: null })) === null,
    'sin contar no hay diferencia: es null, no cero')
  // El caso que importa no confundir.
  assert(diferenciaDe(moneda({ saldoSistema: 1000, saldoContado: 0 })) === -1000,
    'contar CERO sí es un conteo: la caja vacía con 1.000 en el sistema es un faltante')
}

console.log('\n── Cómo cierra el arqueo ──────────────────────────────────')
{
  assert(estadoDeArqueo([
    moneda({ moneda: 'PESOS', saldoSistema: 1000, saldoContado: 1000 }),
    moneda({ moneda: 'DOLARES', saldoSistema: 500, saldoContado: 500 }),
  ]) === 'cuadra', 'todo contado y sin diferencias: cuadra')

  assert(estadoDeArqueo([
    moneda({ moneda: 'PESOS', saldoSistema: 1000, saldoContado: 900 }),
  ]) === 'con_diferencia', 'una diferencia y es con_diferencia')

  // Sin contar nada, lo que vale es la respuesta del operador: si dio la caja por buena,
  // es un control; si no dijo nada, no hay ninguno.
  assert(estadoDeArqueo([
    moneda({ moneda: 'PESOS', saldoSistema: 1000 }),
    moneda({ moneda: 'DOLARES', saldoSistema: 500 }),
  ], 'conformes') === 'sin_detalle', 'nada contado pero dado por bueno: está bien sin conteo')

  assert(estadoDeArqueo([
    moneda({ moneda: 'PESOS', saldoSistema: 1000 }),
    moneda({ moneda: 'DOLARES', saldoSistema: 500 }),
  ], 'sin_contar') === 'parcial', 'nada contado y nada dado por bueno: parcial')

  // EL CASO QUE EL ORDEN DE LAS PREGUNTAS RESUELVE. Si se preguntara primero por el
  // detalle, esto saldría "sin_detalle" y la diferencia de los pesos quedaría escondida
  // detrás de una etiqueta tibia.
  assert(estadoDeArqueo([
    moneda({ moneda: 'PESOS', saldoSistema: 1000, saldoContado: 800 }),
    moneda({ moneda: 'DOLARES', saldoSistema: 500 }),
  ]) === 'con_diferencia',
    'una moneda mal y otra sin contar: manda la diferencia, no se diluye')

  // ESTE CAMBIÓ EL 18/12/2026, y el cambio es el punto de todo esto: que lo contado
  // cuadre no dice nada de lo que nadie miró. Antes salía 'cuadra' y eso mandaba a buscar
  // un descuadre de dólares desde una fecha en la que los dólares no se habían verificado.
  assert(estadoDeArqueo([
    moneda({ moneda: 'PESOS', saldoSistema: 1000, saldoContado: 1000 }),
    moneda({ moneda: 'DOLARES', saldoSistema: 500 }),
  ], 'sin_contar') === 'parcial', 'lo contado cuadra y el resto no se miró: parcial')

  assert(estadoDeArqueo([
    moneda({ moneda: 'PESOS', saldoSistema: 1000, saldoContado: 1000 }),
    moneda({ moneda: 'DOLARES', saldoSistema: 500 }),
  ], 'conformes') === 'cuadra', 'y si el resto se revisó por fuera: cuadra')

  assert(estadoDeArqueo([]) === 'sin_detalle', 'sin monedas no explota')
}

console.log('\n── La pista para buscar el error ──────────────────────────')
{
  // Falta 10.000 y hay billetes de 10.000: lo más probable es que falte uno.
  const p = pistaDeDiferencia(moneda({ saldoSistema: 1250000, saldoContado: 1240000, detalle: { '10000': 124 } }))
  assert(p.some(x => x.billete === 10000 && x.cantidad === 1),
    'una diferencia de 10.000 sugiere un billete de 10.000',
    JSON.stringify(p))
  assert(p.every(x => 10000 % x.billete === 0 || x.billete <= 10000),
    'y no sugiere billetes que no dividen la diferencia')

  assert(pistaDeDiferencia(moneda({ saldoSistema: 100, saldoContado: 100 })).length === 0,
    'sin diferencia no hay nada que sugerir')
  assert(pistaDeDiferencia(moneda({ saldoSistema: 100, saldoContado: null })).length === 0,
    'y sin contar tampoco')
  // Una diferencia enorme no se explica por billetes sueltos: sugerir 500 billetes de
  // 2.000 no ayuda a nadie.
  assert(pistaDeDiferencia(moneda({ saldoSistema: 0, saldoContado: 1000000 })).every(x => x.cantidad <= 20),
    'no sugiere cantidades absurdas de billetes')
  assert(pistaDeDiferencia(moneda({ moneda: 'USDT', saldoSistema: 0, saldoContado: 7 })).length === 0,
    'USDT no tiene billetes: no sugiere ninguno')
}

console.log('\n── El conteo no se puede contradecir ──────────────────────')
{
  assert(conteoCoherente(moneda({ saldoContado: 230000, detalle: { '10000': 23 } })),
    'el saldo contado coincide con la suma de los billetes')
  assert(!conteoCoherente(moneda({ saldoContado: 999, detalle: { '10000': 23 } })),
    'si no coincide, no es coherente: uno de los dos números está mal')
  assert(conteoCoherente(moneda({ saldoContado: 500, detalle: null })),
    'sin detalle no hay nada que contradecir')
}

console.log('\n── Las denominaciones ─────────────────────────────────────')
{
  for (const m of MONEDAS_ARQUEO) {
    const d = DENOMINACIONES[m]
    if (d === null) continue
    assert(d.length > 0 && d.every(x => x > 0), `${m} tiene billetes válidos`)
    assert(d.every((x, i) => i === 0 || d[i - 1] > x),
      `${m} va del billete más grande al más chico`, d.join(', '))
  }
  assert(DENOMINACIONES.USDT === null,
    'USDT no se cuenta en billetes: no es efectivo, es un saldo')
}

console.log('\n── Los tres escenarios de la operatoria ───────────────────')
{
  // En esta casa los pesos y los dólares se cuentan todos los días; los euros y los
  // reales casi no se mueven. Lo normal NO es "conté todo" ni "no conté nada".
  const seis = (contadas: Record<string, number | null>): MonedaContada[] =>
    (['PESOS', 'DOLARES', 'EUROS', 'REALES', 'USDT', 'LIBRAS'] as const).map(m => ({
      moneda: m,
      saldoSistema: m === 'PESOS' ? 2_300_000 : m === 'DOLARES' ? 14_500 : m === 'EUROS' ? 3_500 : 0,
      saldoContado: contadas[m] ?? null,
      detalle: null,
    }))

  // ── Escenario 1: la cuenta se hizo por fuera y la caja está bien ─────────
  {
    const nada = seis({})
    assert(estadoDeArqueo(nada, 'conformes') === 'sin_detalle',
      'sin ningún conteo, dando todo por bueno: está bien sin conteo',
      estadoDeArqueo(nada, 'conformes'))
    assert(describirArqueo('sin_detalle') === 'Está bien, sin conteo',
      'y se describe sin jerga de cómo está hecho por dentro')
  }

  // ── Escenario 2: se cargó todo ───────────────────────────────────────────
  {
    const todo = seis({ PESOS: 2_300_000, DOLARES: 14_500, EUROS: 3_500, REALES: 0, USDT: 0, LIBRAS: 0 })
    assert(estadoDeArqueo(todo, 'sin_contar') === 'cuadra',
      'con todo contado y coincidiendo, cuadra — la respuesta por lo que falta no aplica')
    assert(estadoDeArqueo(todo, 'conformes') === 'cuadra',
      'y da lo mismo con cualquiera de las dos respuestas')
  }

  // ── Escenario 3: se contó lo que importa y el resto quedó vacío ──────────
  //
  // ES EL CASO QUE ESTABA ROTO. Antes, tocar "Guardar sin detalle" después de contar
  // pesos y dólares TIRABA lo contado y guardaba como si no se hubiera contado nada.
  {
    const parcial = seis({ PESOS: 2_300_000, DOLARES: 14_500 })
    assert(estadoDeArqueo(parcial, 'sin_contar') === 'parcial',
      'contando pesos y dólares y dejando el resto sin mirar: arqueo parcial',
      estadoDeArqueo(parcial, 'sin_contar'))
    assert(estadoDeArqueo(parcial, 'conformes') === 'cuadra',
      'y si el operador dice que revisó el resto por fuera: cuadra')

    // Lo contado NO se pierde en ninguno de los dos caminos.
    const contadas = parcial.filter(m => m.saldoContado !== null)
    assert(contadas.length === 2 && contadas.every(m => diferenciaDe(m) === 0),
      'en los dos casos lo contado queda guardado y con su diferencia calculada')
  }

  // ── Una diferencia manda sobre todo lo demás ─────────────────────────────
  {
    const conFalta = seis({ PESOS: 2_280_000, DOLARES: 14_500 })
    assert(estadoDeArqueo(conFalta, 'sin_contar') === 'con_diferencia',
      'un faltante en pesos no queda tapado por la etiqueta de parcial')
    assert(estadoDeArqueo(conFalta, 'conformes') === 'con_diferencia',
      'ni por la de cuadra')
  }

  // ── El default no inventa conformidad ────────────────────────────────────
  {
    assert(estadoDeArqueo(seis({ PESOS: 2_300_000 })) === 'parcial',
      'sin respuesta explícita, lo que no se contó queda SIN verificar')
  }

  assert(describirArqueo('parcial') === 'Arqueo parcial', 'el parcial se nombra como tal')
  assert(TAG_ARQUEO.parcial === TAG_ARQUEO.sin_detalle && TAG_ARQUEO.cuadra === 'tag-green',
    'solo el arqueo completo y cuadrado se pinta de verde')
}

console.log('\n── La marca de caja cerrada en la grilla ──────────────────')
{
  const arq = (fecha: string, id = fecha): ArqueoEnGrilla =>
    ({ id, fecha, momento: `${fecha}T21:00:00Z`, estado: 'cuadra', usuario_nombre: 'Ana' })
  const filas = (...fechas: string[]) => fechas.map(fecha => ({ fecha }))

  // Grilla en orden normal (de la fecha más nueva a la más vieja).
  {
    const f = filas('2026-12-18', '2026-12-18', '2026-12-17', '2026-12-16')
    const m = marcasDeArqueo(f, [arq('2026-12-17')])
    assert(m.get(2)?.length === 1,
      'el arqueo del 17 va arriba de la primera fila del 17', `posiciones: ${[...m.keys()]}`)
    assert(m.size === 1, 'y en ninguna otra posición')
  }

  // El arqueo del día más nuevo: la marca va arriba de todo.
  {
    const f = filas('2026-12-18', '2026-12-17')
    assert(marcasDeArqueo(f, [arq('2026-12-18')]).get(0)?.length === 1,
      'el arqueo del día más nuevo marca la fila 0')
  }

  // ESTE ES EL CASO QUE JUSTIFICA LA REGLA: la grilla ordena por `fila_sheet`, no por
  // fecha, así que un movimiento cargado en la app puede aparecer arriba con fecha
  // posterior al arqueo. La marca NO puede quedar por encima de él.
  {
    const f = filas('2026-12-18', '2026-12-16', '2026-12-18', '2026-12-15')
    const m = marcasDeArqueo(f, [arq('2026-12-17')])
    assert(m.get(3)?.length === 1 && m.size === 1,
      'con fechas desordenadas, la marca baja hasta que todo lo de abajo esté arqueado',
      `posiciones: ${[...m.keys()]}`)
  }

  // Un arqueo más viejo que la última fila a la vista no tiene dónde ir.
  {
    const f = filas('2026-12-18', '2026-12-17')
    assert(marcasDeArqueo(f, [arq('2026-12-10')]).size === 0,
      'un arqueo anterior a todo lo visible no dibuja nada')
  }

  // Dos arqueos del mismo día (se contó dos veces) caen juntos.
  {
    const f = filas('2026-12-18', '2026-12-17')
    const m = marcasDeArqueo(f, [arq('2026-12-18', 'a'), arq('2026-12-18', 'b')])
    assert(m.get(0)?.length === 2, 'dos arqueos del mismo día se muestran en el mismo lugar')
  }

  // Días sin movimientos: dos arqueos distintos que caen en la misma fila.
  {
    const f = filas('2026-12-18', '2026-12-15')
    const m = marcasDeArqueo(f, [arq('2026-12-17'), arq('2026-12-16')])
    assert(m.size === 1 && m.get(1)?.length === 2,
      'arqueos de días sin movimientos se agrupan donde corresponde')
  }

  assert(marcasDeArqueo([], [arq('2026-12-18')]).size === 0, 'sin filas no hay marcas')
  assert(marcasDeArqueo(filas('2026-12-18'), []).size === 0, 'sin arqueos no hay marcas')
}

console.log(`\n${ok} OK, ${fallidas} fallidas\n`)
if (fallidas) process.exit(1)
