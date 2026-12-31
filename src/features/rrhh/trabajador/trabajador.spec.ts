import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Database } from '../../../prisma/prisma.module.js';
import { TrabajadorHandler } from './trabajador.handler.js';

function crearMockDb(anexo: { id: number; tipoAnexo: string | null } | null, enUso: Partial<Record<string, unknown>> = {}) {
  const deleteFn = vi.fn().mockResolvedValue(anexo);
  const collection = (tabla: string) => ({
    where: () => ({
      first: vi.fn().mockResolvedValue(enUso[tabla] ?? null),
      delete: tabla === 'Anexos' ? deleteFn : vi.fn(),
    }),
    first: vi.fn().mockResolvedValue(tabla === 'Anexos' ? anexo : (enUso[tabla] ?? null)),
  });

  const publicTables = new Proxy(
    {},
    {
      get: (_t, prop: string) => collection(prop),
    },
  );
  const db = { orm: { public: publicTables } } as unknown as Database;
  return { db, deleteFn };
}

describe('TrabajadorHandler.remove', () => {
  it('elimina un trabajador sin registros asociados', async () => {
    const { db, deleteFn } = crearMockDb({ id: 10, tipoAnexo: 'Trabajador' });
    const handler = new TrabajadorHandler(db);

    await handler.remove(10);

    expect(deleteFn).toHaveBeenCalledTimes(1);
  });

  it('lanza NotFoundException si no existe o si es Proveedor', async () => {
    const inexistente = new TrabajadorHandler(crearMockDb(null).db);
    await expect(inexistente.remove(999)).rejects.toBeInstanceOf(NotFoundException);

    const proveedor = new TrabajadorHandler(crearMockDb({ id: 5, tipoAnexo: 'Proveedor' }).db);
    await expect(proveedor.remove(5)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lanza ConflictException con los motivos cuando el trabajador está en uso y no elimina', async () => {
    const { db, deleteFn } = crearMockDb(
      { id: 12, tipoAnexo: 'Trabajador' },
      { Usuarios: { id: 'u1' }, activo_fijo: { id: 1 }, caja_fondo: { id: 2 } },
    );
    const handler = new TrabajadorHandler(db);

    await expect(handler.remove(12)).rejects.toThrow(ConflictException);
    await expect(handler.remove(12)).rejects.toThrow(/usuario del sistema.*equipos asignados.*caja chica/i);
    expect(deleteFn).not.toHaveBeenCalled();
  });
});
