/** Guía de remisión que no se repite entre recepciones (RN-17: no se repite un comprobante vigente del mismo proveedor). */
let contador = 0;
export function guiaUnica(): string {
  contador += 1;
  return `T${String(Math.floor(Math.random() * 900) + 100)}-${String(Date.now()).slice(-8)}${contador}`.slice(0, 30);
}
