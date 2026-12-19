# UTEG Asesorías

Sistema de control de asesorías y citas académicas para estudiantes de Centro Universitario UTEG.
Proyecto final de **Ingeniería de Software (INGE-00031-1251)** — Victor Omar Reyes de la Rosa (U99408128).
Profesor: Julio César Cosgalla Escalante · Diciembre de 2026.

El prototipo permite a los estudiantes buscar horarios, reservar, cancelar y reprogramar asesorías;
a los asesores, publicar disponibilidad y registrar asistencia; y a coordinación, consultar el reporte de demanda.

## Cómo ejecutarlo

1. Abrir `prototipo/index.html` en Microsoft Edge o Google Chrome (la primera carga necesita internet para descargar sql.js).
2. Iniciar sesión con una cuenta de demostración (contraseña `Uteg2026!`):
   - Estudiante: `sofia.hernandez@uteg.edu.mx`
   - Asesor: `carlos.ruiz@uteg.edu.mx`
   - Coordinación: `coordinacion@uteg.edu.mx`
3. Pruebas automatizadas: abrir `prototipo/pruebas.html` (25 casos, resultado en ~1 s).

Los datos son ficticios y se guardan solo en el navegador (localStorage).

## Tecnología

- JavaScript (ES2020), HTML5 y CSS3, sin frameworks.
- SQLite 3 en el navegador mediante [sql.js](https://github.com/sql-js/sql.js) (WebAssembly).
- Arquitectura en tres capas: `app.js` (presentación) → `servicios.js` (reglas de negocio) → `datos.js` (repositorio SQL).

## Resultados

| Indicador | Meta | Medido |
|---|---|---|
| Casos de prueba aprobados | 100 % | 25 de 25 |
| Cobertura de líneas, capa de negocio | ≥ 70 % | 95.0 % |
| p95 de consulta de disponibilidad (3,605 bloques) | < 2 s | 1.2 ms |
| Citas duplicadas | 0 | 0 |

## Estructura

| Carpeta | Contenido |
|---|---|
| `prototipo/` | Código fuente del prototipo y página de pruebas |
| `diseno/` | Diagramas UML y entidad-relación (SVG) |
| `pruebas/` | Evidencia de las ejecuciones, cobertura y prueba de la interfaz |
| `informe/` | Informe final (PDF/DOCX) y documentación técnica completa |
| `presentacion/` | Presentación final (PPTX/PDF) |
