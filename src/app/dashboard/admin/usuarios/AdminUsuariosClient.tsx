'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ROLES, ROL_LABEL, ROL_DESCRIPCION, puedeAsignarRol, puedeAdministrarA, veGanancias, type Rol } from '@/lib/roles'
import { APP_NOMBRE } from '@/lib/marca'
import { aUsuario, sugerirUsuario } from '@/lib/usuarios'

type Usuario = {
  id: string; email: string; nombre: string; rol: string
  activo: boolean; cuenta_cte: string | null
  telefono: string | null; notas: string | null; created_at: string
}
interface Props {
  usuariosIniciales: Usuario[]
  cuentas: string[]
  /** Usuario de la sesión: nadie edita su propio rol. */
  miId: string
  /** Rol de la sesión: nadie asigna un nivel al que no llega. */
  miRol: string
}

// Tags de rol: superadmin violeta (es el único que ve Ganancias), administrador azul,
// operador gris, cliente verde.
const ROL_COLORS: Record<string, string> = {
  superadmin: 'tag tag-purple',
  administrador: 'tag tag-blue',
  operador: 'tag tag-gray',
  cliente: 'tag tag-green',
}

// El nombre de usuario se propone a partir del nombre completo ("Juan P\u00e9rez" \u2192
// "juan.perez") y queda editable. Ya no se le pega un dominio: eso lo resuelve el
// servidor, que es el \u00fanico que necesita una direcci\u00f3n para Supabase Auth.

