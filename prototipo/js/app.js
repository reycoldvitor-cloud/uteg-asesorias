/*
 * UTEG Asesorías — Capa de presentación (interfaz de usuario).
 * Solo dibuja pantallas y traduce acciones del usuario en llamadas a los Servicios.
 */
(function () {
  'use strict';

  // Solo para generar capturas del informe: ?demo=<correo>&vista=<vista>. Desactivar en producción.
  const MODO_DEMO_CAPTURAS = true;
  const CLAVE_SESION = 'uteg_asesorias_sesion';
  const LIMITE_RESULTADOS = 60; // DEF-03: el encabezado debe aclarar cuando la lista se recorta

  const E = { repo: null, svc: null, usuario: null, vista: null, filtros: {} };
  const $app = document.getElementById('app');
  const $modal = document.getElementById('modal');
  const $toast = document.getElementById('toast');

  const ahora = () => new Date();
  const { fmt, fmtFecha, parse } = window.Fechas;

  // ---------- utilidades de interfaz ----------
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function fechaLarga(f) { const d = parse(f, '00:00'); return `${DIAS[d.getDay()]} ${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}`; }
  const estado = (s) => `<span class="estado ${esc(s)}">${esc(s)}</span>`;

  let tToast;
  function toast(msg, error) {
    $toast.textContent = msg;
    $toast.className = error ? 'error' : '';
    clearTimeout(tToast);
    tToast = setTimeout(() => $toast.classList.add('oculto'), 4200);
  }
  /** Ejecuta una acción de negocio y muestra el error de forma comprensible (RI-01). */
  async function intentar(fn, exito) {
    try {
      const r = await fn();
      if (exito) toast(exito);
      return { ok: true, r };
    } catch (e) {
      const msg = e instanceof window.ErrorNegocio ? e.message : 'Ocurrió un error inesperado. Intente de nuevo.';
      if (!(e instanceof window.ErrorNegocio)) console.error(e);
      toast(msg, true);
      return { ok: false, error: e, msg };
    }
  }
  function abrirModal(html) { $modal.innerHTML = `<div class="fondo-modal"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`; }
  function cerrarModal() { $modal.innerHTML = ''; }
  $modal.addEventListener('click', (ev) => { if (ev.target.classList.contains('fondo-modal')) cerrarModal(); });

  // ---------- navegación ----------
  const MENUS = {
    estudiante: [['buscar', 'Buscar asesoría'], ['citas', 'Mis citas'], ['avisos', 'Notificaciones']],
    asesor: [['disponibilidad', 'Mi disponibilidad'], ['agenda', 'Mi agenda'], ['avisos', 'Notificaciones']],
    coordinacion: [['reporte', 'Reporte de demanda'], ['todas', 'Citas'], ['correos', 'Bandeja de correos'], ['bitacora', 'Bitácora']],
  };

  function marco(contenido) {
    const u = E.usuario;
    const pendientes = u.rol !== 'coordinacion' ? E.svc.notificacionesDe(u).filter((n) => n.enviada_en >= fmt(new Date(Date.now() - 86400000))).length : 0;
    const menu = MENUS[u.rol].map(([v, t]) =>
      `<button data-vista="${v}" class="${E.vista === v ? 'activa' : ''}">${t}${v === 'avisos' && pendientes ? `<span class="contador">${pendientes}</span>` : ''}</button>`).join('');
    const rolTxt = { estudiante: 'Estudiante', asesor: 'Asesor', coordinacion: 'Coordinación' }[u.rol];
    return `
      <header class="barra">
        <div class="marca">UTEG <span>Asesorías</span></div>
        <div class="usuario"><span class="nombre">${esc(u.nombre)}</span><span class="etiqueta-rol">${rolTxt}</span>
          <button id="salir">Cerrar sesión</button></div>
      </header>
      <nav class="pestanas">${menu}</nav>
      <main>${contenido}</main>`;
  }

  function ir(vista) {
    E.vista = vista;
    try { E.svc.procesarPendientes(ahora()); } catch (e) { console.error(e); }
    const vistas = { buscar: vBuscar, citas: vMisCitas, avisos: vAvisos, disponibilidad: vDisponibilidad, agenda: vAgenda, reporte: vReporte, todas: vTodas, correos: vCorreos, bitacora: vBitacora };
    $app.innerHTML = marco(vistas[vista]());
    $app.querySelectorAll('nav.pestanas button').forEach((b) => b.onclick = () => ir(b.dataset.vista));
    document.getElementById('salir').onclick = salir;
    const enlazar = { buscar: eBuscar, citas: eMisCitas, disponibilidad: eDisponibilidad, agenda: eAgenda, reporte: eReporte, todas: eTodas, correos: eCorreos };
    if (enlazar[vista]) enlazar[vista]();
    etiquetarTablas();
  }
  /** Copia el encabezado de cada columna a sus celdas para la vista móvil (RNF-06). */
  function etiquetarTablas() {
    document.querySelectorAll('.tabla-env table').forEach((t) => {
      const ths = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      t.querySelectorAll('tbody tr').forEach((tr) => [...tr.children].forEach((td, i) => td.setAttribute('data-etiqueta', ths[i] || '')));
    });
  }

  // ======================= Acceso (RF-01) =======================
  function vAcceso(msg) {
    const demo = window.Semilla.USUARIOS.filter((u, i) => [0, 1, 4].includes(i));
    $app.innerHTML = `
      <div class="acceso">
        <section class="lado">
          <div>CENTRO UNIVERSITARIO UTEG</div>
          <div class="franja"></div>
          <h1>UTEG Asesorías</h1>
          <p>Reserva, cancela y reprograma tus asesorías académicas sin acudir a coordinación. Recibe confirmación y recordatorio por correo.</p>
        </section>
        <section class="forma">
          <form class="tarjeta" id="f-acceso" novalidate>
            <h2>Iniciar sesión</h2>
            <p class="sub">Use su correo institucional.</p>
            <div class="campo"><label for="correo">Correo institucional</label><input id="correo" type="email" autocomplete="username" placeholder="nombre@uteg.edu.mx" required></div>
            <div class="campo" style="margin-top:.7rem"><label for="pass">Contraseña</label><input id="pass" type="password" autocomplete="current-password" required></div>
            <div id="msg-acceso">${msg ? `<div class="mensaje error">${esc(msg)}</div>` : ''}</div>
            <button class="btn primario" style="width:100%;margin-top:.8rem">Entrar</button>
            <div class="cuentas">Cuentas de demostración (contraseña <b>${esc(window.Semilla.CONTRASENA_DEMO)}</b>):<br>
              ${demo.map((u) => `<button type="button" data-correo="${esc(u.correo)}">${esc(u.correo)}</button>`).join('<br>')}
            </div>
            <p class="cuentas" style="border:0;padding-top:0"><b>Aviso de privacidad (RR-01):</b> UTEG Asesorías solo trata su nombre, correo institucional
              y los datos de sus citas, con la finalidad de gestionar asesorías académicas. No se comparten con terceros.</p>
          </form>
        </section>
      </div>`;
    document.querySelectorAll('.cuentas button').forEach((b) => b.onclick = () => {
      document.getElementById('correo').value = b.dataset.correo;
      document.getElementById('pass').value = window.Semilla.CONTRASENA_DEMO;
    });
    document.getElementById('f-acceso').onsubmit = async (ev) => {
      ev.preventDefault();
      const correo = document.getElementById('correo').value;
      const pass = document.getElementById('pass').value;
      try {
        const u = await E.svc.iniciarSesion(correo, pass, ahora());
        entrar(u);
      } catch (e) {
        const m = e instanceof window.ErrorNegocio ? e.message : 'Error inesperado.';
        document.getElementById('msg-acceso').innerHTML = `<div class="mensaje error">${esc(m)}</div>`;
      }
    };
  }
  function entrar(u) {
    E.usuario = u;
    sessionStorage.setItem(CLAVE_SESION, String(u.id));
    ir(MENUS[u.rol][0][0]);
  }
  function salir() { E.usuario = null; sessionStorage.removeItem(CLAVE_SESION); vAcceso(); }

  // ======================= Estudiante: buscar y reservar (RF-03, RF-04, RF-09) =======================
  function opciones(lista, sel, vacio) {
    return `<option value="">${vacio}</option>` + lista.map((x) => `<option value="${x.id}" ${String(sel) === String(x.id) ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('');
  }
  function vBuscar() {
    const f = E.filtros;
    const materias = E.repo.materias();
    const asesores = E.repo.usuariosPorRol('asesor');
    let res = [], err = '';
    try { res = E.svc.consultarDisponibilidad({ ...f, limite: LIMITE_RESULTADOS }, ahora()); } catch (e) { err = e.message; }
    let ocup = [];
    if (f.verOcupados) { try { ocup = E.svc.consultarDisponibilidad({ ...f, ocupados: true, limite: 30 }, ahora()); } catch (e) { /* ya mostrado */ } }
    const filas = res.map((b) => `
      <tr><td><b>${fechaLarga(b.fecha)}</b></td><td>${b.hora_inicio}–${b.hora_fin}</td><td>${esc(b.asesor)}</td>
        <td><span class="modalidad">${esc(b.modalidad)}</span></td><td>${esc(b.materias)}</td>
        <td class="acciones"><button class="btn primario chico" data-reservar="${b.id}">Reservar</button></td></tr>`).join('');
    const filasOc = ocup.map((b) => `
      <tr><td>${fechaLarga(b.fecha)}</td><td>${b.hora_inicio}–${b.hora_fin}</td><td>${esc(b.asesor)}</td><td>${estado('Ocupado')}</td>
        <td class="acciones"><button class="btn secundario chico" data-espera="${b.id}">Unirme a lista de espera</button></td></tr>`).join('');
    return `
      <div class="tarjeta">
        <h2>Buscar asesoría</h2>
        <p class="sub">Filtre por materia, asesor, fecha y modalidad. Solo se muestran horarios libres y futuros.</p>
        <form id="f-buscar" class="fila">
          <div class="campo"><label>Materia</label><select name="materiaId">${opciones(materias, f.materiaId, 'Todas')}</select></div>
          <div class="campo"><label>Asesor</label><select name="asesorId">${opciones(asesores, f.asesorId, 'Todos')}</select></div>
          <div class="campo"><label>Fecha</label><input type="date" name="fecha" value="${esc(f.fecha || '')}" min="${fmtFecha(ahora())}"></div>
          <div class="campo"><label>Modalidad</label><select name="modalidad">
            <option value="">Todas</option>${['Presencial', 'En línea'].map((m) => `<option ${f.modalidad === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
          <div><button class="btn">Buscar</button> <button type="button" class="btn secundario" id="limpiar">Limpiar</button></div>
        </form>
        <label style="display:inline-flex;gap:.4rem;align-items:center;margin-top:.8rem;font-size:.9rem;color:var(--gris)">
          <input type="checkbox" id="ver-ocupados" style="width:auto" ${f.verOcupados ? 'checked' : ''}> Mostrar también horarios ocupados (lista de espera)</label>
      </div>
      ${err ? `<div class="mensaje error">${esc(err)}</div>` : ''}
      <div class="tarjeta">
        <h3>${res.length >= LIMITE_RESULTADOS ? `Mostrando los primeros ${LIMITE_RESULTADOS} horarios disponibles` : `${res.length} horario(s) disponible(s)`}</h3>
        ${res.length >= LIMITE_RESULTADOS ? '<p class="sub">Hay más horarios. Use los filtros de materia, asesor o fecha para acotar la búsqueda.</p>' : ''}
        <div class="tabla-env"><table>
          <thead><tr><th>Fecha</th><th>Hora</th><th>Asesor</th><th>Modalidad</th><th>Materias</th><th></th></tr></thead>
          <tbody>${filas || '<tr><td colspan="6" class="vacio">No hay horarios libres con esos filtros. Pruebe otra fecha o active la lista de espera.</td></tr>'}</tbody>
        </table></div>
      </div>
      ${f.verOcupados ? `<div class="tarjeta"><h3>Horarios ocupados</h3><div class="tabla-env"><table>
          <thead><tr><th>Fecha</th><th>Hora</th><th>Asesor</th><th>Estado</th><th></th></tr></thead>
          <tbody>${filasOc || '<tr><td colspan="5" class="vacio">Sin horarios ocupados para esos filtros.</td></tr>'}</tbody></table></div></div>` : ''}`;
  }
  function eBuscar() {
    const form = document.getElementById('f-buscar');
    form.onsubmit = (ev) => {
      ev.preventDefault();
      const d = Object.fromEntries(new FormData(form));
      E.filtros = { ...d, verOcupados: E.filtros.verOcupados };
      ir('buscar');
    };
    document.getElementById('limpiar').onclick = () => { E.filtros = {}; ir('buscar'); };
    document.getElementById('ver-ocupados').onchange = (ev) => { E.filtros.verOcupados = ev.target.checked; ir('buscar'); };
    $app.querySelectorAll('[data-reservar]').forEach((b) => b.onclick = () => modalReservar(Number(b.dataset.reservar)));
    $app.querySelectorAll('[data-espera]').forEach((b) => b.onclick = () => modalEspera(Number(b.dataset.espera)));
  }
  function resumenBloque(b) {
    const asesor = E.repo.usuarioPorId(b.asesor_id);
    return `<div class="resumen"><b>${fechaLarga(b.fecha)}</b>, ${b.hora_inicio}–${b.hora_fin}<br>${esc(asesor.nombre)} · ${esc(b.modalidad)}</div>`;
  }
  function modalReservar(bloqueId) {
    const b = E.repo.bloquePorId(bloqueId);
    const mats = E.repo.materiasDeAsesor(b.asesor_id);
    const pre = E.filtros.materiaId && mats.some((m) => String(m.id) === String(E.filtros.materiaId)) ? E.filtros.materiaId : (mats.length === 1 ? mats[0].id : '');
    abrirModal(`
      <h2>Confirmar reserva</h2>${resumenBloque(b)}
      <form id="f-reservar">
        <div class="campo"><label>Materia</label><select name="materiaId" required>${opciones(mats, pre, 'Seleccione…')}</select></div>
        <div class="campo" style="margin-top:.7rem"><label>Motivo de la asesoría</label>
          <textarea name="motivo" maxlength="300" placeholder="Ej.: dudas sobre normalización de tablas" required></textarea></div>
        <div id="msg-reserva"></div>
        <div class="pie"><button type="button" class="btn secundario" id="cancelar-m">Cancelar</button><button class="btn primario">Confirmar reserva</button></div>
      </form>`);
    document.getElementById('cancelar-m').onclick = cerrarModal;
    document.getElementById('f-reservar').onsubmit = async (ev) => {
      ev.preventDefault();
      const d = Object.fromEntries(new FormData(ev.target));
      const r = await intentar(() => E.svc.reservarCita(E.usuario, { bloqueId, materiaId: d.materiaId, motivo: d.motivo }, ahora()),
        'Cita confirmada. Le enviamos la confirmación por correo.');
      if (r.ok) { cerrarModal(); ir('citas'); return; }
      const extra = r.error.codigo === 'HORARIO_OCUPADO' ? ` <button type="button" class="btn secundario chico" id="a-espera">Unirme a la lista de espera</button>` : '';
      document.getElementById('msg-reserva').innerHTML = `<div class="mensaje error">${esc(r.msg)}${extra}</div>`;
      const ae = document.getElementById('a-espera');
      if (ae) ae.onclick = () => modalEspera(bloqueId, d.materiaId);
    };
  }
  function modalEspera(bloqueId, materiaPre) {
    const b = E.repo.bloquePorId(bloqueId);
    const mats = E.repo.materiasDeAsesor(b.asesor_id);
    abrirModal(`
      <h2>Lista de espera</h2>${resumenBloque(b)}
      <p class="sub">Si el horario se libera, le avisaremos y tendrá ${window.Reglas.HORAS_RESERVA_ESPERA} h para confirmarlo.</p>
      <form id="f-espera"><div class="campo"><label>Materia</label><select name="materiaId" required>${opciones(mats, materiaPre || (mats[0] && mats[0].id), 'Seleccione…')}</select></div>
      <div class="pie"><button type="button" class="btn secundario" id="cancelar-m">Cancelar</button><button class="btn">Unirme</button></div></form>`);
    document.getElementById('cancelar-m').onclick = cerrarModal;
    document.getElementById('f-espera').onsubmit = async (ev) => {
      ev.preventDefault();
      const d = Object.fromEntries(new FormData(ev.target));
      const r = await intentar(() => E.svc.unirseListaEspera(E.usuario, { bloqueId, materiaId: d.materiaId }, ahora()), 'Se unió a la lista de espera.');
      if (r.ok) { cerrarModal(); ir('citas'); }
    };
  }

  // ======================= Estudiante: mis citas (RF-05, RF-08) =======================
  function vMisCitas() {
    const ya = fmt(ahora());
    const citas = E.svc.historial(E.usuario);
    const proximas = citas.filter((c) => c.estado === 'Confirmada' && `${c.fecha} ${c.hora_inicio}` > ya);
    const pasadas = citas.filter((c) => !proximas.includes(c)).reverse();
    const esperas = E.svc.esperasDe(E.usuario).filter((e) => ['Esperando', 'Notificado'].includes(e.estado));
    const filaProx = (c) => `<tr><td><b>${fechaLarga(c.fecha)}</b><br>${c.hora_inicio}–${c.hora_fin}</td><td>${esc(c.materia)}</td><td>${esc(c.asesor)}<br><span class="modalidad">${esc(c.modalidad)}</span></td>
      <td>${esc(c.motivo)}</td><td>${estado(c.estado)}</td>
      <td class="acciones"><button class="btn secundario chico" data-reprog="${c.id}">Reprogramar</button><button class="btn peligro chico" data-cancelar="${c.id}">Cancelar</button></td></tr>`;
    const filaPas = (c) => `<tr><td>${fechaLarga(c.fecha)} ${c.hora_inicio}</td><td>${esc(c.materia)}</td><td>${esc(c.asesor)}</td><td>${estado(c.estado)}</td><td>${esc(c.nota || '')}</td></tr>`;
    return `
      <div class="tarjeta"><h2>Próximas citas</h2>
        <p class="sub">Puede cancelar o reprogramar con al menos ${window.Reglas.HORAS_ANTICIPACION_CAMBIO} h de anticipación.</p>
        <div class="tabla-env"><table><thead><tr><th>Fecha</th><th>Materia</th><th>Asesor</th><th>Motivo</th><th>Estado</th><th></th></tr></thead>
        <tbody>${proximas.map(filaProx).join('') || '<tr><td colspan="6" class="vacio">No tiene citas próximas. Reserve una en «Buscar asesoría».</td></tr>'}</tbody></table></div></div>
      ${esperas.length ? `<div class="tarjeta"><h3>Listas de espera</h3><table><thead><tr><th>Horario</th><th>Asesor</th><th>Materia</th><th>Estado</th></tr></thead><tbody>
        ${esperas.map((e) => `<tr><td>${fechaLarga(e.fecha)} ${e.hora_inicio}</td><td>${esc(e.asesor)}</td><td>${esc(e.materia)}</td><td>${esc(e.estado)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="tarjeta"><h3>Historial</h3>
        <div class="tabla-env"><table><thead><tr><th>Fecha</th><th>Materia</th><th>Asesor</th><th>Estado</th><th>Nota del asesor</th></tr></thead>
        <tbody>${pasadas.map(filaPas).join('') || '<tr><td colspan="5" class="vacio">Sin historial.</td></tr>'}</tbody></table></div></div>`;
  }
  function eMisCitas() {
    $app.querySelectorAll('[data-cancelar]').forEach((b) => b.onclick = () => confirmarCancelar(Number(b.dataset.cancelar), 'citas'));
    $app.querySelectorAll('[data-reprog]').forEach((b) => b.onclick = () => modalReprogramar(Number(b.dataset.reprog)));
  }
  function confirmarCancelar(citaId, volver) {
    const c = E.repo.citaDetalle(citaId);
    abrirModal(`<h2>¿Cancelar la cita?</h2>
      <div class="resumen"><b>${esc(c.materia)}</b> · ${fechaLarga(c.fecha)} ${c.hora_inicio}<br>${esc(c.asesor)} · ${esc(c.estudiante)}</div>
      <p class="sub">El horario quedará libre y se notificará por correo a ambas partes.</p>
      <div class="pie"><button class="btn secundario" id="no">No, conservar</button><button class="btn peligro" id="si">Sí, cancelar</button></div>`);
    document.getElementById('no').onclick = cerrarModal;
    document.getElementById('si').onclick = async () => {
      const r = await intentar(() => E.svc.cancelarCita(E.usuario, citaId, ahora()), 'Cita cancelada y horario liberado.');
      cerrarModal();
      ir(volver);
      if (!r.ok) toast(r.msg, true);
    };
  }
  function modalReprogramar(citaId) {
    const c = E.repo.citaDetalle(citaId);
    const libres = E.svc.consultarDisponibilidad({ materiaId: c.materia_id, limite: 40 }, ahora());
    abrirModal(`<h2>Reprogramar cita</h2>
      <div class="resumen">Actual: <b>${esc(c.materia)}</b> · ${fechaLarga(c.fecha)} ${c.hora_inicio} · ${esc(c.asesor)}</div>
      <form id="f-reprog"><div class="campo"><label>Nuevo horario (${esc(c.materia)})</label><select name="bloque" required>
        <option value="">Seleccione…</option>${libres.map((b) => `<option value="${b.id}">${fechaLarga(b.fecha)} ${b.hora_inicio} · ${esc(b.asesor)} · ${esc(b.modalidad)}</option>`).join('')}
      </select></div>
      <div class="pie"><button type="button" class="btn secundario" id="cancelar-m">Cancelar</button><button class="btn primario">Reprogramar</button></div></form>`);
    document.getElementById('cancelar-m').onclick = cerrarModal;
    document.getElementById('f-reprog').onsubmit = async (ev) => {
      ev.preventDefault();
      const nb = Number(new FormData(ev.target).get('bloque'));
      const r = await intentar(() => E.svc.reprogramarCita(E.usuario, citaId, nb, ahora()), 'Cita reprogramada. Le enviamos el aviso por correo.');
      cerrarModal(); ir('citas');
      if (!r.ok) toast(r.msg, true);
    };
  }

  // ======================= Notificaciones (RF-06) =======================
  function vAvisos() {
    const ns = E.svc.notificacionesDe(E.usuario);
    return `<div class="tarjeta"><h2>Notificaciones</h2><p class="sub">Copia de los correos enviados a ${esc(E.usuario.correo)} (correo simulado en el prototipo).</p></div>
      ${ns.map((n) => `<div class="aviso ${esc(n.tipo)}"><b>${esc(n.asunto)}</b> <span class="meta">· ${esc(n.tipo)} · ${esc(n.enviada_en)}</span><div>${esc(n.cuerpo)}</div></div>`).join('') || '<div class="tarjeta vacio">Sin notificaciones.</div>'}`;
  }

  // ======================= Asesor: disponibilidad (RF-02) =======================
  function vDisponibilidad() {
    const hoy = fmtFecha(ahora());
    const bloques = E.repo.bloquesDeAsesor(E.usuario.id, hoy).filter((b) => `${b.fecha} ${b.hora_inicio}` > fmt(ahora()));
    const mats = E.repo.materiasDeAsesor(E.usuario.id).map((m) => m.nombre).join(', ');
    const horas = [];
    for (let h = 7; h < 22; h++) for (const m of ['00', '30']) horas.push(`${String(h).padStart(2, '0')}:${m}`);
    return `
      <div class="tarjeta"><h2>Publicar disponibilidad</h2>
        <p class="sub">Bloques de ${window.Reglas.DURACION_BLOQUE_MIN} min entre ${window.Reglas.HORA_APERTURA} y ${window.Reglas.HORA_CIERRE} h. Materias que imparte: <b>${esc(mats)}</b>.</p>
        <form id="f-bloque" class="fila">
          <div class="campo"><label>Fecha</label><input type="date" name="fecha" min="${hoy}" required></div>
          <div class="campo"><label>Hora de inicio</label><select name="hora_inicio">${horas.map((h) => `<option>${h}</option>`).join('')}</select></div>
          <div class="campo"><label>Modalidad</label><select name="modalidad"><option>Presencial</option><option>En línea</option></select></div>
          <div><button class="btn primario">Publicar bloque</button></div>
        </form>
        <div id="msg-bloque"></div>
      </div>
      <div class="tarjeta"><h3>Mis próximos bloques (${bloques.length})</h3>
        <div class="tabla-env"><table><thead><tr><th>Fecha</th><th>Hora</th><th>Modalidad</th><th>Estado</th><th></th></tr></thead><tbody>
        ${bloques.map((b) => `<tr><td>${fechaLarga(b.fecha)}</td><td>${b.hora_inicio}–${b.hora_fin}</td><td>${esc(b.modalidad)}</td>
          <td>${b.cita_id ? `${estado('Ocupado')} ${esc(b.estudiante)}` : estado('Libre')}</td>
          <td class="acciones">${b.cita_id ? '' : `<button class="btn peligro chico" data-retirar="${b.id}">Retirar</button>`}</td></tr>`).join('') || '<tr><td colspan="5" class="vacio">No tiene bloques publicados.</td></tr>'}
        </tbody></table></div></div>`;
  }
  function eDisponibilidad() {
    document.getElementById('f-bloque').onsubmit = async (ev) => {
      ev.preventDefault();
      const d = Object.fromEntries(new FormData(ev.target));
      const r = await intentar(() => E.svc.registrarDisponibilidad(E.usuario, d, ahora()), 'Bloque publicado como disponible.');
      if (r.ok) ir('disponibilidad');
      else document.getElementById('msg-bloque').innerHTML = `<div class="mensaje error">${esc(r.msg)}</div>`;
    };
    $app.querySelectorAll('[data-retirar]').forEach((b) => b.onclick = async () => {
      const r = await intentar(() => E.svc.retirarBloque(E.usuario, Number(b.dataset.retirar), ahora()), 'Bloque retirado.');
      if (r.ok) ir('disponibilidad');
    });
  }

  // ======================= Asesor: agenda y asistencia (RF-07) =======================
  function vAgenda() {
    const ya = fmt(ahora());
    const citas = E.svc.agendaAsesor(E.usuario);
    const porCerrar = citas.filter((c) => c.estado === 'Confirmada' && `${c.fecha} ${c.hora_inicio}` <= ya);
    const futuras = citas.filter((c) => c.estado === 'Confirmada' && `${c.fecha} ${c.hora_inicio}` > ya).reverse();
    const cerradas = citas.filter((c) => c.estado !== 'Confirmada').slice(0, 25);
    return `
      <div class="tarjeta"><h2>Pendientes de registrar asistencia (${porCerrar.length})</h2>
        <div class="tabla-env"><table><thead><tr><th>Fecha</th><th>Estudiante</th><th>Materia</th><th>Motivo</th><th></th></tr></thead><tbody>
        ${porCerrar.map((c) => `<tr><td>${fechaLarga(c.fecha)} ${c.hora_inicio}</td><td>${esc(c.estudiante)}</td><td>${esc(c.materia)}</td><td>${esc(c.motivo)}</td>
          <td class="acciones"><button class="btn verde chico" data-asist="${c.id}" data-estado="Realizada">Realizada</button><button class="btn peligro chico" data-asist="${c.id}" data-estado="No asistió">No asistió</button></td></tr>`).join('') || '<tr><td colspan="5" class="vacio">No hay citas por cerrar.</td></tr>'}
        </tbody></table></div></div>
      <div class="tarjeta"><h3>Próximas citas (${futuras.length})</h3>
        <div class="tabla-env"><table><thead><tr><th>Fecha</th><th>Estudiante</th><th>Materia</th><th>Modalidad</th><th></th></tr></thead><tbody>
        ${futuras.map((c) => `<tr><td><b>${fechaLarga(c.fecha)}</b> ${c.hora_inicio}</td><td>${esc(c.estudiante)}</td><td>${esc(c.materia)}</td><td>${esc(c.modalidad)}</td>
          <td class="acciones"><button class="btn peligro chico" data-cancelar="${c.id}">Cancelar</button></td></tr>`).join('') || '<tr><td colspan="5" class="vacio">Sin citas próximas.</td></tr>'}
        </tbody></table></div></div>
      <div class="tarjeta"><h3>Citas cerradas recientes</h3>
        <div class="tabla-env"><table><thead><tr><th>Fecha</th><th>Estudiante</th><th>Materia</th><th>Estado</th><th>Nota</th></tr></thead><tbody>
        ${cerradas.map((c) => `<tr><td>${fechaLarga(c.fecha)} ${c.hora_inicio}</td><td>${esc(c.estudiante)}</td><td>${esc(c.materia)}</td><td>${estado(c.estado)}</td><td>${esc(c.nota || '')}</td></tr>`).join('')}
        </tbody></table></div></div>`;
  }
  function eAgenda() {
    $app.querySelectorAll('[data-cancelar]').forEach((b) => b.onclick = () => confirmarCancelar(Number(b.dataset.cancelar), 'agenda'));
    $app.querySelectorAll('[data-asist]').forEach((b) => b.onclick = () => {
      const id = Number(b.dataset.asist), est = b.dataset.estado;
      abrirModal(`<h2>Registrar: ${esc(est)}</h2><form id="f-asist"><div class="campo"><label>Nota breve (opcional)</label>
        <textarea name="nota" maxlength="300" placeholder="Temas vistos, acuerdos…"></textarea></div>
        <div class="pie"><button type="button" class="btn secundario" id="cancelar-m">Cancelar</button><button class="btn">Guardar</button></div></form>`);
      document.getElementById('cancelar-m').onclick = cerrarModal;
      document.getElementById('f-asist').onsubmit = async (ev) => {
        ev.preventDefault();
        const nota = new FormData(ev.target).get('nota');
        const r = await intentar(() => E.svc.registrarAsistencia(E.usuario, id, est, nota, ahora()), 'Asistencia registrada.');
        if (r.ok) { cerrarModal(); ir('agenda'); }
      };
    });
  }

  // ======================= Coordinación: reporte de demanda (RF-10) =======================
  function vReporte() {
    const hoy = ahora();
    const f = E.filtros.reporte || { desde: fmtFecha(new Date(hoy.getTime() - 30 * 86400000)), hasta: fmtFecha(new Date(hoy.getTime() + 14 * 86400000)) };
    let rep, err = '';
    try { rep = E.svc.reporteDemanda(E.usuario, f.desde, f.hasta); } catch (e) { err = e.message; rep = { total: 0, porMateria: [], porAsesor: [] }; }
    const suma = (k) => rep.porMateria.reduce((s, r) => s + (r[k] || 0), 0);
    const realizadas = suma('realizadas'), noAsist = suma('no_asistio');
    const asistencia = realizadas + noAsist ? Math.round(100 * realizadas / (realizadas + noAsist)) : 0;
    const max = Math.max(1, ...rep.porMateria.map((r) => r.total), ...rep.porAsesor.map((r) => r.total));
    const tabla = (filas, titulo) => `<div class="tarjeta"><h3>${titulo}</h3><div class="tabla-env"><table>
      <thead><tr><th>${titulo.includes('materia') ? 'Materia' : 'Asesor'}</th><th>Total</th><th style="width:30%"></th><th>Confirmadas</th><th>Realizadas</th><th>No asistió</th><th>Canceladas</th></tr></thead><tbody>
      ${filas.map((r) => `<tr><td><b>${esc(r.nombre)}</b></td><td>${r.total}</td><td><div class="barra-h"><div style="width:${(100 * r.total / max).toFixed(0)}%"></div></div></td>
        <td>${r.confirmadas}</td><td>${r.realizadas}</td><td>${r.no_asistio}</td><td>${r.canceladas}</td></tr>`).join('') || '<tr><td colspan="7" class="vacio">Sin citas en el periodo.</td></tr>'}
      </tbody></table></div></div>`;
    return `
      <div class="tarjeta"><h2>Reporte de demanda</h2><p class="sub">Citas por materia y asesor en el periodo seleccionado.</p>
        <form id="f-reporte" class="fila">
          <div class="campo"><label>Desde</label><input type="date" name="desde" value="${esc(f.desde)}"></div>
          <div class="campo"><label>Hasta</label><input type="date" name="hasta" value="${esc(f.hasta)}"></div>
          <div><button class="btn">Generar</button></div></form></div>
      ${err ? `<div class="mensaje error">${esc(err)}</div>` : ''}
      <div class="metricas">
        <div class="metrica"><div class="valor">${rep.total}</div><div class="nombre">Citas en el periodo</div></div>
        <div class="metrica"><div class="valor">${suma('confirmadas')}</div><div class="nombre">Confirmadas (próximas)</div></div>
        <div class="metrica"><div class="valor">${realizadas}</div><div class="nombre">Realizadas</div></div>
        <div class="metrica"><div class="valor">${asistencia}%</div><div class="nombre">Tasa de asistencia</div></div>
      </div>
      ${tabla(rep.porMateria, 'Demanda por materia')}
      ${tabla(rep.porAsesor, 'Demanda por asesor')}`;
  }
  function eReporte() {
    document.getElementById('f-reporte').onsubmit = (ev) => {
      ev.preventDefault();
      E.filtros.reporte = Object.fromEntries(new FormData(ev.target));
      ir('reporte');
    };
  }
  function vTodas() {
    const sel = E.filtros.estado || '';
    const citas = E.repo.todasLasCitas().filter((c) => !sel || c.estado === sel).slice(0, 150);
    return `<div class="tarjeta"><h2>Citas</h2><form class="fila" id="f-estado"><div class="campo" style="max-width:260px"><label>Estado</label>
      <select name="estado"><option value="">Todos</option>${['Confirmada', 'Realizada', 'No asistió', 'Cancelada'].map((s) => `<option ${s === sel ? 'selected' : ''}>${s}</option>`).join('')}</select></div></form></div>
      <div class="tarjeta"><div class="tabla-env"><table><thead><tr><th>#</th><th>Fecha</th><th>Estudiante</th><th>Asesor</th><th>Materia</th><th>Estado</th></tr></thead><tbody>
      ${citas.map((c) => `<tr><td>${c.id}</td><td>${fechaLarga(c.fecha)} ${c.hora_inicio}</td><td>${esc(c.estudiante)}</td><td>${esc(c.asesor)}</td><td>${esc(c.materia)}</td><td>${estado(c.estado)}</td></tr>`).join('')}
      </tbody></table></div></div>`;
  }
  function eTodas() { document.querySelector('#f-estado select').onchange = (ev) => { E.filtros.estado = ev.target.value; ir('todas'); }; }
  function vCorreos() {
    const ns = E.repo.todasLasNotificaciones().slice(0, 150);
    const pend = ns.filter((n) => !n.enviada_en).length;
    return `<div class="tarjeta"><h2>Bandeja de correos salientes</h2>
      <p class="sub">El prototipo simula el servicio SMTP: cada correo queda registrado. Los recordatorios esperan en cola hasta 24 h antes de la cita.</p>
      <button class="btn" id="procesar">Procesar cola ahora</button> <span class="sub">${pend} pendiente(s) en cola</span>
      <button class="btn peligro chico" id="reiniciar" style="float:right">Reiniciar datos de demostración</button></div>
      <div class="tarjeta"><div class="tabla-env"><table><thead><tr><th>Para</th><th>Tipo</th><th>Asunto</th><th>Programado</th><th>Estado</th></tr></thead><tbody>
      ${ns.map((n) => `<tr><td>${esc(n.destinatario)}<br><span class="modalidad">${esc(n.correo)}</span></td><td>${esc(n.tipo)}</td><td>${esc(n.cuerpo)}</td><td>${esc(n.programada_para)}</td>
        <td>${n.enviada_en ? estado('Enviado') : estado('Pendiente')}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  function eCorreos() {
    document.getElementById('procesar').onclick = () => { const n = E.svc.procesarPendientes(ahora()); toast(`${n} correo(s) enviados.`); ir('correos'); };
    document.getElementById('reiniciar').onclick = async () => {
      if (!confirm('¿Borrar todos los datos y recargar la demostración?')) return;
      window.Datos.borrarPersistente(); sessionStorage.removeItem(CLAVE_SESION); location.reload();
    };
  }
  function vBitacora() {
    return `<div class="tarjeta"><h2>Bitácora de auditoría</h2><p class="sub">Últimas 100 acciones relevantes registradas por el sistema.</p>
      <div class="tabla-env"><table><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>
      ${E.repo.bitacora(100).map((b) => `<tr><td>${esc(b.fecha)}</td><td>${esc(b.nombre || 'Sistema')}</td><td><code>${esc(b.accion)}</code></td><td>${esc(b.detalle || '')}</td></tr>`).join('')}
      </tbody></table></div></div>`;
  }

  // ======================= Arranque =======================
  async function iniciar() {
    try {
      const { repo, nueva } = await window.Datos.abrirPersistente();
      E.repo = repo;
      E.svc = new window.Servicios(repo);
      if (nueva) await window.Semilla.cargar(repo, ahora());
    } catch (e) {
      console.error(e);
      $app.innerHTML = `<div class="mensaje error" style="margin:2rem">No se pudo iniciar UTEG Asesorías: ${esc(e.message || String(e))}</div>`;
      return;
    }
    const q = new URLSearchParams(location.search);
    if (MODO_DEMO_CAPTURAS && q.get('demo')) {
      const u = E.repo.usuarioPorCorreo(q.get('demo'));
      if (u) {
        E.usuario = { id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol };
        if (q.get('materia')) E.filtros.materiaId = q.get('materia');
        ir(q.get('vista') || MENUS[u.rol][0][0]);
        if (q.get('reservar')) { const b = E.svc.consultarDisponibilidad({ materiaId: E.filtros.materiaId }, ahora())[0]; if (b) modalReservar(b.id); }
        return;
      }
    }
    const sid = Number(sessionStorage.getItem(CLAVE_SESION));
    const u = sid && E.repo.usuarioPorId(sid);
    if (u) entrar({ id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol });
    else vAcceso();
    setInterval(() => { try { E.svc.procesarPendientes(ahora()); } catch (e) { /* sin efecto en la vista */ } }, 60000);
  }
  iniciar();
})();
