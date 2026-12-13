require('dotenv').config();
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  charset: 'utf8mb4',
  timezone: '+03:30',
  dateStrings: true,
  connectionLimit: 10
});

async function q(sql, params) {
  const [rows] = await pool.query(sql, params || []);
  return rows;
}

async function one(sql, params) {
  const rows = await q(sql, params);
  return rows.length ? rows[0] : null;
}

const slash = (d) => (d ? String(d).replace(/-/g, '/') : '');

async function exec(sql, params) {
  const [r] = await pool.query(sql, params || []);
  return { affectedRows: r.affectedRows || 0, insertId: r.insertId || 0 };
}

async function tx(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

module.exports = { pool, q, one, exec, tx, slash };