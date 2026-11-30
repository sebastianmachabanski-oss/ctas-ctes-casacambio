// Valida la máquina de estados del cheque.
// Uso: npx tsx scripts/validar-cheques-estados.mts
//
// QUÉ SE VERIFICA
// La máquina decide qué botones ve el operador y qué acepta la API, y desde el 27/11/2026
// además decide cuándo se mueve plata. Lo que se cuida:
//
//   1. Que los caminos reales del negocio existan: depósito, cobro por ventanilla,
//      acreditación bancaria, rechazo, endoso, devolución.
//   2. Que no se pueda llegar a ningún estado por un camino que no ocurrió. El caso que
//      lo motivó: antes había que marcar DEPOSITADO un cheque cobrado por ventanilla,
//      inventando un depósito en el historial.
//   3. Que deshacer un cobro devuelva el cheque DE DONDE VINO, no siempre al mismo lugar.
//   4. Que `esRiesgo` incluya los rechazados: el librador del que más hay que desconfiar
//      quedaba fuera de la alerta de concentración.

import {
  ESTADOS, TRANSICIONES, puedeIr, esTerminal, esActivo, esRiesgo, muevePlata,
  estadoAnterior, concentracionPorLibrador, siguenSiendoRiesgo, DIAS_RECLAMO,
  validarChequesEntregados, soloPorOperacion, type Estado, type Cheque,
} from '../src/lib/cheques'
import { claseDeCheque, endososDisponibles, avisoDeEndoso } from '../src/lib/cheques-endoso'

/** Un "hoy" fijo: una corrida que falla tiene que poder repetirse. */
const HOY = '2026-11-30'

let ok = 0
let fail = 0

function assert(cond: boolean, msg: string) {
  if (cond) { ok++; console.log(`✅ ${msg}`) }
  else { fail++; console.error(`❌ ${msg}`) }
}

function assertIgual<T>(actual: T, esperado: T, msg: string) {
  if (actual === esperado) { ok++; console.log(`✅ ${msg}`) }
  else { fail++; console.error(`❌ ${msg} — esperado ${JSON.stringify(esperado)}, dio ${JSON.stringify(actual)}`) }
}

const ev = (...estados: Estado[]) => estados.map(estado => ({ estado }))

// ── 1. Los caminos del negocio ────────────────────────────────────────────
{
  console.log('\n── Los caminos que una oficina usa de verdad ──')
  assert(puedeIr('en_cartera', 'depositado'), 'se puede depositar lo que está en cartera')
  assert(puedeIr('en_cartera', 'acreditado'), 'se puede cobrar por ventanilla, sin depositar')
  assert(puedeIr('en_cartera', 'endosado'), 'se puede endosar a un tercero')
  assert(puedeIr('en_cartera', 'devuelto'), 'se puede devolver al cliente')
  assert(puedeIr('depositado', 'acreditado'), 'el banco acredita')
  assert(puedeIr('depositado', 'rechazado'), 'o el cheque rebota')
  assert(puedeIr('rechazado', 'depositado'), 'un rechazado se puede reintentar')
  assert(puedeIr('rechazado', 'devuelto'), 'o devolver al cliente')
  assert(puedeIr('rechazado', 'incobrable'), 'o darlo por incobrable si nadie lo levanta')
  assert(puedeIr('incobrable', 'rechazado'), 'y la baja se puede deshacer')
  assert(puedeIr('en_cartera', 'vendido'), 'se puede redescontar en otra financiera')
  assert(puedeIr('vendido', 'rechazado'), 'y un vendido también puede rebotar después')

  // `devuelto` se alcanza desde dos lugares y NO son lo mismo, aunque el estado sea uno:
  // desde cartera el cliente devuelve lo que se le adelantó, desde un rechazo debe el
  // nominal porque endosó un documento que no se pagó. Lo que cambia es el importe que
  // propone la pantalla, no el estado.
  assert(puedeIr('en_cartera', 'devuelto'), 'se le puede devolver un cheque sano')
  assert(puedeIr('rechazado', 'devuelto'), 'y uno rechazado, al resolverlo')
  assert(!puedeIr('depositado', 'devuelto'),
    'pero no uno depositado: el papel está en el banco')
}

// ── 1b. Dónde se registra cada cosa ───────────────────────────────────────
// La línea que ordena el circuito: el cheque como MERCADERÍA de un intercambio va por
// Nueva operación; como INSTRUMENTO al que le pasó algo, por la cartera.
{
  console.log('\n── Operación contra instrumento ──')
  assert(soloPorOperacion('vendido'),
    'el redescuento se carga en Nueva operación, no con un botón de la ficha')
  for (const e of ESTADOS) {
    if (e === 'vendido') continue
    assert(!soloPorOperacion(e), `${e} se marca desde la cartera o la ficha`)
  }
  // Un estado que no se ofrece en la ficha igual tiene que ser alcanzable: si no, sería
  // código muerto y la operación no podría registrarlo.
  assert(ESTADOS.some(e => puedeIr(e, 'vendido')),
    'vendido es alcanzable aunque no haya botón')
}

