import pg from 'pg';

/**
 * Los e2e que liquidan una obra no prueban los costos de Gerencia: el requisito `COSTOS` (plan 18, RN-15) exige cerrar los meses desde el
 * inicio de la obra, y el mes en curso nunca se puede cerrar. Poniendo el inicio del reparto en el futuro no hay meses que exigir.
 * Devuelve la función que restaura el valor que había.
 */
export async function sinCierreDeCostos(db: pg.Client): Promise<() => Promise<void>> {
  const antes: string | null = (await db.query(`select valor from gerencia_parametro where clave = 'reparto.mes_inicio'`)).rows[0]?.valor ?? null;
  await db.query(`insert into gerencia_parametro (clave, valor) values ('reparto.mes_inicio', '2999-01') on conflict (clave) do update set valor = excluded.valor`);
  return async () => {
    if (antes === null) await db.query(`delete from gerencia_parametro where clave = 'reparto.mes_inicio'`);
    else await db.query(`update gerencia_parametro set valor = $1 where clave = 'reparto.mes_inicio'`, [antes]);
  };
}
