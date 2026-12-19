/*
 * UTEG Asesorías — Capa de datos (acceso a la base de datos SQLite).
 * Usa sql.js (SQLite compilado a WebAssembly) dentro del navegador.
 * Ninguna otra capa escribe SQL: todo el acceso a datos pasa por este módulo.
 */
(function (global) {
  'use strict';

  const CDN_SQLJS = 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/';
  const CLAVE_ALMACEN = 'uteg_asesorias_db_v1';

  const ESQUEMA = `
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS usuarios (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre           TEXT    NOT NULL,
      correo           TEXT    NOT NULL UNIQUE,
      rol              TEXT    NOT NULL CHECK (rol IN ('estudiante','asesor','coordinacion')),
      hash             TEXT    NOT NULL,
      sal              TEXT    NOT NULL,
      intentos_fallidos INTEGER NOT NULL DEFAULT 0,
      bloqueado_hasta  TEXT
    );

    CREATE TABLE IF NOT EXISTS materias (
      id     INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS asesor_materia (
      asesor_id  INTEGER NOT NULL REFERENCES usuarios(id),
      materia_id INTEGER NOT NULL REFERENCES materias(id),
      PRIMARY KEY (asesor_id, materia_id)
    );

    CREATE TABLE IF NOT EXISTS disponibilidad (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      asesor_id   INTEGER NOT NULL REFERENCES usuarios(id),
      fecha       TEXT    NOT NULL,             -- AAAA-MM-DD
      hora_inicio TEXT    NOT NULL,             -- HH:MM
      hora_fin    TEXT    NOT NULL,             -- HH:MM (inicio + 30 min)
      modalidad   TEXT    NOT NULL CHECK (modalidad IN ('Presencial','En línea')),
      activo      INTEGER NOT NULL DEFAULT 1,
      UNIQUE (asesor_id, fecha, hora_inicio)
    );

    CREATE TABLE IF NOT EXISTS citas (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      disponibilidad_id INTEGER NOT NULL REFERENCES disponibilidad(id),
      estudiante_id     INTEGER NOT NULL REFERENCES usuarios(id),
      materia_id        INTEGER NOT NULL REFERENCES materias(id),
      motivo            TEXT    NOT NULL,
      estado            TEXT    NOT NULL CHECK (estado IN ('Confirmada','Cancelada','Realizada','No asistió')),
      nota              TEXT,
      creada_en         TEXT    NOT NULL,
      actualizada_en    TEXT    NOT NULL,
      actualizada_por   INTEGER REFERENCES usuarios(id)
    );
    -- Regla de integridad: un bloque solo puede tener UNA cita confirmada (sin traslapes, OE-1).
    CREATE UNIQUE INDEX IF NOT EXISTS ux_cita_bloque_confirmada
      ON citas (disponibilidad_id) WHERE estado = 'Confirmada';
    CREATE INDEX IF NOT EXISTS ix_citas_estudiante ON citas (estudiante_id);
    CREATE INDEX IF NOT EXISTS ix_disp_fecha ON disponibilidad (fecha, hora_inicio);

    CREATE TABLE IF NOT EXISTS notificaciones (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id      INTEGER NOT NULL REFERENCES usuarios(id),
      cita_id         INTEGER REFERENCES citas(id),
      tipo            TEXT    NOT NULL,          -- Confirmación, Cancelación, Cambio, Recordatorio, Alerta, Lista de espera
      asunto          TEXT    NOT NULL,
      cuerpo          TEXT    NOT NULL,
      programada_para TEXT    NOT NULL,
      enviada_en      TEXT                       -- NULL = pendiente en la cola
    );

    CREATE TABLE IF NOT EXISTS lista_espera (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      disponibilidad_id INTEGER NOT NULL REFERENCES disponibilidad(id),
      estudiante_id     INTEGER NOT NULL REFERENCES usuarios(id),
      materia_id        INTEGER NOT NULL REFERENCES materias(id),
      creada_en         TEXT    NOT NULL,
      estado            TEXT    NOT NULL DEFAULT 'Esperando'
                        CHECK (estado IN ('Esperando','Notificado','Expirado','Atendido','Retirado')),
      notificado_en     TEXT,
      UNIQUE (disponibilidad_id, estudiante_id)
    );

    CREATE TABLE IF NOT EXISTS bitacora (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER,
      accion     TEXT NOT NULL,
      detalle    TEXT,
      fecha      TEXT NOT NULL
    );
  `;

  let SQL = null; // módulo sql.js cargado

  async function cargarMotor() {
    if (SQL) return SQL;
    if (typeof initSqlJs !== 'function') {
      throw new Error('No se pudo cargar SQLite (sql.js). Verifique la conexión a internet.');
    }
    SQL = await initSqlJs({ locateFile: (f) => CDN_SQLJS + f });
    return SQL;
  }

  function aBase64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function deBase64(b64) {
    const s = atob(b64);
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
    return u8;
  }

  /** Repositorio: envuelve una base de datos SQLite y expone consultas con nombre. */
  class Repositorio {
    constructor(db, persistir) {
      this.db = db;
      this.persistir = persistir; // función opcional para guardar tras cada escritura
      this.db.exec(ESQUEMA);
    }

    // ---------- utilidades genéricas ----------
    todos(sql, params = []) {
      const st = this.db.prepare(sql);
      st.bind(params);
      const filas = [];
      while (st.step()) filas.push(st.getAsObject());
      st.free();
      return filas;
    }
    uno(sql, params = []) { return this.todos(sql, params)[0] || null; }
    ejecutar(sql, params = []) {
      this.db.run(sql, params);
      return this.uno('SELECT last_insert_rowid() AS id').id;
    }
    transaccion(fn) {
      this.db.exec('BEGIN');
      try {
        const r = fn();
        this.db.exec('COMMIT');
        if (this.persistir) this.persistir();
        return r;
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
    exportar() { return this.db.export(); }

    // ---------- usuarios ----------
    usuarioPorCorreo(correo) { return this.uno('SELECT * FROM usuarios WHERE correo = ?', [correo]); }
    usuarioPorId(id) { return this.uno('SELECT * FROM usuarios WHERE id = ?', [id]); }
    usuariosPorRol(rol) { return this.todos('SELECT id, nombre, correo FROM usuarios WHERE rol = ? ORDER BY nombre', [rol]); }
    crearUsuario(u) {
      return this.ejecutar('INSERT INTO usuarios (nombre, correo, rol, hash, sal) VALUES (?,?,?,?,?)',
        [u.nombre, u.correo, u.rol, u.hash, u.sal]);
    }
    actualizarIntentos(id, intentos, bloqueadoHasta) {
      this.db.run('UPDATE usuarios SET intentos_fallidos = ?, bloqueado_hasta = ? WHERE id = ?', [intentos, bloqueadoHasta, id]);
    }

    // ---------- materias ----------
    materias() { return this.todos('SELECT * FROM materias ORDER BY nombre'); }
    crearMateria(nombre) { return this.ejecutar('INSERT INTO materias (nombre) VALUES (?)', [nombre]); }
    asignarMateria(asesorId, materiaId) {
      this.db.run('INSERT OR IGNORE INTO asesor_materia (asesor_id, materia_id) VALUES (?,?)', [asesorId, materiaId]);
    }
    materiasDeAsesor(asesorId) {
      return this.todos(`SELECT m.* FROM materias m JOIN asesor_materia am ON am.materia_id = m.id
                         WHERE am.asesor_id = ? ORDER BY m.nombre`, [asesorId]);
    }
    asesorImparte(asesorId, materiaId) {
      return !!this.uno('SELECT 1 AS x FROM asesor_materia WHERE asesor_id = ? AND materia_id = ?', [asesorId, materiaId]);
    }

    // ---------- disponibilidad ----------
    bloquesDeAsesorEnFecha(asesorId, fecha) {
      return this.todos('SELECT * FROM disponibilidad WHERE asesor_id = ? AND fecha = ? AND activo = 1', [asesorId, fecha]);
    }
    crearBloque(b) {
      return this.ejecutar(`INSERT INTO disponibilidad (asesor_id, fecha, hora_inicio, hora_fin, modalidad)
                            VALUES (?,?,?,?,?)`, [b.asesor_id, b.fecha, b.hora_inicio, b.hora_fin, b.modalidad]);
    }
    bloquePorId(id) { return this.uno('SELECT * FROM disponibilidad WHERE id = ?', [id]); }
    desactivarBloque(id) { this.db.run('UPDATE disponibilidad SET activo = 0 WHERE id = ?', [id]); }
    bloquesDeAsesor(asesorId, desdeFecha) {
      return this.todos(`SELECT d.*, c.id AS cita_id, c.estado AS cita_estado, u.nombre AS estudiante
                         FROM disponibilidad d
                         LEFT JOIN citas c ON c.disponibilidad_id = d.id AND c.estado = 'Confirmada'
                         LEFT JOIN usuarios u ON u.id = c.estudiante_id
                         WHERE d.asesor_id = ? AND d.activo = 1 AND d.fecha >= ?
                         ORDER BY d.fecha, d.hora_inicio`, [asesorId, desdeFecha]);
    }
    /** Bloques libres (sin cita confirmada) con filtros opcionales. */
    bloquesLibres(f) {
      const cond = ['d.activo = 1', "(d.fecha || ' ' || d.hora_inicio) > ?",
        (f.ocupados ? 'EXISTS' : 'NOT EXISTS') +
        " (SELECT 1 FROM citas c WHERE c.disponibilidad_id = d.id AND c.estado = 'Confirmada')"];
      const p = [f.ahora];
      if (f.asesorId) { cond.push('d.asesor_id = ?'); p.push(f.asesorId); }
      if (f.fecha) { cond.push('d.fecha = ?'); p.push(f.fecha); }
      if (f.modalidad) { cond.push('d.modalidad = ?'); p.push(f.modalidad); }
      if (f.materiaId) {
        cond.push('EXISTS (SELECT 1 FROM asesor_materia am WHERE am.asesor_id = d.asesor_id AND am.materia_id = ?)');
        p.push(f.materiaId);
      }
      return this.todos(`SELECT d.*, u.nombre AS asesor,
                           (SELECT group_concat(m.nombre, ', ') FROM asesor_materia am JOIN materias m ON m.id = am.materia_id
                            WHERE am.asesor_id = d.asesor_id) AS materias
                         FROM disponibilidad d JOIN usuarios u ON u.id = d.asesor_id
                         WHERE ${cond.join(' AND ')}
                         ORDER BY d.fecha, d.hora_inicio, u.nombre
                         LIMIT ${f.limite || 200}`, p);
    }

    // ---------- citas ----------
    citaConfirmadaDeBloque(bloqueId) {
      return this.uno("SELECT * FROM citas WHERE disponibilidad_id = ? AND estado = 'Confirmada'", [bloqueId]);
    }
    citaConfirmadaDeEstudianteEn(estudianteId, fecha, horaInicio, horaFin) {
      return this.uno(`SELECT c.* FROM citas c JOIN disponibilidad d ON d.id = c.disponibilidad_id
                       WHERE c.estudiante_id = ? AND c.estado = 'Confirmada' AND d.fecha = ?
                         AND d.hora_inicio < ? AND d.hora_fin > ?`, [estudianteId, fecha, horaFin, horaInicio]);
    }
    crearCita(c) {
      return this.ejecutar(`INSERT INTO citas (disponibilidad_id, estudiante_id, materia_id, motivo, estado, creada_en, actualizada_en, actualizada_por)
                            VALUES (?,?,?,?,'Confirmada',?,?,?)`,
        [c.disponibilidad_id, c.estudiante_id, c.materia_id, c.motivo, c.creada_en, c.creada_en, c.estudiante_id]);
    }
    citaDetalle(id) {
      return this.uno(`SELECT c.*, d.fecha, d.hora_inicio, d.hora_fin, d.modalidad, d.asesor_id,
                              a.nombre AS asesor, e.nombre AS estudiante, m.nombre AS materia
                       FROM citas c
                       JOIN disponibilidad d ON d.id = c.disponibilidad_id
                       JOIN usuarios a ON a.id = d.asesor_id
                       JOIN usuarios e ON e.id = c.estudiante_id
                       JOIN materias m ON m.id = c.materia_id
                       WHERE c.id = ?`, [id]);
    }
    actualizarEstadoCita(id, estado, nota, fecha, usuarioId) {
      this.db.run('UPDATE citas SET estado = ?, nota = COALESCE(?, nota), actualizada_en = ?, actualizada_por = ? WHERE id = ?',
        [estado, nota, fecha, usuarioId, id]);
    }
    citasDeEstudiante(estudianteId) {
      return this.todos(`SELECT c.*, d.fecha, d.hora_inicio, d.hora_fin, d.modalidad, a.nombre AS asesor, m.nombre AS materia
                         FROM citas c JOIN disponibilidad d ON d.id = c.disponibilidad_id
                         JOIN usuarios a ON a.id = d.asesor_id JOIN materias m ON m.id = c.materia_id
                         WHERE c.estudiante_id = ? ORDER BY d.fecha DESC, d.hora_inicio DESC`, [estudianteId]);
    }
    citasDeAsesor(asesorId) {
      return this.todos(`SELECT c.*, d.fecha, d.hora_inicio, d.hora_fin, d.modalidad, e.nombre AS estudiante, m.nombre AS materia
                         FROM citas c JOIN disponibilidad d ON d.id = c.disponibilidad_id
                         JOIN usuarios e ON e.id = c.estudiante_id JOIN materias m ON m.id = c.materia_id
                         WHERE d.asesor_id = ? ORDER BY d.fecha DESC, d.hora_inicio DESC`, [asesorId]);
    }
    todasLasCitas() {
      return this.todos(`SELECT c.*, d.fecha, d.hora_inicio, d.modalidad, a.nombre AS asesor, e.nombre AS estudiante, m.nombre AS materia
                         FROM citas c JOIN disponibilidad d ON d.id = c.disponibilidad_id
                         JOIN usuarios a ON a.id = d.asesor_id JOIN usuarios e ON e.id = c.estudiante_id
                         JOIN materias m ON m.id = c.materia_id ORDER BY d.fecha DESC, d.hora_inicio DESC`);
    }

    // ---------- reportes ----------
    demandaPor(campo, desde, hasta) {
      const grupo = campo === 'asesor' ? 'a.nombre' : 'm.nombre';
      return this.todos(`SELECT ${grupo} AS nombre,
                           COUNT(*) AS total,
                           SUM(c.estado = 'Confirmada') AS confirmadas,
                           SUM(c.estado = 'Realizada') AS realizadas,
                           SUM(c.estado = 'No asistió') AS no_asistio,
                           SUM(c.estado = 'Cancelada') AS canceladas
                         FROM citas c JOIN disponibilidad d ON d.id = c.disponibilidad_id
                         JOIN usuarios a ON a.id = d.asesor_id JOIN materias m ON m.id = c.materia_id
                         WHERE d.fecha BETWEEN ? AND ?
                         GROUP BY ${grupo} ORDER BY total DESC, nombre`, [desde, hasta]);
    }
    contarCitasEnRango(desde, hasta) {
      return this.uno(`SELECT COUNT(*) AS n FROM citas c JOIN disponibilidad d ON d.id = c.disponibilidad_id
                       WHERE d.fecha BETWEEN ? AND ?`, [desde, hasta]).n;
    }

    // ---------- notificaciones ----------
    crearNotificacion(n) {
      return this.ejecutar(`INSERT INTO notificaciones (usuario_id, cita_id, tipo, asunto, cuerpo, programada_para, enviada_en)
                            VALUES (?,?,?,?,?,?,?)`,
        [n.usuario_id, n.cita_id || null, n.tipo, n.asunto, n.cuerpo, n.programada_para, n.enviada_en || null]);
    }
    notificacionesPendientesHasta(fecha) {
      return this.todos('SELECT * FROM notificaciones WHERE enviada_en IS NULL AND programada_para <= ?', [fecha]);
    }
    marcarEnviada(id, fecha) { this.db.run('UPDATE notificaciones SET enviada_en = ? WHERE id = ?', [fecha, id]); }
    anularRecordatorios(citaId) {
      this.db.run("DELETE FROM notificaciones WHERE cita_id = ? AND tipo = 'Recordatorio' AND enviada_en IS NULL", [citaId]);
    }
    notificacionesDe(usuarioId) {
      return this.todos(`SELECT * FROM notificaciones WHERE usuario_id = ? AND enviada_en IS NOT NULL
                         ORDER BY enviada_en DESC, id DESC`, [usuarioId]);
    }
    todasLasNotificaciones() {
      return this.todos(`SELECT n.*, u.nombre AS destinatario, u.correo FROM notificaciones n JOIN usuarios u ON u.id = n.usuario_id
                         ORDER BY COALESCE(n.enviada_en, n.programada_para) DESC, n.id DESC`);
    }
    recordatoriosDeCita(citaId) {
      return this.todos("SELECT * FROM notificaciones WHERE cita_id = ? AND tipo = 'Recordatorio'", [citaId]);
    }

    // ---------- lista de espera ----------
    unirseEspera(e) {
      return this.ejecutar(`INSERT INTO lista_espera (disponibilidad_id, estudiante_id, materia_id, creada_en) VALUES (?,?,?,?)`,
        [e.disponibilidad_id, e.estudiante_id, e.materia_id, e.creada_en]);
    }
    esperaDe(bloqueId, estudianteId) {
      return this.uno("SELECT * FROM lista_espera WHERE disponibilidad_id = ? AND estudiante_id = ? AND estado IN ('Esperando','Notificado')",
        [bloqueId, estudianteId]);
    }
    siguienteEnEspera(bloqueId) {
      return this.uno("SELECT * FROM lista_espera WHERE disponibilidad_id = ? AND estado = 'Esperando' ORDER BY creada_en, id LIMIT 1", [bloqueId]);
    }
    notificadoEnEspera(bloqueId) {
      return this.uno("SELECT * FROM lista_espera WHERE disponibilidad_id = ? AND estado = 'Notificado' LIMIT 1", [bloqueId]);
    }
    esperasNotificadasAntesDe(fecha) {
      return this.todos("SELECT * FROM lista_espera WHERE estado = 'Notificado' AND notificado_en <= ?", [fecha]);
    }
    actualizarEspera(id, estado, notificadoEn) {
      this.db.run('UPDATE lista_espera SET estado = ?, notificado_en = COALESCE(?, notificado_en) WHERE id = ?', [estado, notificadoEn || null, id]);
    }
    esperasDeEstudiante(estudianteId) {
      return this.todos(`SELECT le.*, d.fecha, d.hora_inicio, u.nombre AS asesor, m.nombre AS materia
                         FROM lista_espera le JOIN disponibilidad d ON d.id = le.disponibilidad_id
                         JOIN usuarios u ON u.id = d.asesor_id JOIN materias m ON m.id = le.materia_id
                         WHERE le.estudiante_id = ? ORDER BY le.creada_en DESC`, [estudianteId]);
    }

    // ---------- bitácora ----------
    registrar(usuarioId, accion, detalle, fecha) {
      this.db.run('INSERT INTO bitacora (usuario_id, accion, detalle, fecha) VALUES (?,?,?,?)', [usuarioId, accion, detalle, fecha]);
    }
    bitacora(limite = 100) {
      return this.todos(`SELECT b.*, u.nombre FROM bitacora b LEFT JOIN usuarios u ON u.id = b.usuario_id
                         ORDER BY b.id DESC LIMIT ?`, [limite]);
    }
  }

  /** Abre la base persistida en el navegador (localStorage) o crea una nueva. */
  async function abrirPersistente() {
    const S = await cargarMotor();
    const guardada = localStorage.getItem(CLAVE_ALMACEN);
    const db = guardada ? new S.Database(deBase64(guardada)) : new S.Database();
    const repo = new Repositorio(db, () => localStorage.setItem(CLAVE_ALMACEN, aBase64(db.export())));
    return { repo, nueva: !guardada };
  }

  /** Base en memoria, sin persistencia (usada por las pruebas automatizadas). */
  async function abrirEnMemoria() {
    const S = await cargarMotor();
    return new Repositorio(new S.Database(), null);
  }

  function borrarPersistente() { localStorage.removeItem(CLAVE_ALMACEN); }

  global.Datos = { abrirPersistente, abrirEnMemoria, borrarPersistente, Repositorio, ESQUEMA };
})(window);
