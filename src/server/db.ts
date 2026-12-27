import dotenv from 'dotenv';
dotenv.config({ override: true });
import initSqlJs, { Database } from 'sql.js';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import pg from 'pg';

const { Pool } = pg;

let pgPool: pg.Pool | null = null;
let sqliteInstance: Database | null = null;

// On Vercel the project folder is read-only; only /tmp is writable.
// Note: /tmp is temporary, so for real production set DATABASE_URL (Postgres).
const DB_DIR = process.env.VERCEL
  ? path.join('/tmp', 'insightboard-data')
  : path.join(process.cwd(), 'data');
const DB_FILE = path.join(DB_DIR, 'insightboard.sqlite');

let activeMode: 'postgres' | 'sqlite' = 'sqlite';

export function getDbMode(): 'postgres' | 'sqlite' {
  return activeMode;
}

function formatPgConnectionString(rawUrl: string): string {
  let url = rawUrl.trim();
  // Match postgresql://user:pass@host:port/db
  const match = url.match(/^(postgres(?:ql)?:\/\/)([^:]+):(.*)@([^@\/]+:[0-9]+\/.*)$/);
  if (match) {
    const [, proto, user, rawPassAndExtra, hostPortDb] = match;
    let pass = rawPassAndExtra;
    if (pass.startsWith('[') && pass.endsWith(']')) {
      pass = pass.slice(1, -1);
    }
    if (!pass.includes('%')) {
      pass = encodeURIComponent(pass);
    }
    return `${proto}${user}:${pass}@${hostPortDb}`;
  }
  return url;
}

function getPgPool(): pg.Pool | null {
  if (!process.env.DATABASE_URL) return null;
  if (!pgPool) {
    const connectionString = formatPgConnectionString(process.env.DATABASE_URL);
    pgPool = new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000
    });

    pgPool.on('error', (err) => {
      console.error('[PostgreSQL Pool Error]:', err.message);
    });
  }
  return pgPool;
}

function translateSqlToPg(sql: string): string {
  let paramIndex = 1;
  return sql.replace(/\?/g, () => `$${paramIndex++}`);
}

function translateSqlToSqlite(sql: string): string {
  return sql.replace(/\$\d+/g, '?');
}

export async function dbQuery<T = Record<string, any>>(sql: string, params: any[] = []): Promise<T[]> {
  const mode = getDbMode();

  if (mode === 'postgres') {
    const pool = getPgPool();
    if (!pool) throw new Error('PostgreSQL database pool not initialized.');
    const pgSql = translateSqlToPg(sql);
    const res = await pool.query(pgSql, params);
    return res.rows as T[];
  } else {
    const db = await getSqliteDb();
    const sqliteSql = translateSqlToSqlite(sql);
    const stmt = db.prepare(sqliteSql);
    if (params.length > 0) {
      stmt.bind(params);
    }
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    stmt.free();
    return rows;
  }
}

export async function dbRun(sql: string, params: any[] = []): Promise<void> {
  const mode = getDbMode();

  if (mode === 'postgres') {
    const pool = getPgPool();
    if (!pool) throw new Error('PostgreSQL database pool not initialized.');
    const pgSql = translateSqlToPg(sql);
    await pool.query(pgSql, params);
  } else {
    const db = await getSqliteDb();
    const sqliteSql = translateSqlToSqlite(sql);
    db.run(sqliteSql, params);
    saveDb();
  }
}

async function getSqliteDb(): Promise<Database> {
  if (sqliteInstance) return sqliteInstance;

  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }

  const wasmDir = path.join(process.cwd(), 'node_modules', 'sql.js', 'dist');
  const SQL = await initSqlJs(
    fs.existsSync(path.join(wasmDir, 'sql-wasm.wasm'))
      ? { locateFile: (file: string) => path.join(wasmDir, file) }
      : undefined
  );

  if (fs.existsSync(DB_FILE)) {
    try {
      const fileBuffer = fs.readFileSync(DB_FILE);
      sqliteInstance = new SQL.Database(fileBuffer);
      sqliteInstance.exec('PRAGMA quick_check;');
    } catch (err) {
      console.error('SQLite DB file corrupted. Recreating clean database:', err);
      if (fs.existsSync(DB_FILE)) {
        try { fs.unlinkSync(DB_FILE); } catch (_) {}
      }
      sqliteInstance = new SQL.Database();
    }
  } else {
    sqliteInstance = new SQL.Database();
  }

  saveDb();
  return sqliteInstance;
}

