import 'dotenv/config';
import pg from 'pg';

export const pool = new pg.Pool({connectionString: process.env.DATABASE_URL || 'postgresql://luvora:luvora@localhost:5432/luvora',
  ...(process.env.NODE_ENV === 'test' && process.env.LUVORA_ISOLATED_SQL === '1' ? { max: 1 } : {})});
export const query = (sql, params = []) => pool.query(sql, params);
