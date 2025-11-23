const express = require('express');
const router = express.Router();
const {
  getProducts,
  searchProducts,
  importProducts,
  exportProducts,
  updateProduct,
  getProductHistory
} = require('../controllers/productController');
const multer = require('multer');
const upload = multer({ dest: 'uploads/' });

router.get('/', getProducts);
router.get('/search', searchProducts);
router.post('/import', upload.single('file'), importProducts);
router.get('/export', exportProducts);
router.put('/:id', updateProduct);
router.get('/:id/history', getProductHistory);

module.exports = router;
