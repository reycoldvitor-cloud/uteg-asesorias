/*
 * UTEG Asesorías — Pruebas automatizadas de reglas de negocio e integración con SQLite.
 * Cada caso usa una base NUEVA en memoria y un reloj fijo (lunes 11-ene-2027 09:00),
 * por lo que los resultados son repetibles.
 */
(function () {
  'use strict';
  const { fmt, parse, sumarMin } = window.Fechas;
  const AHORA = new Date(2027, 0, 11, 9, 0); // lunes
  const PASS = 'Prueba123!';
  const casos = [];
  const caso = (id, req, nivel, nombre, fn) => casos.push({ id, req, nivel, nombre, fn });

  // ---------- aserciones ----------
  class FalloPrueba extends Error {}
  function igual(real, esperado, msg) {
    if (JSON.stringify(real) !== JSON.stringify(esperado)) throw new FalloPrueba(`${msg}: se esperaba ${JSON.stringify(esperado)} y se obtuvo ${JSON.stringify(real)}`);
  }
  function cierto(v, msg) { if (!v) throw new FalloPrueba(msg); }
  async function lanza(fn, codigo, msg) {
    try { await fn(); } catch (e) {
      if (e instanceof window.ErrorNegocio && e.codigo === codigo) return e;
      throw new FalloPrueba(`${msg}: se esperaba el error ${codigo} y ocurrió ${e.codigo || e.message}`);
    }
    throw new FalloPrueba(`${msg}: se esperaba el error ${codigo} y la operación se permitió`);
  }

  // ---------- datos de prueba (fixture) ----------
  async function preparar() {
    const repo = await window.Datos.abrirEnMemoria();
    const svc = new window.Servicios(repo);
    const sal = 'salprueba', hash = await window.Seguridad.hashContrasena(PASS, sal);
    const U = {};
    const mk = (clave, nombre, rol) => {
      const correo = `${clave}@uteg.edu.mx`;
      const id = repo.crearUsuario({ nombre, correo, rol, hash, sal });
      U[clave] = { id, nombre, correo, rol };
    };
    mk('coord', 'Coordinación', 'coordinacion');
    mk('a1', 'Asesor Uno', 'asesor'); mk('a2', 'Asesor Dos', 'asesor'); mk('a3', 'Asesor Sin Materias', 'asesor');
    mk('e1', 'Estudiante Uno', 'estudiante'); mk('e2', 'Estudiante Dos', 'estudiante'); mk('e3', 'Estudiante Tres', 'estudiante');
    const M = { calc: repo.crearMateria('Cálculo'), prog: repo.crearMateria('Programación'), bd: repo.crearMateria('Bases de datos') };
    repo.asignarMateria(U.a1.id, M.calc); repo.asignarMateria(U.a1.id, M.bd); repo.asignarMateria(U.a2.id, M.prog);
    // Bloques estándar: martes 12-ene (a1 10:00 presencial, a1 11:00 en línea, a2 10:00 en línea) y miércoles 13-ene a2 16:00
    const B = {
      a1_mar10: svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-12', hora_inicio: '10:00', modalidad: 'Presencial' }, AHORA),
      a1_mar11: svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-12', hora_inicio: '11:00', modalidad: 'En línea' }, AHORA),
      a2_mar10: svc.registrarDisponibilidad(U.a2, { fecha: '2027-01-12', hora_inicio: '10:00', modalidad: 'En línea' }, AHORA),
      a2_mie16: svc.registrarDisponibilidad(U.a2, { fecha: '2027-01-13', hora_inicio: '16:00', modalidad: 'Presencial' }, AHORA),
      a1_hoy15: svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-11', hora_inicio: '15:00', modalidad: 'Presencial' }, AHORA),
    };
    return { repo, svc, U, M, B };
  }
  const horas = (h) => sumarMin(AHORA, h * 60);

  // ======================= RF-01 / RNF-03 =======================
  caso('CP-01', 'RF-01', 'Unitaria', 'Credenciales válidas abren la sesión con el rol correcto', async () => {
    const { svc, U } = await preparar();
    const s = await svc.iniciarSesion(U.a1.correo, PASS, AHORA);
    igual(s.rol, 'asesor', 'Rol de la sesión');
    const s2 = await svc.iniciarSesion('  E1@UTEG.EDU.MX ', PASS, AHORA);
    igual(s2.rol, 'estudiante', 'Correo con mayúsculas y espacios');
  });
  caso('CP-01b', 'RF-01', 'Unitaria', 'Contraseña incorrecta se rechaza con mensaje genérico', async () => {
    const { svc, U } = await preparar();
    const e = await lanza(() => svc.iniciarSesion(U.e1.correo, 'mala', AHORA), 'CREDENCIALES', 'Contraseña incorrecta');
    cierto(/incorrectos/.test(e.message) && /4 intento/.test(e.message), 'Mensaje indica intentos restantes');
    await lanza(() => svc.iniciarSesion('noexiste@uteg.edu.mx', PASS, AHORA), 'CREDENCIALES', 'Usuario inexistente (mismo mensaje)');
  });
  caso('CP-01c', 'RF-01', 'Unitaria', 'Cinco intentos fallidos bloquean la cuenta 15 min', async () => {
    const { svc, U } = await preparar();
    for (let i = 0; i < 4; i++) await lanza(() => svc.iniciarSesion(U.e1.correo, 'x', AHORA), 'CREDENCIALES', `Intento ${i + 1}`);
    await lanza(() => svc.iniciarSesion(U.e1.correo, 'x', AHORA), 'CUENTA_BLOQUEADA', 'Quinto intento bloquea');
    await lanza(() => svc.iniciarSesion(U.e1.correo, PASS, sumarMin(AHORA, 14)), 'CUENTA_BLOQUEADA', 'Contraseña correcta durante el bloqueo');
    const s = await svc.iniciarSesion(U.e1.correo, PASS, sumarMin(AHORA, 15));
    igual(s.id, U.e1.id, 'Acceso a los 15 min');
  });
  caso('CP-01d', 'RNF-03', 'Integración', 'Las contraseñas se guardan con hash y sal, nunca en texto plano', async () => {
    const { repo, svc } = await preparar();
    const id = await svc.registrarUsuario({ nombre: 'Nuevo', correo: 'nuevo@uteg.edu.mx', rol: 'estudiante', contrasena: 'Secreta2027' });
    const u = repo.usuarioPorId(id);
    cierto(u.hash.length === 64 && !u.hash.includes('Secreta2027'), 'Hash SHA-256 de 64 caracteres');
    cierto(u.sal && u.sal.length === 32, 'Sal aleatoria de 16 bytes');
    await lanza(() => svc.registrarUsuario({ nombre: 'X', correo: 'x@gmail.com', rol: 'estudiante', contrasena: 'Secreta2027' }), 'CORREO_INVALIDO', 'Correo no institucional');
  });
  caso('CP-12', 'RNF-03', 'Integración', 'Ningún rol accede a funciones de otro rol', async () => {
    const { svc, U, B, M } = await preparar();
    await lanza(() => svc.reporteDemanda(U.e1, '2027-01-01', '2027-01-31'), 'ACCESO_DENEGADO', 'Estudiante pide reporte');
    await lanza(() => svc.reservarCita(U.a1, { bloqueId: B.a2_mar10, materiaId: M.prog, motivo: 'x' }, AHORA), 'ACCESO_DENEGADO', 'Asesor intenta reservar');
    await lanza(() => svc.registrarDisponibilidad(U.e1, { fecha: '2027-01-14', hora_inicio: '10:00', modalidad: 'Presencial' }, AHORA), 'ACCESO_DENEGADO', 'Estudiante publica bloque');
    await lanza(() => svc.historial(U.coord), 'ACCESO_DENEGADO', 'Coordinación usa historial de estudiante');
  });

  // ======================= RF-02 =======================
  caso('CP-02', 'RF-02', 'Unitaria', 'Publicar un bloque válido de 30 min', async () => {
    const { repo, svc, U } = await preparar();
    const id = svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-14', hora_inicio: '09:30', modalidad: 'En línea' }, AHORA);
    const b = repo.bloquePorId(id);
    igual([b.hora_inicio, b.hora_fin, b.modalidad], ['09:30', '10:00', 'En línea'], 'Bloque guardado');
  });
  caso('CP-02b', 'RF-02', 'Unitaria', 'Rechaza bloques traslapados del mismo asesor y permite contiguos', async () => {
    const { svc, U } = await preparar();
    await lanza(() => svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-12', hora_inicio: '10:00', modalidad: 'En línea' }, AHORA), 'TRASLAPE', 'Mismo inicio');
    const id = svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-12', hora_inicio: '10:30', modalidad: 'Presencial' }, AHORA);
    cierto(id > 0, 'Bloque contiguo 10:30 permitido');
    const id2 = svc.registrarDisponibilidad(U.a2, { fecha: '2027-01-12', hora_inicio: '11:00', modalidad: 'Presencial' }, AHORA);
    cierto(id2 > 0, 'Otro asesor puede usar la misma hora');
  });
  caso('CP-02c', 'RF-02', 'Unitaria', 'Rechaza fechas pasadas, horas fuera de horario y datos inválidos', async () => {
    const { svc, U } = await preparar();
    await lanza(() => svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-11', hora_inicio: '08:30', modalidad: 'Presencial' }, AHORA), 'FECHA_PASADA', 'Hora ya pasada');
    await lanza(() => svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-12', hora_inicio: '06:30', modalidad: 'Presencial' }, AHORA), 'FUERA_DE_HORARIO', 'Antes de 07:00');
    await lanza(() => svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-12', hora_inicio: '22:00', modalidad: 'Presencial' }, AHORA), 'FUERA_DE_HORARIO', 'Termina después de 22:00');
    await lanza(() => svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-12', hora_inicio: '10:15', modalidad: 'Presencial' }, AHORA), 'HORA_INVALIDA', 'Inicio no alineado a media hora');
    await lanza(() => svc.registrarDisponibilidad(U.a1, { fecha: '2027-13-40', hora_inicio: '10:00', modalidad: 'Presencial' }, AHORA), 'FECHA_INVALIDA', 'Fecha imposible');
    await lanza(() => svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-12', hora_inicio: '12:00', modalidad: 'Híbrida' }, AHORA), 'MODALIDAD_INVALIDA', 'Modalidad desconocida');
    await lanza(() => svc.registrarDisponibilidad(U.a3, { fecha: '2027-01-12', hora_inicio: '12:00', modalidad: 'Presencial' }, AHORA), 'SIN_MATERIAS', 'Asesor sin materias');
  });

  // ======================= RF-03 =======================
  caso('CP-03', 'RF-03', 'Integración', 'La consulta muestra solo horarios libres y futuros', async () => {
    const { repo, svc, U, B, M } = await preparar();
    svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: 'Derivadas' }, AHORA);
    const tarde = new Date(2027, 0, 11, 15, 30); // el bloque de hoy 15:00 ya pasó
    const ids = svc.consultarDisponibilidad({}, tarde).map((b) => b.id).sort();
    igual(ids, [B.a1_mar11, B.a2_mar10, B.a2_mie16].sort(), 'Bloques libres y futuros');
    cierto(!ids.includes(B.a1_mar10), 'El bloque reservado no aparece');
    cierto(repo.bloquePorId(B.a1_hoy15), 'El bloque pasado existe pero se excluye');
  });
  caso('CP-03b', 'RF-03', 'Integración', 'Los filtros por materia, asesor, fecha y modalidad devuelven solo coincidencias', async () => {
    const { svc, U, B, M } = await preparar();
    const ids = (f) => svc.consultarDisponibilidad(f, AHORA).map((b) => b.id).sort();
    igual(ids({ materiaId: M.prog }), [B.a2_mar10, B.a2_mie16].sort(), 'Filtro materia');
    igual(ids({ asesorId: U.a1.id }), [B.a1_hoy15, B.a1_mar10, B.a1_mar11].sort(), 'Filtro asesor');
    igual(ids({ fecha: '2027-01-13' }), [B.a2_mie16], 'Filtro fecha');
    igual(ids({ modalidad: 'En línea' }), [B.a1_mar11, B.a2_mar10].sort(), 'Filtro modalidad');
    igual(ids({ materiaId: M.calc, modalidad: 'En línea', fecha: '2027-01-12' }), [B.a1_mar11], 'Filtros combinados');
    igual(ids({ materiaId: M.prog, asesorId: U.a1.id }), [], 'Sin coincidencias');
  });

  // ======================= RF-04 =======================
  caso('CP-04', 'RF-04', 'Integración', 'Reserva exitosa: registra la cita y envía confirmación', async () => {
    const { repo, svc, U, B, M } = await preparar();
    const id = svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: 'Límites y derivadas' }, AHORA);
    const c = repo.citaDetalle(id);
    igual([c.estado, c.fecha, c.hora_inicio, c.asesor, c.materia, c.motivo], ['Confirmada', '2027-01-12', '10:00', 'Asesor Uno', 'Cálculo', 'Límites y derivadas'], 'Datos de la cita');
    const conf = repo.todasLasNotificaciones().filter((n) => n.cita_id === id && n.tipo === 'Confirmación');
    igual(conf.map((n) => n.usuario_id).sort(), [U.a1.id, U.e1.id].sort(), 'Confirmación al estudiante y al asesor');
    cierto(conf.every((n) => n.enviada_en === fmt(AHORA)), 'Confirmación inmediata (< 1 min)');
  });
  caso('CP-04b', 'RF-04', 'Integración', 'Horario ocupado: se rechaza la segunda reserva', async () => {
    const { svc, U, B, M } = await preparar();
    svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: 'a' }, AHORA);
    await lanza(() => svc.reservarCita(U.e2, { bloqueId: B.a1_mar10, materiaId: M.bd, motivo: 'b' }, AHORA), 'HORARIO_OCUPADO', 'Segunda reserva');
  });
  caso('CP-04c', 'RF-04', 'Integración', 'El estudiante no puede tener dos citas a la misma hora', async () => {
    const { svc, U, B, M } = await preparar();
    svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: 'a' }, AHORA);
    await lanza(() => svc.reservarCita(U.e1, { bloqueId: B.a2_mar10, materiaId: M.prog, motivo: 'b' }, AHORA), 'CITA_SIMULTANEA', 'Misma hora con otro asesor');
  });
  caso('CP-04d', 'RF-04', 'Unitaria', 'Validaciones de entrada: materia, motivo, horario pasado', async () => {
    const { svc, U, B, M } = await preparar();
    await lanza(() => svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.prog, motivo: 'x' }, AHORA), 'MATERIA_NO_IMPARTIDA', 'Materia que el asesor no imparte');
    await lanza(() => svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: '   ' }, AHORA), 'DATO_REQUERIDO', 'Motivo vacío');
    await lanza(() => svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: 'x'.repeat(301) }, AHORA), 'MOTIVO_LARGO', 'Motivo demasiado largo');
    await lanza(() => svc.reservarCita(U.e1, { bloqueId: B.a1_hoy15, materiaId: M.calc, motivo: 'x' }, new Date(2027, 0, 11, 16)), 'FECHA_PASADA', 'Horario pasado');
    await lanza(() => svc.reservarCita(U.e1, { bloqueId: 9999, materiaId: M.calc, motivo: 'x' }, AHORA), 'NO_ENCONTRADO', 'Bloque inexistente');
  });
  caso('CP-04e', 'RF-04 / OE-1', 'Integración', 'La base de datos impide dos citas confirmadas en el mismo bloque', async () => {
    const { repo, svc, U, B, M } = await preparar();
    svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: 'a' }, AHORA);
    let bloqueado = false;
    try { repo.crearCita({ disponibilidad_id: B.a1_mar10, estudiante_id: U.e2.id, materia_id: M.calc, motivo: 'directo', creada_en: fmt(AHORA) }); }
    catch (e) { bloqueado = /UNIQUE/i.test(e.message); }
    cierto(bloqueado, 'El índice único ux_cita_bloque_confirmada rechaza el INSERT directo');
  });

  // ======================= RF-05 =======================
  caso('CP-05', 'RF-05', 'Integración', 'Cancelar con ≥ 24 h: se permite y se libera el horario', async () => {
    const { repo, svc, U, B, M } = await preparar();
    const id = svc.reservarCita(U.e1, { bloqueId: B.a2_mie16, materiaId: M.prog, motivo: 'a' }, AHORA);
    svc.cancelarCita(U.e1, id, AHORA); // faltan 31 h
    igual(repo.citaDetalle(id).estado, 'Cancelada', 'Estado de la cita');
    cierto(svc.consultarDisponibilidad({}, AHORA).some((b) => b.id === B.a2_mie16), 'El horario vuelve a estar libre');
    igual(repo.recordatoriosDeCita(id).filter((n) => !n.enviada_en).length, 0, 'Recordatorios pendientes anulados');
    cierto(repo.todasLasNotificaciones().some((n) => n.cita_id === id && n.tipo === 'Cancelación' && n.usuario_id === U.a2.id), 'Aviso de cancelación al asesor');
  });
  caso('CP-05b', 'RF-05', 'Unitaria', 'Límite exacto: a 24 h 00 min se permite; a 23 h 59 min se rechaza', async () => {
    const { svc, U, B, M } = await preparar();
    const id1 = svc.reservarCita(U.e1, { bloqueId: B.a2_mie16, materiaId: M.prog, motivo: 'a' }, AHORA);
    const inicio = parse('2027-01-13', '16:00');
    await lanza(() => svc.cancelarCita(U.e1, id1, sumarMin(inicio, -(24 * 60 - 1))), 'FUERA_DE_PLAZO', '23 h 59 min');
    svc.cancelarCita(U.e1, id1, sumarMin(inicio, -24 * 60));
  });
  caso('CP-06', 'RF-05', 'Integración', 'Cancelar con < 24 h: se rechaza y se notifica a coordinación', async () => {
    const { repo, svc, U, B, M } = await preparar();
    const id = svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: 'a' }, AHORA); // faltan 25 h
    const e = await lanza(() => svc.cancelarCita(U.e1, id, horas(2)), 'FUERA_DE_PLAZO', 'Cancelación a 23 h');
    cierto(/24 h/.test(e.message), 'Mensaje claro que menciona la regla de 24 h');
    igual(repo.citaDetalle(id).estado, 'Confirmada', 'La cita sigue confirmada');
    cierto(repo.todasLasNotificaciones().some((n) => n.usuario_id === U.coord.id && n.tipo === 'Alerta'), 'Alerta enviada a coordinación');
  });
  caso('CP-06b', 'RF-05', 'Integración', 'Reprogramar con ≥ 24 h mueve la cita al nuevo horario', async () => {
    const { repo, svc, U, B, M } = await preparar();
    const id = svc.reservarCita(U.e1, { bloqueId: B.a1_mar11, materiaId: M.calc, motivo: 'Integrales' }, AHORA);
    const nb = svc.registrarDisponibilidad(U.a1, { fecha: '2027-01-14', hora_inicio: '12:00', modalidad: 'Presencial' }, AHORA);
    const nueva = svc.reprogramarCita(U.e1, id, nb, AHORA);
    igual(repo.citaDetalle(id).estado, 'Cancelada', 'Cita original cancelada');
    const n = repo.citaDetalle(nueva);
    igual([n.estado, n.fecha, n.hora_inicio, n.motivo], ['Confirmada', '2027-01-14', '12:00', 'Integrales'], 'Nueva cita');
    await lanza(() => svc.cancelarCita(U.e2, nueva, AHORA), 'ACCESO_DENEGADO', 'Otro estudiante no puede cancelarla');
  });

  // ======================= RF-06 =======================
  caso('CP-07', 'RF-06', 'Integración', 'El recordatorio se envía 24 h antes de la cita (no antes)', async () => {
    const { repo, svc, U, B, M } = await preparar();
    const id = svc.reservarCita(U.e1, { bloqueId: B.a2_mie16, materiaId: M.prog, motivo: 'a' }, AHORA);
    const rec = repo.recordatoriosDeCita(id);
    igual(rec.length, 2, 'Un recordatorio para el estudiante y otro para el asesor');
    igual(rec[0].programada_para, '2027-01-12 16:00', 'Programado 24 h antes');
    svc.procesarPendientes(new Date(2027, 0, 12, 15, 59));
    igual(repo.recordatoriosDeCita(id).filter((n) => n.enviada_en).length, 0, 'No sale antes de tiempo');
    svc.procesarPendientes(new Date(2027, 0, 12, 16, 0));
    igual(repo.recordatoriosDeCita(id).filter((n) => n.enviada_en).length, 2, 'Sale al cumplirse las 24 h');
  });

  // ======================= RF-07 =======================
  caso('CP-08', 'RF-07', 'Integración', 'El asesor registra asistencia; el estudiante no puede editarla', async () => {
    const { repo, svc, U, B, M } = await preparar();
    const id = svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: 'a' }, AHORA);
    await lanza(() => svc.registrarAsistencia(U.a1, id, 'Realizada', '', AHORA), 'CITA_FUTURA', 'Antes de que inicie');
    const despues = new Date(2027, 0, 12, 10, 35);
    await lanza(() => svc.registrarAsistencia(U.e1, id, 'Realizada', '', despues), 'ACCESO_DENEGADO', 'Estudiante intenta registrar');
    await lanza(() => svc.registrarAsistencia(U.a2, id, 'Realizada', '', despues), 'ACCESO_DENEGADO', 'Otro asesor');
    svc.registrarAsistencia(U.a1, id, 'Realizada', 'Se revisaron límites', despues);
    const c = repo.citaDetalle(id);
    igual([c.estado, c.nota, c.actualizada_por, c.actualizada_en], ['Realizada', 'Se revisaron límites', U.a1.id, '2027-01-12 10:35'], 'Estado con fecha y autor');
    await lanza(() => svc.registrarAsistencia(U.a1, id, 'No asistió', '', despues), 'ESTADO_INVALIDO', 'No se cierra dos veces');
  });

  // ======================= RF-08 =======================
  caso('CP-09', 'RF-08', 'Integración', 'El historial lista solo las citas propias, ordenadas por fecha', async () => {
    const { svc, U, B, M } = await preparar();
    svc.reservarCita(U.e1, { bloqueId: B.a2_mie16, materiaId: M.prog, motivo: 'a' }, AHORA);
    svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.bd, motivo: 'b' }, AHORA);
    svc.reservarCita(U.e2, { bloqueId: B.a1_mar11, materiaId: M.calc, motivo: 'c' }, AHORA);
    const h = svc.historial(U.e1);
    igual(h.length, 2, 'Solo citas de E1');
    igual(h.map((c) => c.fecha + ' ' + c.hora_inicio), ['2027-01-12 10:00', '2027-01-13 16:00'], 'Orden cronológico');
  });

  // ======================= RF-09 =======================
  caso('CP-10', 'RF-09', 'Integración', 'Lista de espera: aviso al primero, expira en 2 h y pasa al siguiente', async () => {
    const { repo, svc, U, B, M } = await preparar();
    const id = svc.reservarCita(U.e1, { bloqueId: B.a2_mie16, materiaId: M.prog, motivo: 'a' }, AHORA);
    await lanza(() => svc.unirseListaEspera(U.e2, { bloqueId: B.a1_mar11, materiaId: M.calc }, AHORA), 'HORARIO_LIBRE', 'No aplica a horarios libres');
    svc.unirseListaEspera(U.e2, { bloqueId: B.a2_mie16, materiaId: M.prog }, AHORA);
    svc.unirseListaEspera(U.e3, { bloqueId: B.a2_mie16, materiaId: M.prog }, sumarMin(AHORA, 1));
    await lanza(() => svc.unirseListaEspera(U.e2, { bloqueId: B.a2_mie16, materiaId: M.prog }, AHORA), 'YA_EN_ESPERA', 'Duplicado');
    svc.cancelarCita(U.e1, id, AHORA);
    igual(repo.esperaDe(B.a2_mie16, U.e2.id).estado, 'Notificado', 'Primero en la fila notificado');
    igual(repo.esperaDe(B.a2_mie16, U.e3.id).estado, 'Esperando', 'Segundo sigue esperando');
    svc.procesarPendientes(horas(2));
    igual(repo.esperaDe(B.a2_mie16, U.e2.id), null, 'Aviso del primero expiró');
    igual(repo.esperaDe(B.a2_mie16, U.e3.id).estado, 'Notificado', 'Pasa al siguiente');
    svc.reservarCita(U.e3, { bloqueId: B.a2_mie16, materiaId: M.prog, motivo: 'c' }, horas(2));
    igual(repo.esperaDe(B.a2_mie16, U.e3.id), null, 'Al reservar, la espera queda atendida');
  });

  // ======================= RF-10 =======================
  caso('CP-11', 'RF-10', 'Integración', 'Los totales del reporte coinciden con los registros de citas', async () => {
    const { repo, svc, U, B, M } = await preparar();
    const c1 = svc.reservarCita(U.e1, { bloqueId: B.a1_mar10, materiaId: M.calc, motivo: 'a' }, AHORA);
    svc.reservarCita(U.e2, { bloqueId: B.a1_mar11, materiaId: M.bd, motivo: 'b' }, AHORA);
    svc.reservarCita(U.e3, { bloqueId: B.a2_mie16, materiaId: M.prog, motivo: 'c' }, AHORA);
    svc.reservarCita(U.e2, { bloqueId: B.a2_mar10, materiaId: M.prog, motivo: 'd' }, AHORA);
    svc.registrarAsistencia(U.a1, c1, 'Realizada', '', new Date(2027, 0, 12, 10, 40));
    const r = svc.reporteDemanda(U.coord, '2027-01-12', '2027-01-12');
    igual(r.total, 3, 'Total del martes');
    igual(r.total, repo.contarCitasEnRango('2027-01-12', '2027-01-12'), 'Coincide con el conteo directo en la BD');
    const prog = r.porMateria.find((x) => x.nombre === 'Programación');
    igual(prog.total, 1, 'Programación el martes');
    const a1 = r.porAsesor.find((x) => x.nombre === 'Asesor Uno');
    igual([a1.total, a1.realizadas, a1.confirmadas], [2, 1, 1], 'Asesor Uno');
    igual(r.porMateria.reduce((s, x) => s + x.total, 0), r.total, 'Suma por materia = total');
    await lanza(() => svc.reporteDemanda(U.coord, '2027-02-01', '2027-01-01'), 'RANGO_INVALIDO', 'Rango invertido');
  });

  // ======================= RNF-01 Rendimiento =======================
  caso('CP-13', 'RNF-01', 'Sistema (carga)', 'El 95 % de las consultas de disponibilidad responde en < 2 s con datos de volumen', async (ctx) => {
    const { repo, svc, U, M } = await preparar();
    repo.transaccion(() => {
      // DEF-02 (corregido en el caso de prueba): los datos de carga inician el 15-ene para no duplicar bloques del fixture.
      for (let d = 0; d < 120; d++) {
        const f = new Date(2027, 0, 15 + d);
        const fecha = window.Fechas.fmtFecha(f);
        for (let h = 7; h < 22; h++) {
          for (const [asesor, mm] of [[U.a1, '00'], [U.a2, '30']]) {
            const inicio = `${String(h).padStart(2, '0')}:${mm}`;
            const fin = fmt(sumarMin(parse(fecha, inicio), 30)).slice(11);
            const id = repo.crearBloque({ asesor_id: asesor.id, fecha, hora_inicio: inicio, hora_fin: fin, modalidad: h % 2 ? 'En línea' : 'Presencial' });
            if ((d + h) % 3 === 0) repo.crearCita({ disponibilidad_id: id, estudiante_id: U.e1.id, materia_id: asesor === U.a1 ? M.calc : M.prog, motivo: 'carga', creada_en: fmt(AHORA) });
          }
        }
      }
    });
    const n = repo.uno('SELECT (SELECT COUNT(*) FROM disponibilidad) AS b, (SELECT COUNT(*) FROM citas) AS c');
    const tiempos = [];
    const filtros = [{}, { materiaId: M.calc }, { fecha: '2027-03-01' }, { modalidad: 'En línea' }, { asesorId: U.a2.id, materiaId: M.prog }];
    for (let i = 0; i < 200; i++) {
      const t0 = performance.now();
      svc.consultarDisponibilidad({ ...filtros[i % filtros.length], limite: 60 }, AHORA);
      tiempos.push(performance.now() - t0);
    }
    tiempos.sort((a, b) => a - b);
    const p95 = tiempos[Math.floor(0.95 * tiempos.length) - 1];
    const prom = tiempos.reduce((s, t) => s + t, 0) / tiempos.length;
    ctx.detalle = `${n.b} bloques, ${n.c} citas, 200 consultas: promedio ${prom.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, máx ${tiempos[tiempos.length - 1].toFixed(1)} ms`;
    ctx.metricas = { bloques: n.b, citas: n.c, promedio_ms: +prom.toFixed(2), p95_ms: +p95.toFixed(2), max_ms: +tiempos[tiempos.length - 1].toFixed(2) };
    cierto(p95 < 2000, `p95 = ${p95.toFixed(1)} ms debe ser < 2000 ms`);
  });

  // ======================= Ejecutor =======================
  async function ejecutar() {
    const resultados = [];
    const t0 = performance.now();
    for (const c of casos) {
      const ctx = {};
      const ti = performance.now();
      let ok = true, error = '';
      try { await c.fn(ctx); } catch (e) { ok = false; error = e instanceof FalloPrueba ? e.message : `Excepción: ${e.message}`; }
      resultados.push({ id: c.id, requisito: c.req, nivel: c.nivel, nombre: c.nombre, resultado: ok ? 'Aprobada' : 'Fallida', error, ms: +(performance.now() - ti).toFixed(1), detalle: ctx.detalle || '', metricas: ctx.metricas || null });
    }
    const resumen = { total: resultados.length, aprobadas: resultados.filter((r) => r.resultado === 'Aprobada').length, ms: +(performance.now() - t0).toFixed(0), fecha: new Date().toISOString(), navegador: navigator.userAgent };
    resumen.fallidas = resumen.total - resumen.aprobadas;
    const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    document.getElementById('resumen').innerHTML = `<b>${resumen.aprobadas} de ${resumen.total}</b> casos aprobados · ${resumen.fallidas} fallidos · ${resumen.ms} ms`;
    document.getElementById('resumen').className = resumen.fallidas ? 'mensaje error' : 'mensaje ok';
    document.getElementById('cuerpo').innerHTML = resultados.map((r) => `<tr><td><b>${r.id}</b></td><td>${esc(r.requisito)}</td><td>${esc(r.nivel)}</td><td>${esc(r.nombre)}${r.detalle ? `<br><small>${esc(r.detalle)}</small>` : ''}${r.error ? `<br><small style="color:#c0392b">${esc(r.error)}</small>` : ''}</td>
      <td><span class="estado ${r.resultado === 'Aprobada' ? 'Realizada' : 'No asistió'}">${r.resultado}</span></td><td>${r.ms}</td></tr>`).join('');
    document.getElementById('json').textContent = JSON.stringify({ resumen, resultados });
    document.title = `Pruebas: ${resumen.aprobadas}/${resumen.total}`;
  }
  ejecutar().catch((e) => { document.getElementById('resumen').textContent = 'Error al ejecutar: ' + e.message; document.getElementById('json').textContent = JSON.stringify({ error: e.message }); });
})();