// ── 2. Los caminos que NO pueden existir ──────────────────────────────────
{
  console.log('\n── Lo que no se puede hacer ──')
  assert(!puedeIr('en_cartera', 'rechazado'),
    'no rebota lo que nunca se presentó al banco')
  assert(!puedeIr('depositado', 'endosado'),
    'no se endosa un cheque que ya está en el banco')
  assert(!puedeIr('depositado', 'devuelto'),
    'ni se le devuelve al cliente un papel que no se tiene')
  assert(!puedeIr('devuelto', 'depositado'), 'lo devuelto no vuelve')
  assert(!puedeIr('endosado', 'depositado'), 'lo endosado tampoco')
  assert(!puedeIr('acreditado', 'rechazado'),
    'un cheque cobrado no puede rebotar después')
  assert(!puedeIr('en_cartera', 'incobrable'),
    'no se da por incobrable algo que nunca se presentó')
  assert(!puedeIr('depositado', 'incobrable'),
    'ni algo que todavía está en el banco: primero tiene que rebotar')
  assert(!puedeIr('incobrable', 'depositado') && !puedeIr('incobrable', 'devuelto'),
    'de la baja solo se vuelve al rechazo, que es de donde vino')

  // Nadie vuelve a su propio estado: sería un evento sin hecho detrás.
  for (const e of ESTADOS) assert(!puedeIr(e, e), `${e} no transiciona a sí mismo`)
}

// ── 3. Terminal, activo, riesgo y plata ───────────────────────────────────
{
  console.log('\n── Las clasificaciones ──')
  assert(!esTerminal('endosado'),
    'endosado NO es terminal: el endosante responde si el cheque rebota después')
  assert(puedeIr('endosado', 'rechazado'), 'y por eso puede volver a rechazado')
  assert(esTerminal('devuelto'), 'devuelto es terminal')
  assert(!esTerminal('acreditado'),
    'acreditado NO es terminal: desde que mueve plata hay que poder deshacerlo')

  assert(esActivo('en_cartera') && esActivo('depositado'), 'la cartera son esos dos')
  assert(!esActivo('rechazado'), 'un rechazado no es cartera')
  assert(esRiesgo('rechazado'), 'pero SÍ es riesgo: la plata sigue afuera')
  assert(esRiesgo('en_cartera') && esRiesgo('depositado'), 'la cartera también es riesgo')
  assert(!esRiesgo('acreditado') && !esRiesgo('endosado') && !esRiesgo('devuelto'),
    'lo que salió del circuito ya no es riesgo')

  assert(muevePlata('acreditado'), 'acreditar mueve plata')
  assert(muevePlata('incobrable'), 'dar de baja un incobrable también')
  assert(muevePlata('vendido'), 'y vender, obviamente')
  for (const e of ESTADOS) {
    if (e === 'acreditado' || e === 'incobrable' || e === 'vendido') continue
    assert(!muevePlata(e), `${e} todavía no mueve plata`)
  }

  // Lo que mueve plata DE UN SOLO CLIC tiene que poder deshacerse, o un error cuesta una
  // corrección a mano en la base. Los que pasan por un panel —endoso, venta, devolución—
  // no están en esta lista: ahí el formulario ya obliga a mirar lo que se hace.
  for (const e of ESTADOS) {
    if (muevePlata(e)) assert(!esTerminal(e), `${e} mueve plata de un clic y no es terminal`)
  }
}

// ── 4. Deshacer vuelve de donde vino ──────────────────────────────────────
{
  console.log('\n── Deshacer un cobro ──')
  assertIgual(
    estadoAnterior(ev('en_cartera', 'depositado', 'acreditado'), 'acreditado'),
    'depositado',
    'cobrado por banco: vuelve a depositado')
  assertIgual(
    estadoAnterior(ev('en_cartera', 'acreditado'), 'acreditado'),
    'en_cartera',
    'cobrado por ventanilla: vuelve a cartera, no inventa un depósito')
  assertIgual(
    estadoAnterior(ev('en_cartera', 'depositado', 'rechazado', 'depositado', 'acreditado'), 'acreditado'),
    'depositado',
    'con rechazo y reintento en el medio, vuelve al último depósito')
  assertIgual(
    estadoAnterior(ev('en_cartera'), 'acreditado'), null,
    'sin historial previo no se adivina')

  // Los dos destinos del deshacer tienen que ser transiciones válidas, o la API los
  // rechazaría después de que la pantalla los ofreció.
  assert(puedeIr('acreditado', 'depositado'), 'deshacer a depositado es válido')
  assert(puedeIr('acreditado', 'en_cartera'), 'deshacer a cartera es válido')

  // Y no puede haber un camino a `acreditado` cuyo regreso no exista.
  for (const e of ESTADOS) {
    if (!puedeIr(e, 'acreditado')) continue
    assert(puedeIr('acreditado', e), `se puede volver de acreditado a ${e}`)
  }
}

