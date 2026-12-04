const express = require('express');
const {
  getSnacks,
  getSnackById,
  createSnack,
  updateSnack,
  deleteSnack,
} = require('../controllers/snack.controller');
const { verifyToken, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', getSnacks);
router.get('/:id', getSnackById);

router.post('/', verifyToken, requireRole('admin'), createSnack);
router.put('/:id', verifyToken, requireRole('admin'), updateSnack);
router.delete('/:id', verifyToken, requireRole('admin'), deleteSnack);

module.exports = router;
