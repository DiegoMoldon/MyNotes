# MyNotes

Notas, ideas y tareas con dictado. App web instalable, sin servidor propio: las notas viven en el dispositivo (IndexedDB) y funcionan sin conexión.

- `public/core.js`: fechas en español e inglés, clasificación, calendario y mezcla de cambios (sin DOM ni red).
- `public/rich.js` y `public/blocks.js`: notas con títulos, listas, casillas y tablas (se guardan como Markdown) y su editor.
- `public/ai.js`: instrucciones, esquema y llamada a la IA (Groq, con la clave de cada persona guardada en su dispositivo).
- `public/transcribe.js`: voz a texto con Gemini Transcribe (clave de cada persona, guardada en su dispositivo).
- `public/prosemirror.js`: motor del editor, generado con `npm install && npm run build` a partir de `src/prosemirror.js`. No se edita a mano.
- `public/sync.js`: sincronización cifrada (PBKDF2 y AES-GCM) contra un repositorio privado de GitHub.
- `public/app.js`: interfaz. `public/sw.js`: funcionamiento sin conexión; **cambia `V` en cada publicación**.
- `npm test`: pruebas. Para probar en local: `python3 -m http.server -d public`.

Este repositorio es público: aquí no va ninguna nota, token ni contraseña.
