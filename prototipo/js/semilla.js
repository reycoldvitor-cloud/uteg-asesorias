/*
 * UTEG Asesorías — Datos de demostración (ficticios).
 * Carga usuarios, materias, disponibilidad e historial relativos a la fecha actual
 * para que el prototipo pueda demostrarse sin captura previa.
 */
(function (global) {
  'use strict';

  const CONTRASENA_DEMO = 'Uteg2026!';

  const USUARIOS = [
    { nombre: 'Coordinación Académica', correo: 'coordinacion@uteg.edu.mx', rol: 'coordinacion' },
    { nombre: 'Mtra. Laura Méndez', correo: 'laura.mendez@uteg.edu.mx', rol: 'asesor', materias: ['Cálculo diferencial', 'Estadística'] },
    { nombre: 'Ing. Carlos Ruiz', correo: 'carlos.ruiz@uteg.edu.mx', rol: 'asesor', materias: ['Programación estructurada', 'Bases de datos'] },
    { nombre: 'Lic. Ana Torres', correo: 'ana.torres@uteg.edu.mx', rol: 'asesor', materias: ['Inglés II', 'Estadística'] },
    { nombre: 'Sofía Hernández', correo: 'sofia.hernandez@uteg.edu.mx', rol: 'estudiante' },
    { nombre: 'Diego Ramírez', correo: 'diego.ramirez@uteg.edu.mx', rol: 'estudiante' },
    { nombre: 'Valeria Gómez', correo: 'valeria.gomez@uteg.edu.mx', rol: 'estudiante' },
  ];
  const MATERIAS = ['Bases de datos', 'Cálculo diferencial', 'Estadística', 'Inglés II', 'Programación estructurada'];
  const HORAS = ['09:00', '10:00', '11:30', '13:00', '16:00', '17:30'];
  const MOTIVOS = ['Dudas del tema de la semana', 'Preparación para examen parcial', 'Revisión de tarea', 'Repaso de ejercicios', 'Asesoría de proyecto'];

  async function cargar(repo, ahora) {
    const { fmt, fmtFecha, sumarMin } = global.Fechas;
    const sal = global.Seguridad.nuevaSal();
    const hash = await global.Seguridad.hashContrasena(CONTRASENA_DEMO, sal);

    repo.transaccion(() => {
      const idMateria = {};
      for (const m of MATERIAS) idMateria[m] = repo.crearMateria(m);
      const ids = {};
      for (const u of USUARIOS) {
        ids[u.correo] = repo.crearUsuario({ nombre: u.nombre, correo: u.correo, rol: u.rol, hash, sal });
        (u.materias || []).forEach((m) => repo.asignarMateria(ids[u.correo], idMateria[m]));
      }
      const asesores = USUARIOS.filter((u) => u.rol === 'asesor');
      const estudiantes = USUARIOS.filter((u) => u.rol === 'estudiante').map((u) => ids[u.correo]);

      const hoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate());
      let k = 0;
      // Historial: 6 semanas hacia atrás (para reportes e historial).
      for (let dia = -42; dia <= 14; dia++) {
        const f = new Date(hoy.getTime() + dia * 86400000);
        if (f.getDay() === 0 || f.getDay() === 6) continue; // solo días hábiles
        const fecha = fmtFecha(f);
        asesores.forEach((a, ai) => {
          HORAS.forEach((h, hi) => {
            if ((hi + ai + dia) % 3 === 0) return; // no todos los bloques se publican
            const inicio = new Date(f.getFullYear(), f.getMonth(), f.getDate(), +h.slice(0, 2), +h.slice(3));
            const hora_fin = fmt(sumarMin(inicio, 30)).slice(11);
            const bloque = repo.crearBloque({ asesor_id: ids[a.correo], fecha, hora_inicio: h, hora_fin, modalidad: (hi + ai) % 2 ? 'En línea' : 'Presencial' });
            k++;
            const pasado = inicio < ahora;
            const ocupar = pasado ? k % 5 !== 0 : k % 4 === 0;
            if (!ocupar) return;
            const materia = a.materias[(k + dia + 100) % a.materias.length];
            const est = estudiantes[(k + hi + ai) % estudiantes.length];
            const creada = fmt(sumarMin(inicio, -60 * 24 * 3));
            const citaId = repo.crearCita({ disponibilidad_id: bloque, estudiante_id: est, materia_id: idMateria[materia], motivo: MOTIVOS[k % MOTIVOS.length], creada_en: creada });
            if (pasado) {
              const estado = k % 11 === 0 ? 'Cancelada' : (k % 7 === 0 ? 'No asistió' : 'Realizada');
              repo.actualizarEstadoCita(citaId, estado, estado === 'Realizada' ? 'Se resolvieron las dudas' : null, fmt(sumarMin(inicio, 40)), ids[a.correo]);
            } else {
              const rec = sumarMin(inicio, -24 * 60);
              const cuerpo = `Recordatorio: asesoría de ${materia} con ${a.nombre}, ${fecha} a las ${h}.`;
              for (const uid of [est, ids[a.correo]]) {
                repo.crearNotificacion({ usuario_id: uid, cita_id: citaId, tipo: 'Confirmación', asunto: 'Cita confirmada', cuerpo: `Cita confirmada: ${materia} con ${a.nombre}, ${fecha} ${h}.`, programada_para: creada, enviada_en: creada });
                repo.crearNotificacion({ usuario_id: uid, cita_id: citaId, tipo: 'Recordatorio', asunto: 'Recordatorio de asesoría', cuerpo, programada_para: fmt(rec < ahora ? ahora : rec) });
              }
            }
          });
        });
      }
      repo.registrar(null, 'CARGA_DATOS_DEMO', `${k} bloques generados`, fmt(ahora));
    });
  }

  global.Semilla = { cargar, CONTRASENA_DEMO, USUARIOS };
})(window);
