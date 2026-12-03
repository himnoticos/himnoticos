// Almacén en disco de las fichas de resumen del chat: un archivo de texto con una ficha (JSON) por línea.
// En Railway vive en el volumen del servicio, que es lo único que sobrevive a un redespliegue.

import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DAY = 24 * 60 * 60 * 1000;

export function createFileStore({ dir, days = 90, now = Date.now }) {
  const file = path.join(dir, 'fichas.jsonl');
  const stateFile = path.join(dir, 'estado.json');   // anotaciones del servidor: qué informe se ha enviado ya

  // Las operaciones van en fila, de una en una, para que dos fichas no se mezclen en el archivo
  let queue = Promise.resolve();
  const inTurn = task => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };

  async function read() {
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const fichas = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const ficha = JSON.parse(line);
        if (ficha && Number.isFinite(Date.parse(ficha.fecha))) fichas.push(ficha);
      } catch { /* línea dañada (por ejemplo, un corte a media escritura): se ignora */ }
    }
    return fichas;
  }

  return {
    file,

    /** Comprueba que se puede escribir en la carpeta. Se llama al arrancar. */
    ready: () => inTurn(async () => {
      await mkdir(dir, { recursive: true });
      await appendFile(file, '');
    }),

    add: ficha => inTurn(async () => {
      await mkdir(dir, { recursive: true });
      await appendFile(file, `${JSON.stringify(ficha)}\n`);
    }),

    /** Fichas entre dos momentos, en milisegundos: `desde` incluido, `hasta` excluido. */
    list: ({ desde = 0, hasta = Infinity } = {}) => inTurn(async () => (await read()).filter(ficha => {
      const t = Date.parse(ficha.fecha);
      return t >= desde && t < hasta;
    })),

    /** Lo anotado hasta ahora (objeto vacío si aún no hay nada). */
    state: () => inTurn(async () => {
      try {
        const data = JSON.parse(await readFile(stateFile, 'utf8'));
        return data && typeof data === 'object' ? data : {};
      } catch (error) {
        if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
        throw error;
      }
    }),

    saveState: state => inTurn(async () => {
      await mkdir(dir, { recursive: true });
      const tmp = `${stateFile}.tmp`;
      await writeFile(tmp, JSON.stringify(state));
      await rename(tmp, stateFile);
    }),

    /** Borra las fichas con más de `days` días. Devuelve cuántas ha borrado. */
    purge: () => inTurn(async () => {
      const all = await read();
      const limit = now() - days * DAY;
      const keep = all.filter(ficha => Date.parse(ficha.fecha) >= limit);
      if (keep.length === all.length) return 0;
      // Se escribe aparte y se cambia de golpe, para no dejar el archivo a medias si algo falla
      const tmp = `${file}.tmp`;
      await writeFile(tmp, keep.map(ficha => `${JSON.stringify(ficha)}\n`).join(''));
      await rename(tmp, file);
      return all.length - keep.length;
    }),
  };
}