export default function AdminUsuariosClient({ usuariosIniciales, cuentas, miId, miRol }: Props) {
  const router = useRouter()
  const [usuarios, setUsuarios] = useState<Usuario[]>(usuariosIniciales)
  const [modal, setModal] = useState<'nuevo' | 'editar' | null>(null)
  const [editando, setEditando] = useState<Usuario | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [debugInfo, setDebugInfo] = useState<string | null>(null)
  const [claveMsg, setClaveMsg] = useState<string | null>(null)
  const [form, setForm] = useState({ nombre: '', email: '', telefono: '', rol: 'cliente', cuenta_cte: '', notas: '' })

  // La lista arranca del servidor y después vive en el estado local. `useState` solo
  // toma el valor inicial al montar, así que sin esto `router.refresh()` traía los datos
  // nuevos y la tabla seguía mostrando los viejos.
  useEffect(() => { setUsuarios(usuariosIniciales) }, [usuariosIniciales])

  function abrirNuevo() {
    setEditando(null)
    setForm({ nombre: '', email: '', telefono: '', rol: 'cliente', cuenta_cte: '', notas: '' })
    setError(null); setClaveMsg(null); setModal('nuevo')
  }

  // Espejo de las reglas que aplica el servidor, para no ofrecer un control que va a
  // terminar en un 403. La validación real vive en /api/admin/usuarios/[id].
  const esMiUsuario = editando?.id === miId
  const rolesAsignables = ROLES.filter(r => puedeAsignarRol(miRol, r))
  // Un administrador no puede tocar la cuenta de un Superadmin: si pudiera resetearle la
  // clave, entraría como él y llegaría a Ganancias igual.
  const puedoTocar = (u: Usuario) => u.id === miId || puedeAdministrarA(miRol, u.rol)

  function abrirEditar(u: Usuario) {
    setEditando(u)
    setForm({ nombre: u.nombre, email: aUsuario(u.email), telefono: u.telefono ?? '', rol: u.rol, cuenta_cte: u.cuenta_cte ?? '', notas: u.notas ?? '' })
    setError(null); setClaveMsg(null); setModal('editar')
  }

  function handleNombreChange(nombre: string) {
    setForm(f => ({ ...f, nombre, email: sugerirUsuario(nombre) }))
  }

  async function handleCrear(e: React.FormEvent) {
    e.preventDefault(); setLoading(true); setError(null); setDebugInfo(null)
    // El `finally` es lo que devuelve el botón cuando el pedido se rechaza en vez de
    // contestar: sin él quedaba en "Creando…" para siempre y sin mensaje.
    try {
      const res = await fetch('/api/admin/usuarios', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error)
        setDebugInfo(data.debug ? JSON.stringify(data.debug, null, 2) : null)
        return
      }
      setClaveMsg(data.clave_inicial)
      // La lista se actualiza YA, aunque el modal siga abierto mostrando la clave inicial:
      // al cerrarlo el usuario nuevo ya está en la tabla, sin recargar a mano.
      router.refresh()
    } catch {
      // Puede haberse creado igual: el aviso manda a mirar antes de repetir, porque el
      // segundo intento contra un usuario que ya existe falla y confunde más.
      setError('Se cortó la conexión. Actualizá la lista para ver si el usuario se creó antes de volver a intentarlo.')
    } finally {
      setLoading(false)
    }
  }

  async function handleEditar(e: React.FormEvent) {
    e.preventDefault(); setLoading(true); setError(null)
    try {
      const res = await fetch(`/api/admin/usuarios/${editando!.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: form.nombre, rol: form.rol,
          cuenta_cte: form.rol === 'cliente' ? form.cuenta_cte : null,
          telefono: form.telefono || null, notas: form.notas || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error); return }
      setUsuarios(prev => prev.map(u => u.id === editando!.id
        ? { ...u, nombre: form.nombre, rol: form.rol, cuenta_cte: form.rol === 'cliente' ? form.cuenta_cte : null, telefono: form.telefono || null, notas: form.notas || null }
        : u))
      setModal(null)
      router.refresh()
    } catch {
      setError('Se cortó la conexión. Actualizá la lista para ver si el cambio quedó aplicado antes de repetirlo.')
    } finally {
      setLoading(false)
    }
  }

  async function restablecerClave(u: Usuario) {
    if (!confirm(`¿Restablecer la contraseña de ${u.nombre}? Volverá a ser "Cliente1234!" y deberá cambiarla al ingresar.`)) return
    const res = await fetch(`/api/admin/usuarios/${u.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reset_password: true }),
    })
    if (res.ok) alert(`✓ Contraseña restablecida. La nueva contraseña es: Cliente1234!`)
  }

  async function eliminarUsuario(u: Usuario) {
    if (!confirm(`Eliminar DEFINITIVAMENTE la cuenta de ${u.nombre}? Esta accion no se puede deshacer.`)) return
    if (!confirm(`Confirma: Eliminar a ${u.nombre}?`)) return
    const res = await fetch(`/api/admin/usuarios/${u.id}`, { method: "DELETE" })
    if (res.ok) { setUsuarios(prev => prev.filter(x => x.id !== u.id)); router.refresh() }
    else { const data = await res.json(); alert("Error: " + data.error) }
  }

  async function toggleActivo(u: Usuario) {
    if (!confirm(`¿${u.activo ? 'Suspender' : 'Activar'} la cuenta de ${u.nombre}?`)) return
    const res = await fetch(`/api/admin/usuarios/${u.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activo: !u.activo }),
    })
    if (res.ok) { setUsuarios(prev => prev.map(x => x.id === u.id ? { ...x, activo: !x.activo } : x)); router.refresh() }
  }

  return (
    <div className="p-4 md:p-6 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <p className="text-gray-500 text-sm">{usuarios.length} usuarios registrados</p>
        <button onClick={abrirNuevo} className="btn-primary">+ Nuevo usuario</button>
      </div>

      <div className="card overflow-hidden">
        {/* Mobile */}
        <div className="md:hidden divide-y divide-gray-100">
          {usuarios.map(u => (
            <div key={u.id} className={`p-4 ${!u.activo ? 'opacity-50' : ''}`}>
              <div className="flex items-start justify-between mb-1">
                <div>
                  <p className="font-medium text-gray-900">{u.nombre}</p>
                  <p className="text-gray-500 text-xs">{aUsuario(u.email)}</p>
                  {u.telefono && <p className="text-gray-400 text-xs">{u.telefono}</p>}
                </div>
                <div className="flex items-center gap-1.5 ml-2 shrink-0">
                  <span title={u.activo ? 'Activo' : 'Suspendido'} className={`inline-block w-2.5 h-2.5 rounded-full ${u.activo ? 'bg-green-500' : 'bg-red-400'}`} />
                  <span className={ROL_COLORS[u.rol] ?? 'tag tag-gray'}>
                    {ROL_LABEL[u.rol as Rol] ?? u.rol}
                  </span>
                  {veGanancias(u.rol) && <span title="Ve el módulo de Ganancias">💰</span>}
                </div>
              </div>
              {u.cuenta_cte && <p className="text-xs text-gray-500 mb-1">Cuenta: {u.cuenta_cte}</p>}
              {u.notas && <p className="text-xs text-gray-400 italic mb-2">{u.notas}</p>}
              <div className="flex gap-2 flex-wrap mt-2">
                {!puedoTocar(u) ? (
                  <span className="text-xs text-gray-400 italic">🔒 Solo otro Superadmin puede administrar esta cuenta.</span>
                ) : (<>
                <button onClick={() => abrirEditar(u)} className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-md bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium transition-colors">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                  Editar
                </button>
                <button onClick={() => restablecerClave(u)} className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 font-medium transition-colors">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" /></svg>
                  Clave
                </button>
                <button onClick={() => toggleActivo(u)} className={`inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-md font-medium transition-colors ${u.activo ? 'bg-red-50 hover:bg-red-100 text-red-700' : 'bg-green-50 hover:bg-green-100 text-green-700'}`}>
                  {u.activo
                    ? <><svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>Suspender</>
                    : <><svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>Activar</>
                  }
                </button>
                <button onClick={() => eliminarUsuario(u)} className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-md bg-red-50 hover:bg-red-100 text-red-700 font-medium transition-colors">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                  Eliminar
                </button>
                </>)}
              </div>
            </div>
          ))}
        </div>

        {/* Desktop */}
        <div className="hidden md:block">
          <table className="w-full text-sm table-fixed">
            <thead>
              <tr className="border-b border-gray-200 text-[11px] uppercase tracking-wide text-gray-400">
                <th className="text-left px-3 py-3 font-semibold w-[28%]">Nombre</th>
                <th className="text-left px-3 py-3 font-semibold w-[12%]">Teléfono</th>
                <th className="text-left px-3 py-3 font-semibold w-[12%]">Rol</th>
                <th className="text-left px-3 py-3 font-semibold w-[16%]">Cuenta cte.</th>
                <th className="text-center px-3 py-3 font-semibold w-[8%]">Estado</th>
                <th className="text-center px-3 py-3 font-semibold w-[24%]">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {usuarios.map(u => (
                <tr key={u.id} className={`hover:bg-gray-50 ${!u.activo ? 'opacity-50' : ''}`}>
                  <td className="px-3 py-3">
                    <p className="font-medium text-gray-900 truncate">{u.nombre}</p>
                    <p className="text-xs text-gray-400 truncate">{aUsuario(u.email)}</p>
                  </td>
                  <td className="px-3 py-3 text-gray-500 text-xs">{u.telefono ?? '—'}</td>
                  <td className="px-3 py-3">
                    <span className={ROL_COLORS[u.rol] ?? 'tag tag-gray'}>
                      {ROL_LABEL[u.rol as Rol] ?? u.rol}
                    </span>
                    {veGanancias(u.rol) && <span className="ml-1" title="Ve el módulo de Ganancias">💰</span>}
                  </td>
                  <td className="px-3 py-3 text-gray-600 text-xs">{u.cuenta_cte ?? '—'}</td>
                  <td className="px-3 py-3 text-center">
                    <span
                      title={u.activo ? 'Activo' : 'Suspendido'}
                      className={`inline-block w-3 h-3 rounded-full ${u.activo ? 'bg-green-500' : 'bg-red-400'}`}
                    />
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center justify-center gap-0.5">
                      {!puedoTocar(u) ? (
                        <span title="Solo otro Superadmin puede administrar esta cuenta" className="text-gray-300">🔒</span>
                      ) : (<>
                      <button onClick={() => abrirEditar(u)} title="Editar usuario" className="p-1.5 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800 transition-colors">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                      </button>
                      <button onClick={() => restablecerClave(u)} title="Restablecer contraseña" className="p-1.5 rounded-md text-blue-500 hover:bg-blue-50 hover:text-blue-700 transition-colors">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" /></svg>
                      </button>
                      <button onClick={() => toggleActivo(u)} title={u.activo ? 'Suspender usuario' : 'Activar usuario'} className={`p-1.5 rounded-md transition-colors ${u.activo ? 'text-orange-500 hover:bg-orange-50 hover:text-orange-700' : 'text-green-500 hover:bg-green-50 hover:text-green-700'}`}>
                        {u.activo
                          ? <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
                          : <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        }
                      </button>
                      <button onClick={() => eliminarUsuario(u)} title="Eliminar usuario" className="p-1.5 rounded-md text-red-500 hover:bg-red-50 hover:text-red-700 transition-colors">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                      </button>
                      </>)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Nuevo */}
      {modal === 'nuevo' && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between sticky top-0 bg-white">
              <h2 className="text-base font-semibold text-gray-900">Nuevo usuario</h2>
              <button onClick={() => setModal(null)} className="text-gray-400 hover:text-gray-600 text-xl">×</button>
            </div>
            {claveMsg ? (
              <div className="p-6 space-y-4">
                <div className="p-4 rounded-lg bg-green-50 border border-green-200">
                  <p className="text-sm font-semibold text-green-800 mb-1">✓ Usuario creado correctamente</p>
                  <p className="text-xs text-green-600 mt-2">⚠️ El cliente deberá cambiar su contraseña en el primer acceso.</p>
                </div>
                <button
                  onClick={() => {
                    // Sin acentos a propósito: el mensaje se pega en WhatsApp o SMS y
                    // algunos clientes de mensajería los rompen.
                    const msg = "Bienvenido a " + APP_NOMBRE + "\n\nPara ingresar visita: https://mictacte.netlify.app/\n\nAccede con las siguientes credenciales:\nUsuario: " + form.email + "\nContrasena: " + claveMsg + "\n\nAl ingresar por primera vez deberas cambiar tu contrasena."
                    navigator.clipboard.writeText(msg).then(() => alert("Copiado al portapapeles")).catch(() => alert("No se pudo copiar"))
                  }}
                  className="btn-secondary w-full flex items-center justify-center gap-2">
                  Copiar invitación
                </button>
                <button onClick={() => { setModal(null); setClaveMsg(null); window.location.reload() }} className="btn-primary w-full">Cerrar</button>
              </div>
            ) : (
              <form onSubmit={handleCrear} className="p-6 space-y-4">
                <div>
                  <label className="label">Nombre completo *</label>
                  <input type="text" className="input" required
                    value={form.nombre} onChange={e => handleNombreChange(e.target.value)}
                    placeholder="ej: Juan Perez" />
                </div>
                <div>
                  <label className="label">Usuario de acceso *</label>
                  <input type="text" className="input" required autoComplete="off"
                    value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                    placeholder="ej: jperez" />
                  <p className="text-xs text-gray-400 mt-1">
                    Se propone a partir del nombre y podés cambiarlo. No hace falta que sea
                    una dirección de correo; si ponés una, se usa tal cual.
                  </p>
                </div>
                <div>
                  <label className="label">Teléfono</label>
                  <input type="text" className="input" placeholder="ej: +54 11 1234-5678"
                    value={form.telefono} onChange={e => setForm(f => ({ ...f, telefono: e.target.value }))} />
                </div>
                <div>
                  <label className="label">Rol *</label>
                  <select className="input" value={form.rol} onChange={e => setForm(f => ({ ...f, rol: e.target.value, cuenta_cte: '' }))}>
                    {rolesAsignables.map(r => (
                      <option key={r} value={r}>{ROL_LABEL[r]}</option>
                    ))}
                  </select>
                  <p className="text-xs text-gray-500 mt-1">{ROL_DESCRIPCION[form.rol as Rol] ?? ''}</p>
                </div>
                {form.rol === 'cliente' && (
                  <div>
                    <label className="label">Cuenta corriente *</label>
                    <select className="input" required value={form.cuenta_cte} onChange={e => setForm(f => ({ ...f, cuenta_cte: e.target.value }))}>
                      <option value="">Seleccionar cuenta...</option>
                      {cuentas.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                )}
                <div>
                  <label className="label">Notas internas</label>
                  <textarea className="input h-20 resize-none" placeholder="Observaciones..."
                    value={form.notas} onChange={e => setForm(f => ({ ...f, notas: e.target.value }))} />
                </div>
                <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 text-xs">
                  🔐 La contraseña inicial será <strong>Cliente1234!</strong> — el cliente deberá cambiarla en su primer acceso.
                </div>
                {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}
                {debugInfo && (
                  <pre className="p-3 rounded-lg bg-gray-900 text-green-300 text-[10px] leading-tight overflow-auto max-h-60 whitespace-pre-wrap break-all">{debugInfo}</pre>
                )}
                <div className="flex gap-3">
                  <button type="submit" className="btn-primary flex-1" disabled={loading}>{loading ? 'Creando...' : 'Crear usuario'}</button>
                  <button type="button" className="btn-secondary" onClick={() => setModal(null)}>Cancelar</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal Editar */}
      {modal === 'editar' && editando && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between sticky top-0 bg-white">
              <h2 className="text-base font-semibold text-gray-900">Editar usuario</h2>
              <button onClick={() => setModal(null)} className="text-gray-400 hover:text-gray-600 text-xl">×</button>
            </div>
            <form onSubmit={handleEditar} className="p-6 space-y-4">
              <div>
                <label className="label">Usuario</label>
                <input type="text" className="input bg-gray-50" value={form.email} disabled />
                <p className="text-xs text-gray-400 mt-1">El usuario no se puede modificar</p>
              </div>
              <div>
                <label className="label">Nombre completo *</label>
                <input type="text" className="input" required value={form.nombre} onChange={e => setForm(f => ({ ...f, nombre: e.target.value }))} />
              </div>
              <div>
                <label className="label">Teléfono</label>
                <input type="text" className="input" placeholder="ej: +54 11 1234-5678"
                  value={form.telefono} onChange={e => setForm(f => ({ ...f, telefono: e.target.value }))} />
              </div>
              <div>
                <label className="label">Rol *</label>
                <select className="input" value={form.rol} disabled={esMiUsuario}
                  onChange={e => setForm(f => ({ ...f, rol: e.target.value, cuenta_cte: '' }))}>
                  {rolesAsignables.map(r => (
                    <option key={r} value={r}>{ROL_LABEL[r]}</option>
                  ))}
                </select>
                <p className="text-xs text-gray-500 mt-1">
                  {esMiUsuario
                    ? 'Nadie puede modificar su propio rol.'
                    : ROL_DESCRIPCION[form.rol as Rol] ?? ''}
                </p>
              </div>
              {form.rol === 'cliente' && (
                <div>
                  <label className="label">Cuenta corriente *</label>
                  <select className="input" required value={form.cuenta_cte} onChange={e => setForm(f => ({ ...f, cuenta_cte: e.target.value }))}>
                    <option value="">Seleccionar cuenta...</option>
                    {cuentas.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              )}

              <div>
                <label className="label">Notas internas</label>
                <textarea className="input h-20 resize-none" placeholder="Observaciones..."
                  value={form.notas} onChange={e => setForm(f => ({ ...f, notas: e.target.value }))} />
              </div>
              {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>}
              <div className="flex gap-3">
                <button type="submit" className="btn-primary flex-1" disabled={loading}>{loading ? 'Guardando...' : 'Guardar cambios'}</button>
                <button type="button" className="btn-secondary" onClick={() => setModal(null)}>Cancelar</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
