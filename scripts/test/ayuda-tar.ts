import { gzipSync } from 'node:zlib';

function cab(nombre: string, tam: number, tipo: string): Buffer {
  const b = Buffer.alloc(512);
  b.write(nombre, 0, 'utf8');
  b.write('0000644\0', 100);
  b.write(`${tam.toString(8).padStart(11, '0')}\0`, 124);
  b.write(tipo, 156);
  b.write('ustar\0', 257);
  return b;
}
const relleno = (d: Buffer) => Buffer.concat([d, Buffer.alloc((512 - (d.length % 512)) % 512)]);

/** tar.gz como el de GitHub: cabecera pax global con `comment` y carpeta raíz. */
export function tarGz(archivos: Record<string, string>, comentario: string | null): Buffer {
  const partes: Buffer[] = [];
  if (comentario) {
    const reg = ` comment=${comentario}\n`;
    const linea = `${String(reg.length + String(reg.length).length)}${reg}`;
    const d = Buffer.from(linea);
    partes.push(cab('pax_global_header', d.length, 'g'), relleno(d));
  }
  for (const [ruta, c] of Object.entries(archivos)) {
    const d = Buffer.from(c);
    partes.push(cab(`dawn-1/${ruta}`, d.length, '0'), relleno(d));
  }
  partes.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(partes));
}
