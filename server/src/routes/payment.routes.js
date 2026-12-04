const express = require('express');
const {
  createPaymentSession,
  getPaymentStatus,
  handlePaymentWebhook,
  cancelPayment,
} = require('../controllers/payment.controller');
const { verifyToken } = require('../middleware/auth');

const router = express.Router();

router.post('/webhook', handlePaymentWebhook);

router.use(verifyToken);
router.post('/create', createPaymentSession);
router.get('/:id', getPaymentStatus);
router.post('/:id/cancel', cancelPayment);

module.exports = router;