// ── 5. La concentración cuenta los rechazados ─────────────────────────────
{
  console.log('\n── Concentración por librador ──')
  const cheque = (
    importe: number, estado: Estado, librador: string, garantia: boolean | null = null,
  ): Cheque => ({
    id: `${librador}-${estado}-${importe}`, numero: '1', importe,
    fecha_pago: '2026-12-01', fecha_emision: null, estado, tipo: 'papel',
    librador, cuit_librador: null, banco: null, sucursal: null, cuenta: null,
    cmc7: null, id_echeq: null, archivo_url: null, notas: null, movimiento_id: 'op1',
    endoso_con_garantia: garantia,
  })

  // ACME tiene uno en cartera y uno rechazado. Si el rechazado no contara, su parte
  // daría 50 % en vez del 75 % real, y la alerta no se encendería donde más importa.
  const c = concentracionPorLibrador([
    cheque(100, 'en_cartera', 'ACME'),
    cheque(200, 'rechazado', 'ACME'),
    cheque(100, 'en_cartera', 'OTRO'),
  ], HOY)
  const acme = c.find(g => g.librador === 'ACME')!
  assertIgual(acme.importe, 300, 'el rechazado suma al riesgo del librador')
  assertIgual(acme.parte, 0.75, 'y la parte sale sobre el total en riesgo')
  assert(acme.excede, 'con 75 % excede el umbral de concentración')

  // Lo que ya salió del circuito no cuenta: cobrado es cobrado.
  const d = concentracionPorLibrador([
    cheque(100, 'en_cartera', 'ACME'),
    cheque(900, 'acreditado', 'ACME'),
    cheque(100, 'en_cartera', 'OTRO'),
  ], HOY)
  assertIgual(d.find(g => g.librador === 'ACME')!.importe, 100,
    'un cheque ya acreditado no suma riesgo')

  // Variantes de escritura sin CUIT: el mismo librador es un solo riesgo.
  const e = concentracionPorLibrador([
    cheque(100, 'en_cartera', 'ACME SA'),
    cheque(100, 'en_cartera', 'Acme S.A.'),
  ], HOY)
  assertIgual(e.length, 1, 'las variantes de escritura se agrupan')

  // Un endosado CON garantía sigue siendo exposición: el papel se fue, la
  // responsabilidad solidaria no. Sin garantía, sale el mismo día.
  const f = concentracionPorLibrador([
    cheque(300, 'endosado', 'ACME', true),
    cheque(100, 'en_cartera', 'OTRO'),
  ], HOY)
  assertIgual(f.find(g => g.librador === 'ACME')?.importe, 300,
    'un endosado con garantía sigue contando')

  const g = concentracionPorLibrador([
    cheque(300, 'endosado', 'ACME', false),
    cheque(100, 'en_cartera', 'OTRO'),
  ], HOY)
  assertIgual(g.find(x => x.librador === 'ACME'), undefined,
    'uno sin garantía no cuenta: la casa no responde')
}

// ── 6. Riesgo por cheque: el endoso no borra la exposición ────────────────
{
  console.log('\n── Endoso y exposición ──')
  const base = {
    id: 'c1', numero: '1', importe: 1000, fecha_pago: '2026-12-01', fecha_emision: null,
    tipo: 'papel' as const, librador: 'ACME', cuit_librador: null, banco: null,
    sucursal: null, cuenta: null, cmc7: null, id_echeq: null, archivo_url: null,
    notas: null, movimiento_id: 'op1',
  }
  const endosado = (garantia: boolean | null, fecha_pago = '2026-12-01'): Cheque =>
    ({ ...base, fecha_pago, estado: 'endosado', endoso_con_garantia: garantia })

  assert(siguenSiendoRiesgo(endosado(true), HOY),
    'con garantía y antes del vencimiento, sigue siendo riesgo')
  assert(siguenSiendoRiesgo({ ...base, estado: 'vendido', endoso_con_garantia: true }, HOY),
    'un vendido con garantía también: la casa firmó al dorso para entregarlo')
  assert(!siguenSiendoRiesgo({ ...base, estado: 'vendido', endoso_con_garantia: false }, HOY),
    'sin garantía no, igual que el endoso')
  assert(!siguenSiendoRiesgo(endosado(false), HOY),
    'sin garantía no, aunque falte para el vencimiento')
  assert(!siguenSiendoRiesgo(endosado(null), HOY),
    'sin dato de garantía tampoco: no se supone responsabilidad que no consta')

  // Pasado el vencimiento más el plazo de reclamo se asume cobrado: la casa nunca se
  // entera de un cobro normal, solo de un rechazo.
  assert(siguenSiendoRiesgo(endosado(true, '2026-11-15'), HOY),
    'vencido hace poco, todavía cuenta: un rechazo puede estar en camino')
  assert(!siguenSiendoRiesgo(endosado(true, '2026-01-01'), HOY),
    `pasados ${DIAS_RECLAMO} días del vencimiento se asume cobrado`)

  assert(siguenSiendoRiesgo({ ...base, estado: 'en_cartera', endoso_con_garantia: null }, HOY),
    'la cartera sigue siendo riesgo, como siempre')
  assert(!siguenSiendoRiesgo({ ...base, estado: 'devuelto', endoso_con_garantia: null }, HOY),
    'lo devuelto no')
}

