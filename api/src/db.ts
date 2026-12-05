import pg from 'pg';
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
export const q = <T = any>(sql: string, params: unknown[] = []) => pool.query(sql, params).then(r => r.rows as T[]);
