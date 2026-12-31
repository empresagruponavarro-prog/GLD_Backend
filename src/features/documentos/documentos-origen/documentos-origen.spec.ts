import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DB, type Database } from '../../../prisma/prisma.module.js';
import { AlmacenSql } from '../../almacen/shared/almacen-sql.js';
import { DocumentosOrigenController } from './documentos-origen.controller.js';
import { InventarioLedger } from '../../almacen/shared/inventario-ledger.js';
import { DocumentosOrigenHandler } from './documentos-origen.handler.js';

/** Los descuentos al contratista corren en SQL: los prueba `test/deducibles-contratista.e2e-spec.ts`. */
vi.mock('../../valorizaciones/shared/deductivo-de-origen.js', () => ({
  anularDeductivoDeOrden: vi.fn(),
  contratoParaOrden: vi.fn(),
  descuentoDeOrden: vi.fn().mockResolvedValue(null),
  leerOrdenGasto: vi.fn(),
  sincronizarDeductivoDeOrden: vi.fn(),
}));

describe('documentos-origen', () => {
  let controller: DocumentosOrigenController;
  const all = vi.fn();
  const aggregate = vi.fn();
  const create = vi.fn();
  const update = vi.fn();
  const ordenCompraFirst = vi.fn();
  const faseAll = vi.fn();
  const faseFirst = vi.fn();
  const detalleCreate = vi.fn();
  const detalleDelete = vi.fn();
  const detalleAll = vi.fn();
  const productoAll = vi.fn();
  const centroAll = vi.fn();
  const centroFirst = vi.fn();
  const categoriaFirst = vi.fn();
  const anexoFirst = vi.fn();
  const sqlRows = vi.fn();
  const siguienteNumero = vi.fn();

  const row = {
    id: 1,
    id_oc: 'OC-001',
    tipo_costo: 'DIRECTO',
    tipo_oc: 'PRODUCTO',
    numero_oc: '0001-2026',
    id_centro_costo: 884,
    id_categoria: 3,
    id_fase: 7,
    periodo: '2026',
    mes: 'ENERO',
    id_anexo: 10,
    fecha_emision: '2026-01-15T00:00:00.000Z',
    forma_pago: 'CREDITO',
    moneda_id: 'PEN',
    moneda_simbolo: 'S/',
    monto: '1000.00',
    igv: '180.00',
    renta_4ta: '0.00',
    dscto_compras: '0.00',
    dscto_intervencion: '0.00',
    dscto_otros: '0.00',
    total: '1180.00',
    comentarios: 'ok',
    oc_pdf: 'oc-001.pdf',
    usuario: 'admin@luadag.com',
    fecha_creacion: '2026-01-15T00:00:00.000Z',
    hora_creacion: '10:30',
    cotizacion: 'COT-001',
    id_requerimiento: null,
    id_ppto_paquete: null,
    porcentaje_deducible: null,
    id_contrato_deducible: null,
  };

  const listResponse = {
    ...row,
    nombre_centro_costo: 'CENTRO X',
    nombre_categoria: null,
    nombre_fase: 'OBRA GRUESA',
    nombre_anexo: null,
    numero_requerimiento: null,
    estado_recepcion: 'SIN_BIENES',
    nombre_paquete: null,
    descuento: null,
    detalles: [],
  };
  const itemResponse = {
    ...row,
    nombre_centro_costo: 'CENTRO X',
    nombre_categoria: 'MATERIALES',
    nombre_fase: 'OBRA GRUESA',
    nombre_paquete: null,
    descuento: null,
    nombre_anexo: 'ACME S.A.C.',
    numero_requerimiento: null,
    estado_recepcion: 'SIN_BIENES',
    detalles: [],
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    sqlRows.mockResolvedValue([]);
    siguienteNumero.mockImplementation(async (_tx: unknown, serie: string) => `${serie}-000013`);

    faseAll.mockResolvedValue([{ id: 7, FaseProyecto: 'OBRA GRUESA' }]);
    faseFirst.mockResolvedValue({ id: 7, FaseProyecto: 'OBRA GRUESA' });
    ordenCompraFirst.mockResolvedValue(row);
    detalleAll.mockResolvedValue([]);
    detalleDelete.mockResolvedValue(undefined);
    productoAll.mockResolvedValue([]);
    centroAll.mockResolvedValue([{ id: 884, centro_costo: 'CENTRO X' }]);
    centroFirst.mockResolvedValue({ id: 884, centro_costo: 'CENTRO X' });
    categoriaFirst.mockResolvedValue({ id: 3, codigo: 'MAT', descripcion: 'MATERIALES' });
    anexoFirst.mockResolvedValue({ id: 10, Anexo: 'ACME S.A.C.', NombreComercial: 'ACME' });

    const dbMock = {
      orm: {
        public: {
          OrdenCompra: {
            orderBy: vi.fn(() => ({
              aggregate,
              where: vi.fn(() => ({
                aggregate,
                limit: vi.fn(() => ({ offset: vi.fn(() => ({ all })) })),
              })),
              limit: vi.fn(() => ({ offset: vi.fn(() => ({ all })) })),
            })),
            create,
            first: ordenCompraFirst,
            where: vi.fn(() => ({ update, all, delete: vi.fn() })),
          },
          OrdenCompraDetalle: {
            create: detalleCreate,
            where: vi.fn(() => ({
              delete: detalleDelete,
              orderBy: vi.fn(() => ({ all: detalleAll })),
            })),
          },
          producto: {
            where: vi.fn(() => ({ all: productoAll })),
          },
          CentroCostos: {
            where: vi.fn(() => ({ all: centroAll })),
            first: centroFirst,
          },
          categoria: {
            first: categoriaFirst,
          },
          Anexos: {
            first: anexoFirst,
            where: vi.fn(() => ({ all: vi.fn().mockResolvedValue([]) })),
          },
          unidad_medida: { where: vi.fn(() => ({ all: vi.fn().mockResolvedValue([]) })) },
          ppto_Fases: {
            where: vi.fn(() => ({ all: faseAll })),
            first: faseFirst,
          },
        },
      },
    } as unknown as Database;
    // La transaccion reutiliza el mismo ORM simulado.
    (dbMock as unknown as { transaction: unknown }).transaction = vi.fn(
      async (cb: (tx: unknown) => Promise<unknown>) => cb({ orm: (dbMock as unknown as { orm: unknown }).orm }),
    );

    const moduleRef = await Test.createTestingModule({
      controllers: [DocumentosOrigenController],
      providers: [
        DocumentosOrigenHandler,
        { provide: DB, useValue: dbMock },
        { provide: AlmacenSql, useValue: { rows: sqlRows, run: vi.fn() } },
        { provide: InventarioLedger, useValue: { siguienteNumero } },
      ],
    }).compile();

    controller = moduleRef.get(DocumentosOrigenController);
  });

  it('lista los documentos de origen paginado', async () => {
    all.mockResolvedValue([row]);
    aggregate.mockResolvedValue({ total: 5 });
    await expect(controller.list({ page: 1, pageSize: 10 })).resolves.toEqual({
      data: [listResponse],
      page: 1,
      pageSize: 10,
      total: 5,
      totalPages: 1,
    });
  });

  it('aplica filtros de busqueda y relaciones', async () => {
    all.mockResolvedValue([row]);
    aggregate.mockResolvedValue({ total: 1 });
    await expect(
      controller.list({
        search: 'OC-001',
        tipo_oc: 'PRODUCTO',
        periodo: '2026',
        mes: 'ENERO',
        id_centro_costo: 884,
        id_categoria: 3,
        id_fase: 7,
        id_anexo: 10,
      }),
    ).resolves.toEqual({
      data: [listResponse],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    });
  });

  it('crea un documento de origen', async () => {
    create.mockResolvedValue(row);
    await expect(
      controller.create({ id_oc: 'OC-001', id_centro_costo: 884 }),
    ).resolves.toEqual(itemResponse);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id_oc: 'OC-001',
        id_centro_costo: 884,
        monto: '0.00',
        total: '0.00',
      }),
    );
  });

  it('numera la OC registrada a mano con la serie OC y la guarda en numero_oc y numero_documento', async () => {
    create.mockResolvedValue(row);
    await controller.create({ id_oc: '', id_centro_costo: 884 });
    expect(siguienteNumero).toHaveBeenCalledWith(expect.anything(), 'OC');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ numero_oc: 'OC-000013', numero_documento: 'OC-000013', clase_documento: 'ORDEN_COMPRA' }),
    );
  });

  it('numera la orden de servicio con la serie OS', async () => {
    create.mockResolvedValue(row);
    await controller.create({ tipo_oc: 'SERVICIO', id_centro_costo: 884 });
    expect(siguienteNumero).toHaveBeenCalledWith(expect.anything(), 'OS');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ numero_oc: 'OS-000013', numero_documento: 'OS-000013', clase_documento: 'ORDEN_SERVICIO' }),
    );
  });

  it('ignora el numero_oc que mande el cliente: el número lo pone el servidor', async () => {
    create.mockResolvedValue(row);
    const dto = { id_centro_costo: 884, numero_oc: 'ZZ-0001' } as unknown as Parameters<typeof controller.create>[0];
    await controller.create(dto);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ numero_oc: 'OC-000013' }));
  });

  it('crea documento con detalles y calcula monto y total', async () => {
    create.mockResolvedValue(row);
    productoAll.mockResolvedValue([
      { id: 1, codigo: 'P1', descripcion: 'PRODUCTO 1', tipo_producto: 'PRODUCTO' },
      { id: 2, codigo: 'P2', descripcion: 'PRODUCTO 2', tipo_producto: 'PRODUCTO' },
    ]);
    detalleCreate
      .mockResolvedValueOnce({
        id: 11,
        ProductoCodigo: 'P1',
        TipoProducto: 'PRODUCTO',
        Cantidad: '2.00',
        Precio: '100.00',
        monto: '200.00',
      })
      .mockResolvedValueOnce({
        id: 12,
        ProductoCodigo: 'P2',
        TipoProducto: 'PRODUCTO',
        Cantidad: '3.00',
        Precio: '50.50',
        monto: '151.50',
      });

    detalleAll.mockResolvedValue([
      { id: 11, ProductoCodigo: 'P1', TipoProducto: 'PRODUCTO', Cantidad: '2.00', Precio: '100.00', monto: '200.00', id_requerimiento_detalle: null },
      { id: 12, ProductoCodigo: 'P2', TipoProducto: 'PRODUCTO', Cantidad: '3.00', Precio: '50.50', monto: '151.50', id_requerimiento_detalle: null },
    ]);

    const result = await controller.create({
      id_oc: 'OC-002',
      igv: 18,
      dscto_compras: 10,
      detalles: [
        { id_producto: 1, cantidad: 2, precio: 100 },
        { id_producto: 2, cantidad: 3, precio: 50.5 },
      ],
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        monto: '351.50',
        igv: '18.00',
        dscto_compras: '10.00',
        total: '369.50',
      }),
    );
    expect(result.detalles).toHaveLength(2);
    expect(result.detalles[0].producto_descripcion).toBe('PRODUCTO 1');
  });

  it('obtiene un documento de origen por id con nombres resueltos', async () => {
    await expect(controller.getById(1)).resolves.toEqual(itemResponse);
  });

  it('lista el detalle de documentos por centro de costo y fase', async () => {
    all.mockResolvedValue([row]);
    detalleAll.mockResolvedValue([
      {
        id: 682,
        ProductoCodigo: 'c3b626f6',
        TipoProducto: 'PRODUCTO',
        Cantidad: '4.00',
        Precio: '44.00',
        monto: '176.00',
        id_orden_compra: 1,
      },
    ]);
    productoAll.mockResolvedValue([
      { id: 8395, codigo: 'c3b626f6', descripcion: 'CEMENTO', tipo_producto: 'PRODUCTO' },
    ]);

    const result = await controller.listDetallePorFase({ id_centro_costo: 884, id_fase: 7 });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id_documento: 1,
      id_detalle: 682,
      id_producto: 8395,
      producto_descripcion: 'CEMENTO',
      nombre_centro_costo: 'CENTRO X',
      nombre_fase: 'OBRA GRUESA',
      cantidad: '4.00',
      precio: '44.00',
      monto: '176.00',
    });
  });

  it('actualiza un documento de origen', async () => {
    update.mockResolvedValue(row);
    await expect(controller.update(1, { comentarios: 'ok' })).resolves.toEqual(itemResponse);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ comentarios: 'ok' }));
  });

  it('responde 404 al actualizar uno inexistente', async () => {
    ordenCompraFirst.mockResolvedValueOnce(null);
    await expect(controller.update(99, { comentarios: 'X' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('responde 404 al obtener uno inexistente', async () => {
    ordenCompraFirst.mockResolvedValueOnce(null);
    await expect(controller.getById(99)).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('desde un requerimiento (FUR)', () => {
    const detalleFur = { id_producto: 1, cantidad: 2, precio: 10, id_requerimiento_detalle: 12 };

    it('rechaza id_requerimiento_detalle en una OC sin requerimiento', async () => {
      await expect(controller.create({ detalles: [detalleFur] })).rejects.toBeInstanceOf(BadRequestException);
      expect(create).not.toHaveBeenCalled();
    });

    it('rechaza un requerimiento que no esta APROBADO', async () => {
      sqlRows.mockResolvedValueOnce([{ id: 5, estado: 'ENVIADO', id_centro_costo: 884, id_fase: null }]);
      await expect(controller.create({ id_requerimiento: 5, detalles: [detalleFur] })).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(create).not.toHaveBeenCalled();
    });

    it('rechaza un requerimiento inexistente', async () => {
      await expect(controller.create({ id_requerimiento: 5, detalles: [detalleFur] })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('exige id_requerimiento_detalle en cada linea', async () => {
      sqlRows.mockResolvedValueOnce([{ id: 5, estado: 'APROBADO', id_centro_costo: 884, id_fase: null }]);
      await expect(
        controller.create({ id_requerimiento: 5, detalles: [{ id_producto: 1, cantidad: 1, precio: 1 }] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rechaza una cantidad que supera el saldo aprobado', async () => {
      productoAll.mockResolvedValue([{ id: 1, codigo: 'P1', descripcion: 'P1', tipo_producto: 'PRODUCTO' }]);
      sqlRows
        .mockResolvedValueOnce([{ id: 5, estado: 'APROBADO', id_centro_costo: 884, id_fase: null }])
        .mockResolvedValueOnce([
          { id: 12, id_requerimiento: 5, id_producto: 1, aprobada: '5', ordenado: '4', cabe: false },
        ]);
      await expect(controller.create({ id_requerimiento: 5, detalles: [detalleFur] })).rejects.toThrow(/saldo aprobado/);
      expect(create).not.toHaveBeenCalled();
    });

    it('rechaza una linea que corresponde a otro producto', async () => {
      sqlRows
        .mockResolvedValueOnce([{ id: 5, estado: 'APROBADO', id_centro_costo: 884, id_fase: null }])
        .mockResolvedValueOnce([
          { id: 12, id_requerimiento: 5, id_producto: 99, aprobada: '5', ordenado: '0', cabe: true },
        ]);
      await expect(controller.create({ id_requerimiento: 5, detalles: [detalleFur] })).rejects.toThrow(/otro producto/);
    });

    it('crea la OC vinculada y hereda centro de costo y fase del FUR', async () => {
      productoAll.mockResolvedValue([{ id: 1, codigo: 'P1', descripcion: 'P1', tipo_producto: 'PRODUCTO' }]);
      create.mockResolvedValue({ ...row, id_requerimiento: 5 });
      ordenCompraFirst.mockResolvedValue({ ...row, id_requerimiento: 5 });
      detalleCreate.mockResolvedValue({
        id: 11,
        ProductoCodigo: 'P1',
        TipoProducto: 'PRODUCTO',
        Cantidad: '2.00',
        Precio: '10.00',
        monto: '20.00',
        id_requerimiento_detalle: 12,
      });
      sqlRows
        .mockResolvedValueOnce([{ id: 5, estado: 'APROBADO', id_centro_costo: 111, id_fase: 7 }])
        .mockResolvedValueOnce([
          { id: 12, id_requerimiento: 5, id_producto: 1, aprobada: '5', ordenado: '0', cabe: true },
        ]);

      await controller.create({ id_requerimiento: 5, detalles: [detalleFur] });

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ id_requerimiento: 5, id_centro_costo: 111, id_fase: 7 }),
      );
      expect(detalleCreate).toHaveBeenCalledWith(
        expect.objectContaining({ id_producto: 1, id_requerimiento_detalle: 12 }),
      );
    });

    it('no permite cambiar el requerimiento de una OC', async () => {
      ordenCompraFirst.mockResolvedValue({ ...row, id_requerimiento: 5 });
      await expect(controller.update(1, { id_requerimiento: 6 })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('con recepciones en almacen', () => {
    it('no permite reemplazar el detalle', async () => {
      productoAll.mockResolvedValue([{ id: 1, codigo: 'P1', descripcion: 'P1', tipo_producto: 'PRODUCTO' }]);
      sqlRows.mockResolvedValueOnce([{ id: 1 }]).mockResolvedValueOnce([{ existe: true }]);
      await expect(
        controller.update(1, { detalles: [{ id_producto: 1, cantidad: 1, precio: 1 }] }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(update).not.toHaveBeenCalled();
    });

    it('no permite eliminar la OC', async () => {
      sqlRows.mockResolvedValueOnce([{ id: 1 }]).mockResolvedValueOnce([{ existe: true }]);
      await expect(controller.delete(1)).rejects.toBeInstanceOf(ConflictException);
    });

    it('elimina la OC sin recepciones ni pagos', async () => {
      sqlRows
        .mockResolvedValueOnce([{ id: 1 }])
        .mockResolvedValueOnce([{ existe: false }])
        .mockResolvedValueOnce([{ existe: false }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ comprobantes: false, conformidad: false }]);
      await expect(controller.delete(1)).resolves.toEqual({ deleted: true, id: 1 });
    });

    it('no permite eliminar una orden con comprobantes (aunque estén anulados) ni una OS con conformidad (plan 20, F6)', async () => {
      sqlRows
        .mockResolvedValueOnce([{ id: 1 }])
        .mockResolvedValueOnce([{ existe: false }])
        .mockResolvedValueOnce([{ existe: false }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ comprobantes: true, conformidad: false }]);
      await expect(controller.delete(1)).rejects.toMatchObject({ response: { codigo: 'ORDEN_CON_COMPROBANTES' } });
      sqlRows
        .mockResolvedValueOnce([{ id: 1 }])
        .mockResolvedValueOnce([{ existe: false }])
        .mockResolvedValueOnce([{ existe: false }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ comprobantes: false, conformidad: true }]);
      await expect(controller.delete(1)).rejects.toMatchObject({ response: { codigo: 'ORDEN_CON_CONFORMIDAD' } });
    });

    it('no permite eliminar una OC con pagos o programaciones, aunque no tenga recepciones', async () => {
      sqlRows
        .mockResolvedValueOnce([{ id: 1 }])
        .mockResolvedValueOnce([{ existe: false }])
        .mockResolvedValueOnce([{ existe: true }]);
      await expect(controller.delete(1)).rejects.toThrow(/pagos o programaciones/);
    });

    it('no permite cambiar el IGV de una OC con pagos o programaciones', async () => {
      // 1.º bloqueo de la OC, 2.º ¿tiene contrato de valorización? (no), 3.º ¿tiene pagos o programaciones? (sí)
      sqlRows.mockResolvedValueOnce([{ id: 1 }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ existe: true }]);
      await expect(controller.update(1, { igv: 10 })).rejects.toThrow(/pagos o programaciones/);
      expect(update).not.toHaveBeenCalled();
    });
  });
});