// ── 7. Cuántos endosos admite un cheque ───────────────────────────────────
{
  console.log('\n── Límite de endosos del BCRA ──')
  const papel = (fecha_emision: string | null, fecha_pago: string) =>
    ({ tipo: 'papel' as const, fecha_emision, fecha_pago })

  assertIgual(claseDeCheque(papel('2026-11-01', '2026-11-01')), 'comun',
    'emisión igual a pago es un cheque al día')
  assertIgual(claseDeCheque(papel('2026-11-01', '2027-01-15')), 'diferido',
    'pago posterior es de pago diferido')
  assertIgual(claseDeCheque(papel(null, '2027-01-15')), 'desconocida',
    'sin fecha de emisión no se puede saber')
  assertIgual(claseDeCheque({ tipo: 'echeq', fecha_emision: null, fecha_pago: '2027-01-15' }),
    'echeq', 'un echeq es su propia clase')

  // Un cheque común en papel ya gastó su único endoso cuando el cliente se lo endosó a la
  // casa al descontarlo: no le queda ninguno.
  assertIgual(endososDisponibles(papel('2026-11-01', '2026-11-01')).quedan, 0,
    'un cheque común que llegó por descuento ya no admite endoso')
  assertIgual(endososDisponibles(papel('2026-11-01', '2027-01-15')).quedan, 1,
    'uno de pago diferido todavía admite uno')
  assertIgual(
    endososDisponibles({ tipo: 'echeq', fecha_emision: null, fecha_pago: '2027-01-15' }).quedan,
    null, 'el echeq no tiene límite')

  assert(avisoDeEndoso(papel('2026-11-01', '2026-11-01')) !== null,
    'el común avisa que puede rebotar por exceso de endosos')
  assertIgual(avisoDeEndoso(papel('2026-11-01', '2027-01-15')), null,
    'el diferido con un endoso disponible no avisa nada')
  assertIgual(avisoDeEndoso({ tipo: 'echeq', fecha_emision: null, fecha_pago: '2027-01-15' }),
    null, 'el echeq tampoco')
  assert(avisoDeEndoso(papel(null, '2027-01-15')) !== null,
    'sin fecha de emisión avisa que no se puede saber')
}

// ── 8. Los cheques que una operación entrega ──────────────────────────────
// Es la regla espejo del alta: cuando el cheque entra, su suma define el nominal; cuando
// sale, la suma de los elegidos tiene que dar la pata de CHEQUES del movimiento. Si no
// cierra, la cartera y la caja dicen cosas distintas sin que nada falle.
{
  console.log('\n── Cheques entregados en una operación ──')
  assertIgual(validarChequesEntregados([100_000, 50_000], 150_000), null,
    'dos cheques que suman lo que entrega la operación')
  assertIgual(validarChequesEntregados([150_000], 150_000), null, 'o uno solo')

  assert(validarChequesEntregados([], 150_000) !== null, 'sin elegir ninguno no se puede')
  assert(validarChequesEntregados([100_000], 150_000) !== null, 'de menos tampoco')
  assert(validarChequesEntregados([100_000, 100_000], 150_000) !== null, 'ni de más')

  // Medio centavo: los importes son numeric(18,2), así que cualquier diferencia real es
  // de al menos un centavo. No es una tolerancia de negocio.
  assertIgual(validarChequesEntregados([150_000.004], 150_000), null,
    'la coma flotante no cuenta como descuadre')
  assert(validarChequesEntregados([150_000.02], 150_000) !== null,
    'dos centavos sí: eso es un error de carga')
}

console.log(`\n${ok} OK, ${fail} fallidas`)
process.exit(fail > 0 ? 1 : 0)
