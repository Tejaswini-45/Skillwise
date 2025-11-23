const fs = require('fs');
const path = require('path');
const csvParser = require('csv-parser');
const fastCsv = require('fast-csv');
const db = require('../db/database');

// GET /api/products - fetch all products
const getProducts = (req, res) => {
  db.all(`SELECT * FROM products`, [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
};

// GET /api/products/search?name=abc - search by name (case-insensitive, partial)
const searchProducts = (req, res) => {
  const searchTerm = `%${req.query.name || ''}%`.toLowerCase();
  db.all(`SELECT * FROM products WHERE LOWER(name) LIKE ?`, [searchTerm], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
};

// POST /api/products/import - import from CSV file
const importProducts = (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'CSV file required' });

  const filePath = req.file.path;
  const added = [];
  const skipped = [];
  const duplicates = [];

  const productsToInsert = [];

  fs.createReadStream(filePath)
    .pipe(csvParser())
    .on('data', (row) => {
      // Validate required columns
      if (!row.name || !row.unit || !row.category || !row.brand || !row.stock) {
        skipped.push(row);
        return;
      }
      productsToInsert.push({
        name: row.name.trim(),
        unit: row.unit.trim(),
        category: row.category.trim(),
        brand: row.brand.trim(),
        stock: parseInt(row.stock, 10),
        status: row.status ? row.status.trim() : 'In Stock',
        image: row.image ? row.image.trim() : ''
      });
    })
    .on('end', () => {
      // Process inserts with duplicate check (case-insensitive by name)
      const insertNext = (index) => {
        if (index >= productsToInsert.length) {
          fs.unlinkSync(filePath); // Delete uploaded file
          return res.json({ added: added.length, skipped: skipped.length, duplicates });
        }
        const p = productsToInsert[index];
        db.get(`SELECT * FROM products WHERE LOWER(name) = LOWER(?)`, [p.name], (err, row) => {
          if (err) return res.status(500).json({ error: err.message });
          if (row) {
            duplicates.push({ name: p.name, existingId: row.id });
            // skip inserting this product
            insertNext(index + 1);
          } else {
            db.run(
              `INSERT INTO products (name, unit, category, brand, stock, status, image) VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [p.name, p.unit, p.category, p.brand, p.stock, p.status, p.image],
              function (err) {
                if (err) return res.status(500).json({ error: err.message });
                added.push(p.name);
                insertNext(index + 1);
              }
            );
          }
        });
      };
      insertNext(0);
    });
};

// GET /api/products/export - export all products as CSV
const exportProducts = (req, res) => {
  const filename = 'products_export.csv';
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'text/csv');

  const csvStream = fastCsv.format({ headers: true });
  csvStream.pipe(res);

  db.each(`SELECT * FROM products`, (err, row) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    if (row) {
      csvStream.write({
        name: row.name,
        unit: row.unit,
        category: row.category,
        brand: row.brand,
        stock: row.stock,
        status: row.status,
        image: row.image
      });
    }
  }, () => {
    csvStream.end();
  });
};

// PUT /api/products/:id - update product with validation and inventory log
const updateProduct = (req, res) => {
  const id = parseInt(req.params.id);
  const { name, unit, category, brand, stock, status } = req.body;
  const changedBy = req.body.changedBy || 'admin'; // optionally from authenticated user

  if (!name || !unit || !category || !brand || stock == null) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  if (isNaN(stock) || stock < 0) {
    return res.status(400).json({ error: 'Stock must be a number >= 0' });
  }

  // Check uniqueness of name except itself
  db.get(`SELECT * FROM products WHERE LOWER(name) = LOWER(?) AND id != ?`, [name.trim(), id], (err, existing) => {
    if (err) return res.status(500).json({ error: err.message });
    if (existing) return res.status(400).json({ error: 'Product name must be unique' });

    // Get old stock to log change
    db.get(`SELECT * FROM products WHERE id = ?`, [id], (err, product) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!product) return res.status(404).json({ error: 'Product not found' });

      const oldStock = product.stock;

      db.run(
        `UPDATE products SET name = ?, unit = ?, category = ?, brand = ?, stock = ?, status = ? WHERE id = ?`,
        [name.trim(), unit.trim(), category.trim(), brand.trim(), stock, status.trim(), id],
        function (err) {
          if (err) return res.status(500).json({ error: err.message });

          // Log inventory stock change if stock changed
          if (oldStock !== stock) {
            db.run(
              `INSERT INTO inventory_logs (productId, oldStock, newStock, changedBy) VALUES (?, ?, ?, ?)`,
              [id, oldStock, stock, changedBy],
              (err) => {
                if (err) console.error('Inventory log error:', err.message);
              }
            );
          }

          db.get(`SELECT * FROM products WHERE id = ?`, [id], (err, updated) => {
            if (err) return res.status(500).json({ error: err.message });
            res.json(updated);
          });
        }
      );
    });
  });
};

// GET /api/products/:id/history - get inventory log history
const getProductHistory = (req, res) => {
  const id = parseInt(req.params.id);
  db.all(
    `SELECT date(timestamp) as date, oldStock, newStock, changedBy, timestamp FROM inventory_logs WHERE productId = ? ORDER BY timestamp DESC`,
    [id],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    }
  );
};

module.exports = {
  getProducts,
  searchProducts,
  importProducts,
  exportProducts,
  updateProduct,
  getProductHistory,
};