export async function getDb(): Promise<{
  mode: 'postgres' | 'sqlite';
  exec: (sql: string) => Array<{ columns: string[]; values: any[][] }>;
  run: (sql: string, params?: any[]) => void;
  query: <T = Record<string, any>>(sql: string, params?: any[]) => Promise<T[]>;
}> {
  const mode = getDbMode();
  await initTables();

  return {
    mode,
    query: dbQuery,
    run: (sql: string, params: any[] = []) => {
      dbRun(sql, params).catch((err) => console.error('dbRun background error:', err));
    },
    exec: (sql: string) => {
      if (mode === 'sqlite' && sqliteInstance) {
        return sqliteInstance.exec(sql);
      }
      return [];
    }
  };
}

export function saveDb() {
  if (getDbMode() === 'postgres' || !sqliteInstance) return;
  try {
    const data = sqliteInstance.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_FILE, buffer);
  } catch (err) {
    console.error('Failed to save SQLite DB to file:', err);
  }
}

let tablesInitialized = false;

export async function initTables() {
  if (tablesInitialized) return;

  if (process.env.DATABASE_URL) {
    try {
      const pool = getPgPool();
      if (pool) {
        await pool.query('SELECT 1');
        activeMode = 'postgres';
        console.log('[Database Initialization] Successfully connected to PostgreSQL / Supabase instance.');
      }
    } catch (err: any) {
      console.warn('[Database Initialization Warning] Could not connect to PostgreSQL / Supabase:', err.message);
      console.warn('[Database Initialization Warning] Falling back to local embedded SQLite database.');
      activeMode = 'sqlite';
    }
  } else {
    activeMode = 'sqlite';
  }

  const mode = getDbMode();
  console.log(`[Database Initialization] Connected Mode: ${mode.toUpperCase()} ${mode === 'postgres' ? '(Supabase / Managed PostgreSQL)' : '(Local SQLite)'}`);

  // Create tables using standard Postgres & SQLite compatible DDL
  await dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(255) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role VARCHAR(50) NOT NULL DEFAULT 'admin',
      is_verified INTEGER NOT NULL DEFAULT 0,
      created_at VARCHAR(255) NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS otps (
      id VARCHAR(255) PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      code VARCHAR(20) NOT NULL,
      expires_at BIGINT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      used INTEGER NOT NULL DEFAULT 0,
      created_at VARCHAR(255) NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id VARCHAR(255) PRIMARY KEY,
      user_id VARCHAR(255) NOT NULL,
      token_hash TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      created_at VARCHAR(255) NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS data_sources (
      id VARCHAR(255) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      type VARCHAR(50) NOT NULL,
      table_name VARCHAR(255) NOT NULL,
      schema_json TEXT NOT NULL,
      user_id VARCHAR(255),
      row_count INTEGER NOT NULL DEFAULT 0,
      connection_config_json TEXT,
      created_at VARCHAR(255) NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS dashboards (
      id VARCHAR(255) PRIMARY KEY,
      user_id VARCHAR(255) NOT NULL,
      title VARCHAR(255) NOT NULL,
      description TEXT,
      layout_json TEXT NOT NULL,
      created_at VARCHAR(255) NOT NULL,
      updated_at VARCHAR(255) NOT NULL
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS dashboard_shares (
      id VARCHAR(255) PRIMARY KEY,
      dashboard_id VARCHAR(255) NOT NULL,
      user_email VARCHAR(255) NOT NULL,
      user_id VARCHAR(255),
      role VARCHAR(50) NOT NULL DEFAULT 'viewer',
      created_at VARCHAR(255) NOT NULL,
      FOREIGN KEY (dashboard_id) REFERENCES dashboards (id) ON DELETE CASCADE
    );
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS platform_invites (
      email TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      invited_at TEXT NOT NULL
    );
  `);

  if (mode === 'postgres') {
    await dbRun(`
      CREATE TABLE IF NOT EXISTS college_analytics (
        student_id SERIAL PRIMARY KEY,
        student_name VARCHAR(255) NOT NULL,
        department VARCHAR(255) NOT NULL,
        semester VARCHAR(50) NOT NULL,
        attendance_percentage DOUBLE PRECISION NOT NULL,
        marks DOUBLE PRECISION NOT NULL,
        placement_status VARCHAR(50) NOT NULL,
        gender VARCHAR(50) NOT NULL,
        graduation_year INTEGER NOT NULL
      );
    `);
  } else {
    await dbRun(`
      CREATE TABLE IF NOT EXISTS college_analytics (
        student_id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_name TEXT NOT NULL,
        department TEXT NOT NULL,
        semester TEXT NOT NULL,
        attendance_percentage REAL NOT NULL,
        marks REAL NOT NULL,
        placement_status TEXT NOT NULL,
        gender TEXT NOT NULL,
        graduation_year INTEGER NOT NULL
      );
    `);
  }

  // Optional admin seed: only when ADMIN_PASSWORD is set in the environment.
  // No password is hard-coded in the source code.
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@tirth.com').toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (adminPassword) {
    const users = await dbQuery<{ cnt: string | number }>('SELECT COUNT(*) as cnt FROM users WHERE email = ?', [adminEmail]);
    if (Number(users[0]?.cnt || 0) === 0) {
      const passHash = bcrypt.hashSync(adminPassword, bcrypt.genSaltSync(10));
      await dbRun(
        `INSERT INTO users (id, name, email, password_hash, role, is_verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['usr_admin_tirth', 'Tirth Kapatel', adminEmail, passHash, 'admin', 1, new Date().toISOString()]
      );
    }
  }


  // Pre-seed College Analytics Demo Dataset
  const analyticsRows = await dbQuery<{ cnt: string | number }>('SELECT COUNT(*) as cnt FROM college_analytics');
  const recordCount = Number(analyticsRows[0]?.cnt || 0);

  if (recordCount === 0) {
    await seedCollegeAnalytics();
  }

  // Register college_analytics data source if missing
  const dsCheck = await dbQuery<{ cnt: string | number }>("SELECT COUNT(*) as cnt FROM data_sources WHERE id = 'ds_college_analytics'");
  const dsCount = Number(dsCheck[0]?.cnt || 0);

  if (dsCount === 0) {
    const collegeSchema = [
      { name: 'student_id', type: 'number', sampleValues: [1, 2, 3], uniqueCount: 100 },
      { name: 'student_name', type: 'text', sampleValues: ['Aarav Sharma', 'Ananya Patel'], uniqueCount: 100 },
      { name: 'department', type: 'category', sampleValues: ['Computer Science', 'Data Science', 'Electronics'], uniqueCount: 5 },
      { name: 'semester', type: 'category', sampleValues: ['Sem 1', 'Sem 4', 'Sem 6', 'Sem 8'], uniqueCount: 8 },
      { name: 'attendance_percentage', type: 'number', sampleValues: [85.5, 92.0, 78.4], uniqueCount: 80 },
      { name: 'marks', type: 'number', sampleValues: [88.5, 94.0, 65.2], uniqueCount: 85 },
      { name: 'placement_status', type: 'category', sampleValues: ['Placed', 'Unplaced', 'Higher Studies'], uniqueCount: 3 },
      { name: 'gender', type: 'category', sampleValues: ['Male', 'Female', 'Non-Binary'], uniqueCount: 3 },
      { name: 'graduation_year', type: 'number', sampleValues: [2024, 2025, 2026], uniqueCount: 3 }
    ];

    await dbRun(
      `INSERT INTO data_sources (id, name, type, table_name, schema_json, user_id, row_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'ds_college_analytics',
        'College Student Analytics (Demo Dataset)',
        'demo',
        'college_analytics',
        JSON.stringify(collegeSchema),
        'usr_demo_system',
        105,
        new Date().toISOString()
      ]
    );
  }

  // Seed default dashboard
  const dashCheck = await dbQuery<{ cnt: string | number }>('SELECT COUNT(*) as cnt FROM dashboards');
  const dashCount = Number(dashCheck[0]?.cnt || 0);

  if (dashCount === 0) {
    const sampleDashboard = {
      id: 'dash_default_1',
      user_id: 'usr_demo_system',
      title: 'College Academic & Placement Overview',
      description: 'Key performance indicators for student marks, attendance, department metrics, and placement rates.',
      layout_json: JSON.stringify([
        {
          id: 'chart_1',
          title: 'Average Marks by Department',
          gridSpan: 'half',
          queryConfig: {
            dataSourceId: 'ds_college_analytics',
            tableName: 'college_analytics',
            xAxis: 'department',
            yAxis: 'marks',
            aggregation: 'AVG',
            filters: [],
            chartType: 'bar',
            sortOrder: 'DESC',
            limit: 10
          }
        },
        {
          id: 'chart_2',
          title: 'Placement Distribution',
          gridSpan: 'half',
          queryConfig: {
            dataSourceId: 'ds_college_analytics',
            tableName: 'college_analytics',
            xAxis: 'placement_status',
            yAxis: 'student_id',
            aggregation: 'COUNT',
            filters: [],
            chartType: 'pie',
            limit: 10
          }
        },
        {
          id: 'chart_3',
          title: 'Attendance Trend across Semesters',
          gridSpan: 'half',
          queryConfig: {
            dataSourceId: 'ds_college_analytics',
            tableName: 'college_analytics',
            xAxis: 'semester',
            yAxis: 'attendance_percentage',
            aggregation: 'AVG',
            filters: [],
            chartType: 'line',
            limit: 10
          }
        },
        {
          id: 'chart_4',
          title: 'Highest Marks by Department',
          gridSpan: 'half',
          queryConfig: {
            dataSourceId: 'ds_college_analytics',
            tableName: 'college_analytics',
            xAxis: 'department',
            yAxis: 'marks',
            aggregation: 'MAX',
            filters: [],
            chartType: 'bar',
            limit: 10
          }
        }
      ]),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    await dbRun(
      `INSERT INTO dashboards (id, user_id, title, description, layout_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        sampleDashboard.id,
        sampleDashboard.user_id,
        sampleDashboard.title,
        sampleDashboard.description,
        sampleDashboard.layout_json,
        sampleDashboard.created_at,
        sampleDashboard.updated_at
      ]
    );
  }

  // Viva demo account: re-created on every cold start so it is always
  // available even on the temporary SQLite database. Only the bcrypt
  // hash is stored here, never the plain password.
  const demoEmail = 'kunalpatel@insightboard.com';
  const demoUser = await dbQuery<{ id: string }>('SELECT id FROM users WHERE email = ?', [demoEmail]);
  if (demoUser.length === 0) {
    await dbRun(
      `INSERT INTO users (id, name, email, password_hash, role, is_verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['usr_kunal_patel', 'Kunal Patel', demoEmail, '$2b$10$tIsS80L0gnktobz4ZCSOOOfAJ8IIT/j57wZb3HA9sb4vu.sP.JuXa', 'admin', 1, new Date().toISOString()]
    );
  }
  // Give the demo account ownership of the seeded dataset and dashboard
  // so everything shows up right after login.
  await dbRun("UPDATE data_sources SET user_id = 'usr_kunal_patel' WHERE id = 'ds_college_analytics'");
  await dbRun("UPDATE dashboards SET user_id = 'usr_kunal_patel' WHERE id = 'dash_default_1'");
  const extraDash = await dbQuery<{ cnt: string | number }>("SELECT COUNT(*) as cnt FROM dashboards WHERE id = 'dash_placement_2'");
  if (Number(extraDash[0]?.cnt || 0) === 0) {
    const layout2 = JSON.stringify([
      { id: 'chart_5', title: 'Students by Department', gridSpan: 'half', queryConfig: { dataSourceId: 'ds_college_analytics', tableName: 'college_analytics', xAxis: 'department', yAxis: 'student_id', aggregation: 'COUNT', filters: [], chartType: 'bar', sortOrder: 'DESC', limit: 10 } },
      { id: 'chart_6', title: 'Average Attendance by Department', gridSpan: 'half', queryConfig: { dataSourceId: 'ds_college_analytics', tableName: 'college_analytics', xAxis: 'department', yAxis: 'attendance_percentage', aggregation: 'AVG', filters: [], chartType: 'bar', sortOrder: 'DESC', limit: 10 } },
      { id: 'chart_7', title: 'Placement by Graduation Year', gridSpan: 'half', queryConfig: { dataSourceId: 'ds_college_analytics', tableName: 'college_analytics', xAxis: 'graduation_year', yAxis: 'student_id', aggregation: 'COUNT', filters: [], chartType: 'line', limit: 10 } },
      { id: 'chart_8', title: 'Gender Distribution', gridSpan: 'half', queryConfig: { dataSourceId: 'ds_college_analytics', tableName: 'college_analytics', xAxis: 'gender', yAxis: 'student_id', aggregation: 'COUNT', filters: [], chartType: 'pie', limit: 10 } }
    ]);
    await dbRun(
      `INSERT INTO dashboards (id, user_id, title, description, layout_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ['dash_placement_2', 'usr_kunal_patel', 'Placement & Attendance Insights', 'Department-wise student strength, attendance averages, placement trend by graduation year and gender distribution.', layout2, new Date().toISOString(), new Date().toISOString()]
    );
  }



  // Extra viva datasets: sales + HR, seeded once per cold start.
  await dbRun(`CREATE TABLE IF NOT EXISTS sales_analytics (
    order_id INTEGER PRIMARY KEY, product TEXT NOT NULL, category TEXT NOT NULL,
    region TEXT NOT NULL, sales_amount REAL NOT NULL, quantity INTEGER NOT NULL,
    order_month TEXT NOT NULL, salesperson TEXT NOT NULL)`);
  const salesCount = await dbQuery<{ cnt: string | number }>('SELECT COUNT(*) as cnt FROM sales_analytics');
  if (Number(salesCount[0]?.cnt || 0) === 0) {
    const products: Array<[string, string, number]> = [
      ['Laptop Pro 14', 'Electronics', 74999], ['Wireless Headphones', 'Electronics', 4999],
      ['Smart Watch Series 8', 'Electronics', 29999], ['Office Chair Ergo', 'Furniture', 12999],
      ['Standing Desk', 'Furniture', 24999], ['Cotton T-Shirt Pack', 'Clothing', 1499],
      ['Running Shoes Air', 'Clothing', 5999], ['Coffee Maker Deluxe', 'Home Appliances', 8999],
      ['Air Purifier HEPA', 'Home Appliances', 15999], ['Tablet Tab S9', 'Electronics', 42999]
    ];
    const regions = ['North', 'South', 'East', 'West', 'Central'];
    const months = ['2026-01','2026-02','2026-03','2026-04','2026-05','2026-06','2026-07','2026-08','2026-09','2026-10','2026-11','2026-12'];
    const sellers = ['Priya Sharma', 'Rahul Verma', 'Sneha Patel', 'Amit Kumar', 'Kavya Nair'];
    let oid = 1;
    for (const month of months) {
      for (let i = 0; i < 10; i++) {
        const [product, category, price] = products[(oid + i) % products.length];
        const qty = 1 + ((oid * 7 + i * 3) % 12);
        await dbRun('INSERT INTO sales_analytics (order_id, product, category, region, sales_amount, quantity, order_month, salesperson) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [oid, product, category, regions[(oid + i) % regions.length], price * qty, qty, month, sellers[(oid + i) % sellers.length]]);
        oid++;
      }
    }
  }
  const salesDs = await dbQuery<{ cnt: string | number }>("SELECT COUNT(*) as cnt FROM data_sources WHERE id = 'ds_sales_analytics'");
  if (Number(salesDs[0]?.cnt || 0) === 0) {
    const schema = [
      { name: 'order_id', type: 'number', sampleValues: [1, 2, 3], uniqueCount: 120 },
      { name: 'product', type: 'category', sampleValues: ['Laptop Pro 14', 'Smart Watch Series 8'], uniqueCount: 10 },
      { name: 'category', type: 'category', sampleValues: ['Electronics', 'Furniture', 'Clothing'], uniqueCount: 4 },
      { name: 'region', type: 'category', sampleValues: ['North', 'South', 'West'], uniqueCount: 5 },
      { name: 'sales_amount', type: 'number', sampleValues: [74999, 149970], uniqueCount: 110 },
      { name: 'quantity', type: 'number', sampleValues: [1, 5, 12], uniqueCount: 12 },
      { name: 'order_month', type: 'category', sampleValues: ['2026-01', '2026-06'], uniqueCount: 12 },
      { name: 'salesperson', type: 'category', sampleValues: ['Priya Sharma', 'Rahul Verma'], uniqueCount: 5 }
    ];
    await dbRun('INSERT INTO data_sources (id, name, type, table_name, schema_json, user_id, row_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ['ds_sales_analytics', 'Retail Sales Analytics 2026', 'demo', 'sales_analytics', JSON.stringify(schema), 'usr_kunal_patel', 120, new Date().toISOString()]);
  }
  const salesDash = await dbQuery<{ cnt: string | number }>("SELECT COUNT(*) as cnt FROM dashboards WHERE id = 'dash_sales_3'");
  if (Number(salesDash[0]?.cnt || 0) === 0) {
    const layout3 = JSON.stringify([
      { id: 'chart_9', title: 'Monthly Revenue Trend 2026', gridSpan: 'full', queryConfig: { dataSourceId: 'ds_sales_analytics', tableName: 'sales_analytics', xAxis: 'order_month', yAxis: 'sales_amount', aggregation: 'SUM', filters: [], chartType: 'line', sortOrder: 'ASC', limit: 12 } },
      { id: 'chart_10', title: 'Revenue by Category', gridSpan: 'half', queryConfig: { dataSourceId: 'ds_sales_analytics', tableName: 'sales_analytics', xAxis: 'category', yAxis: 'sales_amount', aggregation: 'SUM', filters: [], chartType: 'pie', limit: 10 } },
      { id: 'chart_11', title: 'Revenue by Region', gridSpan: 'half', queryConfig: { dataSourceId: 'ds_sales_analytics', tableName: 'sales_analytics', xAxis: 'region', yAxis: 'sales_amount', aggregation: 'SUM', filters: [], chartType: 'bar', sortOrder: 'DESC', limit: 10 } },
      { id: 'chart_12', title: 'Top Salespersons by Revenue', gridSpan: 'half', queryConfig: { dataSourceId: 'ds_sales_analytics', tableName: 'sales_analytics', xAxis: 'salesperson', yAxis: 'sales_amount', aggregation: 'SUM', filters: [], chartType: 'bar', sortOrder: 'DESC', limit: 10 } },
      { id: 'chart_13', title: 'Units Sold by Product', gridSpan: 'half', queryConfig: { dataSourceId: 'ds_sales_analytics', tableName: 'sales_analytics', xAxis: 'product', yAxis: 'quantity', aggregation: 'SUM', filters: [], chartType: 'bar', sortOrder: 'DESC', limit: 10 } }
    ]);
    await dbRun('INSERT INTO dashboards (id, user_id, title, description, layout_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['dash_sales_3', 'usr_kunal_patel', 'Retail Sales Performance 2026', 'Monthly revenue trend, category and region split, top salespersons and best-selling products for FY 2026.', layout3, new Date().toISOString(), new Date().toISOString()]);
  }

  tablesInitialized = true;
}

async function seedCollegeAnalytics() {
  const firstNames = [
    'Aarav', 'Ananya', 'Rohan', 'Priya', 'Vikram', 'Neha', 'Aditya', 'Sneha', 'Kabir', 'Diya',
    'Arjun', 'Isha', 'Dev', 'Kavya', 'Siddharth', 'Meera', 'Rahul', 'Riya', 'Karan', 'Tanvi',
    'Yash', 'Pooja', 'Amit', 'Shreya', 'Manish', 'Nisha', 'Aakash', 'Swati', 'Varun', 'Tarun'
  ];

  const lastNames = [
    'Sharma', 'Patel', 'Verma', 'Gupta', 'Singh', 'Reddy', 'Joshi', 'Rao', 'Nair', 'Kumar',
    'Chopra', 'Malhotra', 'Bhasin', 'Deshmukh', 'Mehta', 'Shah', 'Iyer', 'Chatterjee', 'Banerjee', 'Bhat'
  ];

  const departments = ['Computer Science', 'Data Science', 'Electronics', 'Mechanical', 'Civil'];
  const semesters = ['Sem 1', 'Sem 2', 'Sem 3', 'Sem 4', 'Sem 5', 'Sem 6', 'Sem 7', 'Sem 8'];
  const placements = ['Placed', 'Unplaced', 'Higher Studies'];
  const genders = ['Male', 'Female', 'Non-Binary'];
  const years = [2024, 2025, 2026];

  for (let i = 1; i <= 105; i++) {
    const fn = firstNames[i % firstNames.length];
    const ln = lastNames[(i * 3) % lastNames.length];
    const studentName = `${fn} ${ln}`;
    const dept = departments[i % departments.length];
    const sem = semesters[i % semesters.length];

    const attendance = parseFloat((60 + (i * 7.3) % 38.5).toFixed(1));
    const marks = parseFloat((52 + (i * 11.7) % 47.0).toFixed(1));

    let placement = placements[i % placements.length];
    if (marks > 85) placement = 'Placed';
    else if (marks < 62) placement = 'Unplaced';

    const gender = genders[i % genders.length];
    const gradYear = years[i % years.length];

    await dbRun(
      `INSERT INTO college_analytics (student_name, department, semester, attendance_percentage, marks, placement_status, gender, graduation_year) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [studentName, dept, sem, attendance, marks, placement, gender, gradYear]
    );
  }
}

