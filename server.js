require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');

const { DB_HOST = 'localhost', DB_USER = 'root', DB_PASSWORD = '', PORT = 3000 } = process.env;
const DB_NAME = 'retail_store';
const config = { host: DB_HOST, user: DB_USER, password: DB_PASSWORD };
let pool;

// 1. Database, tables and pool
async function initDatabase() {
  const conn = await mysql.createConnection(config);
  await conn.query(`CREATE DATABASE IF NOT EXISTS ${DB_NAME}`);
  await conn.end();
  pool = mysql.createPool({ ...config, database: DB_NAME, connectionLimit: 10, dateStrings: true });

  await pool.query(`CREATE TABLE IF NOT EXISTS Suppliers (
    SupplierID INT AUTO_INCREMENT PRIMARY KEY,
    SupplierName TEXT,
    ContactNumber TEXT)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS Products (
    ProductID INT AUTO_INCREMENT PRIMARY KEY,
    ProductName TEXT,
    Price DECIMAL(10,2),
    StockQuantity INT,
    SupplierID INT,
    FOREIGN KEY (SupplierID) REFERENCES Suppliers(SupplierID))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS Sales (
    SaleID INT AUTO_INCREMENT PRIMARY KEY,
    ProductID INT,
    QuantitySold INT,
    SaleDate DATE,
    FOREIGN KEY (ProductID) REFERENCES Products(ProductID))`);
}

const app = express();
app.use(express.json());
app.use((req, res, next) => { req.body ??= {}; next(); });

const select = (sql) => async (req, res) => {
  const [rows] = await pool.query(sql);
  res.json(rows);
};
const run = (sql, message) => async (req, res) => {
  const [result] = await pool.query(sql);
  res.json({ message, affectedRows: result.affectedRows });
};
const found = (res, result, message) =>
  result.affectedRows ? res.json({ message }) : res.status(404).json({ message: 'Not found' });
const missing = (...values) => values.some((v) => v === undefined || v === null || v === '');

// 2. Products CRUD
app.post('/products', async (req, res) => {
  const { ProductName, Price, StockQuantity, SupplierID } = req.body;
  if (missing(ProductName, Price, StockQuantity, SupplierID))
    return res.status(400).json({ message: 'All fields are required' });
  const [r] = await pool.execute(
    'INSERT INTO Products (ProductName, Price, StockQuantity, SupplierID) VALUES (?, ?, ?, ?)',
    [ProductName, Price, StockQuantity, SupplierID]);
  res.status(201).json({ message: 'Product created', ProductID: r.insertId });
});
app.get('/products', select('SELECT * FROM Products'));
app.get('/products/:id', async (req, res) => {
  const [rows] = await pool.execute('SELECT * FROM Products WHERE ProductID = ?', [req.params.id]);
  rows.length ? res.json(rows[0]) : res.status(404).json({ message: 'Not found' });
});
app.put('/products/:id', async (req, res) => {
  const { ProductName, Price, StockQuantity, SupplierID } = req.body;
  const [r] = await pool.execute(
    `UPDATE Products SET ProductName = COALESCE(?, ProductName), Price = COALESCE(?, Price),
     StockQuantity = COALESCE(?, StockQuantity), SupplierID = COALESCE(?, SupplierID)
     WHERE ProductID = ?`,
    [ProductName ?? null, Price ?? null, StockQuantity ?? null, SupplierID ?? null, req.params.id]);
  found(res, r, 'Product updated');
});
app.delete('/products/:id', async (req, res) => {
  const [r] = await pool.execute('DELETE FROM Products WHERE ProductID = ?', [req.params.id]);
  found(res, r, 'Product deleted');
});

// 3. Suppliers CRUD
app.post('/suppliers', async (req, res) => {
  const { SupplierName, ContactNumber } = req.body;
  if (missing(SupplierName, ContactNumber))
    return res.status(400).json({ message: 'All fields are required' });
  const [r] = await pool.execute(
    'INSERT INTO Suppliers (SupplierName, ContactNumber) VALUES (?, ?)', [SupplierName, ContactNumber]);
  res.status(201).json({ message: 'Supplier created', SupplierID: r.insertId });
});
app.get('/suppliers', select('SELECT * FROM Suppliers'));
app.put('/suppliers/:id', async (req, res) => {
  const { SupplierName, ContactNumber } = req.body;
  const [r] = await pool.execute(
    `UPDATE Suppliers SET SupplierName = COALESCE(?, SupplierName),
     ContactNumber = COALESCE(?, ContactNumber) WHERE SupplierID = ?`,
    [SupplierName ?? null, ContactNumber ?? null, req.params.id]);
  found(res, r, 'Supplier updated');
});
app.delete('/suppliers/:id', async (req, res) => {
  const [r] = await pool.execute('DELETE FROM Suppliers WHERE SupplierID = ?', [req.params.id]);
  found(res, r, 'Supplier deleted');
});

