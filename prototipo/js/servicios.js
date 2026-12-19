/*
 * UTEG Asesorías — Capa de lógica de negocio (servicios).
 * Contiene TODAS las reglas de negocio. No conoce el HTML ni escribe SQL:
 * recibe un Repositorio (capa de datos) y la hora actual ("ahora"), lo que
 * permite probar cada regla con un reloj fijo.
 */
(function (global) {
  'use strict';

  const REGLAS = {
    MAX_INTENTOS: 5,                 // RF-01
    MINUTOS_BLOQUEO: 15,             // RF-01
    DURACION_BLOQUE_MIN: 30,         // RF-02
    HORA_APERTURA: '07:00',          // RNF-02 (horario académico)
    HORA_CIERRE: '22:00',
    HORAS_ANTICIPACION_CAMBIO: 24,   // RF-05
    HORAS_RECORDATORIO: 24,          // RF-06
    HORAS_RESERVA_ESPERA: 2,         // RF-09
    LONGITUD_MAX_MOTIVO: 300,
    LONGITUD_MAX_NOTA: 300,
  };

  const DOMINIO_CORREO = '@uteg.edu.mx';

  class ErrorNegocio extends Error {
    constructor(codigo, mensaje) { super(mensaje); this.codigo = codigo; this.name = 'ErrorNegocio'; }
  }
  const falla = (codigo, mensaje) => { throw new ErrorNegocio(codigo, mensaje); };

  // ---------- utilidades de fecha (hora local, formato 'AAAA-MM-DD HH:MM') ----------
  const dos = (n) => String(n).padStart(2, '0');
  function fmt(d) { return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}:${dos(d.getMinutes())}`; }
  function fmtFecha(d) { return fmt(d).slice(0, 10); }
  function parse(fecha, hora) {
    const [a, m, d] = fecha.split('-').map(Number);
    const [h, mi] = (hora || '00:00').split(':').map(Number);
    return new Date(a, m - 1, d, h, mi, 0, 0);
  }
  function sumarMin(d, min) { return new Date(d.getTime() + min * 60000); }
  const horasEntre = (desde, hasta) => (hasta.getTime() - desde.getTime()) / 3600000;
  // DEF-01 (corregido): Date "recorre" fechas imposibles (2027-13-40 → 2028-02-09); se exige ida y vuelta exacta.
  const esFecha = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && fmtFecha(parse(s, '00:00')) === s;
  const esHora = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || '');

  // ---------- seguridad: hash de contraseñas (SHA-256 + sal) ----------
  async function sha256(texto) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  function nuevaSal() {
    const a = new Uint8Array(16); crypto.getRandomValues(a);
    return Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function hashContrasena(pass, sal) { return sha256(sal + ':' + pass); }

  function exigirRol(usuario, ...roles) {
    if (!usuario || !roles.includes(usuario.rol)) {
      falla('ACCESO_DENEGADO', 'No tiene permiso para realizar esta acción con su rol.');
    }
  }

  class Servicios {
    constructor(repo) { this.repo = repo; }

    // ======================= RF-01 Acceso por rol =======================
    async registrarUsuario({ nombre, correo, rol, contrasena }) {
      correo = (correo || '').trim().toLowerCase();
      if (!nombre || !nombre.trim()) falla('DATO_REQUERIDO', 'El nombre es obligatorio.');
      if (!correo.endsWith(DOMINIO_CORREO)) falla('CORREO_INVALIDO', `Use su correo institucional (${DOMINIO_CORREO}).`);
      if (!contrasena || contrasena.length < 8) falla('CONTRASENA_DEBIL', 'La contraseña debe tener al menos 8 caracteres.');
      const sal = nuevaSal();
      const hash = await hashContrasena(contrasena, sal);
      return this.repo.transaccion(() => this.repo.crearUsuario({ nombre: nombre.trim(), correo, rol, hash, sal }));
    }

    async iniciarSesion(correo, contrasena, ahora) {
      correo = (correo || '').trim().toLowerCase();
      if (!correo || !contrasena) falla('DATO_REQUERIDO', 'Escriba su correo institucional y su contraseña.');
      const u = this.repo.usuarioPorCorreo(correo);
      const generico = 'Correo o contraseña incorrectos.';
      if (!u) falla('CREDENCIALES', generico);
      if (u.bloqueado_hasta && u.bloqueado_hasta > fmt(ahora)) {
        falla('CUENTA_BLOQUEADA', `Cuenta bloqueada por intentos fallidos. Intente de nuevo después de las ${u.bloqueado_hasta.slice(11)}.`);
      }
      const hash = await hashContrasena(contrasena, u.sal);
      if (hash !== u.hash) {
        const intentos = (u.bloqueado_hasta && u.bloqueado_hasta <= fmt(ahora) ? 0 : u.intentos_fallidos) + 1;
        if (intentos >= REGLAS.MAX_INTENTOS) {
          const hasta = fmt(sumarMin(ahora, REGLAS.MINUTOS_BLOQUEO));
          this.repo.transaccion(() => {
            this.repo.actualizarIntentos(u.id, 0, hasta);
            this.repo.registrar(u.id, 'BLOQUEO_CUENTA', `${REGLAS.MAX_INTENTOS} intentos fallidos`, fmt(ahora));
          });
          falla('CUENTA_BLOQUEADA', `Demasiados intentos. La cuenta quedó bloqueada ${REGLAS.MINUTOS_BLOQUEO} minutos.`);
        }
        this.repo.transaccion(() => this.repo.actualizarIntentos(u.id, intentos, null));
        falla('CREDENCIALES', `${generico} Le quedan ${REGLAS.MAX_INTENTOS - intentos} intento(s).`);
      }
      this.repo.transaccion(() => {
        this.repo.actualizarIntentos(u.id, 0, null);
        this.repo.registrar(u.id, 'INICIO_SESION', u.rol, fmt(ahora));
      });
      return { id: u.id, nombre: u.nombre, correo: u.correo, rol: u.rol };
    }

    // ======================= RF-02 Registrar disponibilidad =======================
    registrarDisponibilidad(asesor, { fecha, hora_inicio, modalidad }, ahora) {
      exigirRol(asesor, 'asesor');
      if (!esFecha(fecha)) falla('FECHA_INVALIDA', 'Seleccione una fecha válida.');
      if (!esHora(hora_inicio)) falla('HORA_INVALIDA', 'Seleccione una hora válida (HH:MM).');
      if (!['Presencial', 'En línea'].includes(modalidad)) falla('MODALIDAD_INVALIDA', 'Seleccione la modalidad: Presencial o En línea.');
      if (!['00', '30'].includes(hora_inicio.slice(3))) falla('HORA_INVALIDA', 'Los bloques inician en punto o a la media hora (p. ej. 10:00 o 10:30).');
      const inicio = parse(fecha, hora_inicio);
      const fin = sumarMin(inicio, REGLAS.DURACION_BLOQUE_MIN);
      const hora_fin = fmt(fin).slice(11);
      if (hora_inicio < REGLAS.HORA_APERTURA || hora_fin > REGLAS.HORA_CIERRE || fmtFecha(fin) !== fecha) {
        falla('FUERA_DE_HORARIO', `El bloque debe quedar entre las ${REGLAS.HORA_APERTURA} y las ${REGLAS.HORA_CIERRE} h.`);
      }
      if (inicio <= ahora) falla('FECHA_PASADA', 'No puede publicar disponibilidad en una fecha u hora que ya pasó.');
      if (this.repo.materiasDeAsesor(asesor.id).length === 0) falla('SIN_MATERIAS', 'No tiene materias asignadas; solicite su alta a coordinación.');
      const traslape = this.repo.bloquesDeAsesorEnFecha(asesor.id, fecha)
        .find((b) => b.hora_inicio < hora_fin && b.hora_fin > hora_inicio);
      if (traslape) falla('TRASLAPE', `El bloque se traslapa con otro que ya publicó (${traslape.hora_inicio}–${traslape.hora_fin}).`);
      return this.repo.transaccion(() => {
        const id = this.repo.crearBloque({ asesor_id: asesor.id, fecha, hora_inicio, hora_fin, modalidad });
        this.repo.registrar(asesor.id, 'PUBLICAR_BLOQUE', `${fecha} ${hora_inicio} ${modalidad}`, fmt(ahora));
        return id;
      });
    }

    retirarBloque(asesor, bloqueId, ahora) {
      exigirRol(asesor, 'asesor');
      const b = this.repo.bloquePorId(bloqueId);
      if (!b || b.asesor_id !== asesor.id || !b.activo) falla('NO_ENCONTRADO', 'El bloque no existe o no le pertenece.');
      if (this.repo.citaConfirmadaDeBloque(bloqueId)) falla('BLOQUE_OCUPADO', 'El bloque tiene una cita confirmada; cancele la cita primero.');
      this.repo.transaccion(() => {
        this.repo.desactivarBloque(bloqueId);
        this.repo.registrar(asesor.id, 'RETIRAR_BLOQUE', `${b.fecha} ${b.hora_inicio}`, fmt(ahora));
      });
    }

    // ======================= RF-03 Consultar disponibilidad =======================
    consultarDisponibilidad(filtros, ahora) {
      const f = filtros || {};
      if (f.fecha && !esFecha(f.fecha)) falla('FECHA_INVALIDA', 'La fecha del filtro no es válida.');
      return this.repo.bloquesLibres({
        ahora: fmt(ahora),
        materiaId: f.materiaId ? Number(f.materiaId) : null,
        asesorId: f.asesorId ? Number(f.asesorId) : null,
        fecha: f.fecha || null,
        modalidad: f.modalidad || null,
        limite: f.limite,
        ocupados: !!f.ocupados,
      });
    }

    // ======================= RF-04 Reservar cita =======================
    reservarCita(estudiante, { bloqueId, materiaId, motivo }, ahora) {
      exigirRol(estudiante, 'estudiante');
      motivo = (motivo || '').trim();
      if (!materiaId) falla('DATO_REQUERIDO', 'Seleccione la materia de la asesoría.');
      if (!motivo) falla('DATO_REQUERIDO', 'Describa brevemente el motivo de la asesoría.');
      if (motivo.length > REGLAS.LONGITUD_MAX_MOTIVO) falla('MOTIVO_LARGO', `El motivo no debe exceder ${REGLAS.LONGITUD_MAX_MOTIVO} caracteres.`);
      const b = this.repo.bloquePorId(bloqueId);
      if (!b || !b.activo) falla('NO_ENCONTRADO', 'El horario seleccionado ya no está disponible.');
      if (parse(b.fecha, b.hora_inicio) <= ahora) falla('FECHA_PASADA', 'No es posible reservar un horario que ya pasó.');
      if (!this.repo.asesorImparte(b.asesor_id, Number(materiaId))) falla('MATERIA_NO_IMPARTIDA', 'El asesor no imparte asesorías de esa materia.');
      if (this.repo.citaConfirmadaDeBloque(b.id)) falla('HORARIO_OCUPADO', 'Ese horario acaba de ser ocupado. Puede unirse a la lista de espera.');
      const propia = this.repo.citaConfirmadaDeEstudianteEn(estudiante.id, b.fecha, b.hora_inicio, b.hora_fin);
      if (propia) falla('CITA_SIMULTANEA', 'Ya tiene una cita confirmada a esa misma hora.');

      return this.repo.transaccion(() => {
        let citaId;
        try {
          citaId = this.repo.crearCita({ disponibilidad_id: b.id, estudiante_id: estudiante.id, materia_id: Number(materiaId), motivo, creada_en: fmt(ahora) });
        } catch (e) {
          // El índice único de la base de datos es la última barrera contra la doble reserva.
          if (/UNIQUE/i.test(e.message)) falla('HORARIO_OCUPADO', 'Ese horario acaba de ser ocupado. Puede unirse a la lista de espera.');
          throw e;
        }
        const espera = this.repo.esperaDe(b.id, estudiante.id);
        if (espera) this.repo.actualizarEspera(espera.id, 'Atendido');
        this._notificarCita(citaId, 'Confirmación', 'Cita confirmada', ahora);
        this._programarRecordatorio(citaId, ahora);
        this.repo.registrar(estudiante.id, 'RESERVAR_CITA', `cita ${citaId}`, fmt(ahora));
        return citaId;
      });
    }

    // ======================= RF-05 Cancelar o reprogramar =======================
    _validarCambio(usuario, citaId, ahora) {
      exigirRol(usuario, 'estudiante', 'asesor');
      const c = this.repo.citaDetalle(citaId);
      if (!c) falla('NO_ENCONTRADO', 'La cita no existe.');
      const esDueno = (usuario.rol === 'estudiante' && c.estudiante_id === usuario.id) ||
                      (usuario.rol === 'asesor' && c.asesor_id === usuario.id);
      if (!esDueno) falla('ACCESO_DENEGADO', 'Solo el estudiante o el asesor de la cita pueden modificarla.');
      if (c.estado !== 'Confirmada') falla('ESTADO_INVALIDO', `La cita ya está en estado "${c.estado}" y no puede modificarse.`);
      const horas = horasEntre(ahora, parse(c.fecha, c.hora_inicio));
      if (horas < REGLAS.HORAS_ANTICIPACION_CAMBIO) {
        this.repo.transaccion(() => {
          this._alertarCoordinacion(`Intento de cambio con menos de ${REGLAS.HORAS_ANTICIPACION_CAMBIO} h`,
            `${usuario.nombre} intentó cancelar o reprogramar la cita #${c.id} (${c.materia}, ${c.fecha} ${c.hora_inicio}) con ${Math.max(0, horas).toFixed(1)} h de anticipación.`, ahora);
          this.repo.registrar(usuario.id, 'CAMBIO_RECHAZADO_24H', `cita ${c.id}`, fmt(ahora));
        });
        falla('FUERA_DE_PLAZO', `Solo puede cancelar o reprogramar con al menos ${REGLAS.HORAS_ANTICIPACION_CAMBIO} h de anticipación. Coordinación fue notificada; comuníquese con su asesor.`);
      }
      return c;
    }

    cancelarCita(usuario, citaId, ahora) {
      const c = this._validarCambio(usuario, citaId, ahora);
      this.repo.transaccion(() => {
        this.repo.actualizarEstadoCita(c.id, 'Cancelada', null, fmt(ahora), usuario.id);
        this.repo.anularRecordatorios(c.id);
        this._notificarCita(c.id, 'Cancelación', 'Cita cancelada', ahora);
        this._avisarListaEspera(c.disponibilidad_id, ahora);
        this.repo.registrar(usuario.id, 'CANCELAR_CITA', `cita ${c.id}`, fmt(ahora));
      });
    }

    reprogramarCita(usuario, citaId, nuevoBloqueId, ahora) {
      const c = this._validarCambio(usuario, citaId, ahora);
      if (usuario.rol !== 'estudiante') falla('ACCESO_DENEGADO', 'Solo el estudiante puede elegir un nuevo horario; el asesor puede cancelar.');
      const nb = this.repo.bloquePorId(nuevoBloqueId);
      if (!nb || !nb.activo) falla('NO_ENCONTRADO', 'El nuevo horario no está disponible.');
      if (nb.id === c.disponibilidad_id) falla('MISMO_HORARIO', 'Seleccione un horario distinto al actual.');
      if (parse(nb.fecha, nb.hora_inicio) <= ahora) falla('FECHA_PASADA', 'El nuevo horario ya pasó.');
      if (!this.repo.asesorImparte(nb.asesor_id, c.materia_id)) falla('MATERIA_NO_IMPARTIDA', 'El asesor del nuevo horario no imparte esa materia.');
      if (this.repo.citaConfirmadaDeBloque(nb.id)) falla('HORARIO_OCUPADO', 'El nuevo horario ya está ocupado.');
      const choque = this.repo.citaConfirmadaDeEstudianteEn(c.estudiante_id, nb.fecha, nb.hora_inicio, nb.hora_fin);
      if (choque && choque.id !== c.id) falla('CITA_SIMULTANEA', 'Ya tiene otra cita confirmada a esa hora.');
      return this.repo.transaccion(() => {
        this.repo.actualizarEstadoCita(c.id, 'Cancelada', 'Reprogramada', fmt(ahora), usuario.id);
        this.repo.anularRecordatorios(c.id);
        const nuevaId = this.repo.crearCita({ disponibilidad_id: nb.id, estudiante_id: c.estudiante_id, materia_id: c.materia_id, motivo: c.motivo, creada_en: fmt(ahora) });
        this._notificarCita(nuevaId, 'Cambio', 'Cita reprogramada', ahora);
        this._programarRecordatorio(nuevaId, ahora);
        this._avisarListaEspera(c.disponibilidad_id, ahora);
        this.repo.registrar(usuario.id, 'REPROGRAMAR_CITA', `cita ${c.id} -> ${nuevaId}`, fmt(ahora));
        return nuevaId;
      });
    }

    // ======================= RF-06 Notificaciones y recordatorio =======================
    _notificarCita(citaId, tipo, asunto, ahora) {
      const c = this.repo.citaDetalle(citaId);
      const cuerpo = `${asunto}: ${c.materia} con ${c.asesor}, ${c.fecha} de ${c.hora_inicio} a ${c.hora_fin} (${c.modalidad}). Estudiante: ${c.estudiante}.`;
      for (const uid of [c.estudiante_id, c.asesor_id]) {
        this.repo.crearNotificacion({ usuario_id: uid, cita_id: c.id, tipo, asunto, cuerpo, programada_para: fmt(ahora), enviada_en: fmt(ahora) });
      }
    }
    _programarRecordatorio(citaId, ahora) {
      const c = this.repo.citaDetalle(citaId);
      const inicio = parse(c.fecha, c.hora_inicio);
      let cuando = sumarMin(inicio, -REGLAS.HORAS_RECORDATORIO * 60);
      if (cuando < ahora) cuando = ahora; // cita a menos de 24 h: se recuerda de inmediato
      const cuerpo = `Recordatorio: mañana tiene asesoría de ${c.materia} con ${c.asesor}, ${c.fecha} a las ${c.hora_inicio} (${c.modalidad}).`;
      for (const uid of [c.estudiante_id, c.asesor_id]) {
        this.repo.crearNotificacion({ usuario_id: uid, cita_id: c.id, tipo: 'Recordatorio', asunto: 'Recordatorio de asesoría', cuerpo, programada_para: fmt(cuando) });
      }
    }
    _alertarCoordinacion(asunto, cuerpo, ahora) {
      for (const co of this.repo.usuariosPorRol('coordinacion')) {
        this.repo.crearNotificacion({ usuario_id: co.id, tipo: 'Alerta', asunto, cuerpo, programada_para: fmt(ahora), enviada_en: fmt(ahora) });
      }
    }
    /** Proceso periódico (simula el programador de tareas del servidor). */
    procesarPendientes(ahora) {
      return this.repo.transaccion(() => {
        let enviadas = 0;
        for (const n of this.repo.notificacionesPendientesHasta(fmt(ahora))) { this.repo.marcarEnviada(n.id, fmt(ahora)); enviadas++; }
        // RF-09: si el aviso de lista de espera venció (2 h), pasa al siguiente.
        const limite = fmt(sumarMin(ahora, -REGLAS.HORAS_RESERVA_ESPERA * 60));
        for (const e of this.repo.esperasNotificadasAntesDe(limite)) {
          this.repo.actualizarEspera(e.id, 'Expirado');
          this._avisarListaEspera(e.disponibilidad_id, ahora);
        }
        return enviadas;
      });
    }

    // ======================= RF-07 Registrar asistencia =======================
    registrarAsistencia(asesor, citaId, estado, nota, ahora) {
      exigirRol(asesor, 'asesor');
      const c = this.repo.citaDetalle(citaId);
      if (!c || c.asesor_id !== asesor.id) falla('ACCESO_DENEGADO', 'Solo el asesor de la cita puede registrar la asistencia.');
      if (!['Realizada', 'No asistió'].includes(estado)) falla('ESTADO_INVALIDO', 'El estado debe ser "Realizada" o "No asistió".');
      if (c.estado !== 'Confirmada') falla('ESTADO_INVALIDO', `La cita ya fue cerrada como "${c.estado}".`);
      if (parse(c.fecha, c.hora_inicio) > ahora) falla('CITA_FUTURA', 'La asistencia se registra cuando la cita ya comenzó.');
      nota = (nota || '').trim();
      if (nota.length > REGLAS.LONGITUD_MAX_NOTA) falla('NOTA_LARGA', `La nota no debe exceder ${REGLAS.LONGITUD_MAX_NOTA} caracteres.`);
      this.repo.transaccion(() => {
        this.repo.actualizarEstadoCita(c.id, estado, nota || null, fmt(ahora), asesor.id);
        this.repo.anularRecordatorios(c.id);
        this.repo.registrar(asesor.id, 'REGISTRAR_ASISTENCIA', `cita ${c.id}: ${estado}`, fmt(ahora));
      });
    }

    // ======================= RF-08 Consultar historial =======================
    historial(usuario) {
      exigirRol(usuario, 'estudiante');
      return this.repo.citasDeEstudiante(usuario.id).sort((a, b) =>
        (a.fecha + a.hora_inicio).localeCompare(b.fecha + b.hora_inicio));
    }
    agendaAsesor(usuario) { exigirRol(usuario, 'asesor'); return this.repo.citasDeAsesor(usuario.id); }

    // ======================= RF-09 Lista de espera =======================
    unirseListaEspera(estudiante, { bloqueId, materiaId }, ahora) {
      exigirRol(estudiante, 'estudiante');
      const b = this.repo.bloquePorId(bloqueId);
      if (!b || !b.activo) falla('NO_ENCONTRADO', 'El horario no existe.');
      if (parse(b.fecha, b.hora_inicio) <= ahora) falla('FECHA_PASADA', 'El horario ya pasó.');
      if (!this.repo.citaConfirmadaDeBloque(b.id)) falla('HORARIO_LIBRE', 'El horario está libre: puede reservarlo directamente.');
      if (!materiaId || !this.repo.asesorImparte(b.asesor_id, Number(materiaId))) falla('MATERIA_NO_IMPARTIDA', 'Seleccione una materia que imparta el asesor.');
      if (this.repo.esperaDe(b.id, estudiante.id)) falla('YA_EN_ESPERA', 'Ya está en la lista de espera de este horario.');
      return this.repo.transaccion(() => this.repo.unirseEspera({ disponibilidad_id: b.id, estudiante_id: estudiante.id, materia_id: Number(materiaId), creada_en: fmt(ahora) }));
    }
    _avisarListaEspera(bloqueId, ahora) {
      if (this.repo.notificadoEnEspera(bloqueId)) return;
      const sig = this.repo.siguienteEnEspera(bloqueId);
      if (!sig) return;
      const b = this.repo.bloquePorId(bloqueId);
      this.repo.actualizarEspera(sig.id, 'Notificado', fmt(ahora));
      this.repo.crearNotificacion({
        usuario_id: sig.estudiante_id, tipo: 'Lista de espera', asunto: 'Se liberó un horario',
        cuerpo: `Se liberó el horario del ${b.fecha} a las ${b.hora_inicio}. Tiene ${REGLAS.HORAS_RESERVA_ESPERA} h para confirmarlo.`,
        programada_para: fmt(ahora), enviada_en: fmt(ahora),
      });
    }
    esperasDe(estudiante) { exigirRol(estudiante, 'estudiante'); return this.repo.esperasDeEstudiante(estudiante.id); }

    // ======================= RF-10 Reporte de demanda =======================
    reporteDemanda(usuario, desde, hasta) {
      exigirRol(usuario, 'coordinacion');
      if (!esFecha(desde) || !esFecha(hasta)) falla('FECHA_INVALIDA', 'Indique un rango de fechas válido.');
      if (desde > hasta) falla('RANGO_INVALIDO', 'La fecha inicial debe ser anterior o igual a la final.');
      const porMateria = this.repo.demandaPor('materia', desde, hasta);
      const porAsesor = this.repo.demandaPor('asesor', desde, hasta);
      const total = this.repo.contarCitasEnRango(desde, hasta);
      return { desde, hasta, total, porMateria, porAsesor };
    }

    notificacionesDe(usuario) { return this.repo.notificacionesDe(usuario.id); }
  }

  global.Servicios = Servicios;
  global.ErrorNegocio = ErrorNegocio;
  global.Reglas = REGLAS;
  global.Fechas = { fmt, fmtFecha, parse, sumarMin, horasEntre };
  global.Seguridad = { hashContrasena, nuevaSal };
})(window);