// 4. Sales
app.post('/sales', async (req, res) => {
  const { ProductID, QuantitySold, SaleDate } = req.body;
  if (missing(ProductID, QuantitySold, SaleDate) || !(QuantitySold > 0))
    return res.status(400).json({ message: 'Invalid sale data' });
  const [r] = await pool.execute(
    'INSERT INTO Sales (ProductID, QuantitySold, SaleDate) VALUES (?, ?, ?)',
    [ProductID, QuantitySold, SaleDate]);
  res.status(201).json({ message: 'Sale recorded', SaleID: r.insertId });
});
app.get('/sales', select('SELECT * FROM Sales'));
app.get('/sales/product/:id', async (req, res) => {
  const [rows] = await pool.execute('SELECT * FROM Sales WHERE ProductID = ?', [req.params.id]);
  res.json(rows);
});

// 5. Schema changes
app.patch('/schema/add-category', run('ALTER TABLE Products ADD COLUMN Category VARCHAR(100)', 'Category added'));
app.patch('/schema/remove-category', run('ALTER TABLE Products DROP COLUMN Category', 'Category removed'));
app.patch('/schema/contact-number', run('ALTER TABLE Suppliers MODIFY ContactNumber VARCHAR(15)', 'ContactNumber changed'));
app.patch('/schema/product-name-not-null', run('ALTER TABLE Products MODIFY ProductName TEXT NOT NULL', 'NOT NULL added'));

// 6. Seed data
app.post('/seed', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [exists] = await conn.query("SELECT 1 FROM Suppliers WHERE SupplierName = 'FreshFoods'");
    if (exists.length) {
      await conn.rollback();
      return res.status(409).json({ message: 'Already seeded' });
    }
    const [s] = await conn.query(
      "INSERT INTO Suppliers (SupplierName, ContactNumber) VALUES ('FreshFoods', '01001234567')");
    const id = s.insertId;
    const [milk] = await conn.query(
      'INSERT INTO Products (ProductName, Price, StockQuantity, SupplierID) VALUES (?, ?, ?, ?)',
      ['Milk', 15.0, 50, id]);
    await conn.query(
      'INSERT INTO Products (ProductName, Price, StockQuantity, SupplierID) VALUES ?',
      [[['Bread', 10.0, 30, id], ['Eggs', 20.0, 40, id]]]);
    await conn.query(
      "INSERT INTO Sales (ProductID, QuantitySold, SaleDate) VALUES (?, 2, '2025-05-20')", [milk.insertId]);
    await conn.commit();
    res.status(201).json({ message: 'Data inserted' });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});

// 7, 8
app.patch('/products-actions/bread-price', run("UPDATE Products SET Price = 25.00 WHERE ProductName = 'Bread'", 'Bread price updated'));
app.delete('/products-actions/eggs', run("DELETE FROM Products WHERE ProductName = 'Eggs'", 'Eggs deleted'));

// 9 - 13 Reports
app.get('/reports/total-sold', select(`
  SELECT p.ProductID, p.ProductName, COALESCE(SUM(s.QuantitySold), 0) AS TotalSold
  FROM Products p LEFT JOIN Sales s ON s.ProductID = p.ProductID
  GROUP BY p.ProductID, p.ProductName`));
app.get('/reports/highest-stock', select('SELECT * FROM Products ORDER BY StockQuantity DESC LIMIT 1'));
app.get('/reports/suppliers-f', select("SELECT * FROM Suppliers WHERE SupplierName LIKE 'F%'"));
app.get('/reports/never-sold', select(`
  SELECT p.* FROM Products p LEFT JOIN Sales s ON s.ProductID = p.ProductID
  WHERE s.SaleID IS NULL`));
app.get('/reports/sales-details', select(`
  SELECT p.ProductName, s.QuantitySold, s.SaleDate
  FROM Sales s INNER JOIN Products p ON p.ProductID = s.ProductID`));

app.use((err, req, res, next) => {
  if (err.code === 'ER_ROW_IS_REFERENCED_2')
    return res.status(409).json({ message: 'Cannot delete: record is used by other records' });
  if (err.code === 'ER_NO_REFERENCED_ROW_2')
    return res.status(400).json({ message: 'Referenced ID does not exist' });
  console.error(err);
  res.status(500).json({ message: err.message });
});

initDatabase()
  .then(() => app.listen(PORT, () => console.log(`Server running on port ${PORT}`)))
  .catch((err) => { console.error(err); process.exit(1); });
