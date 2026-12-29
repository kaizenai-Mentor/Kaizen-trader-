const express = require('express');
const router = express.Router();
const controller = require('../controllers/reputationController');
const { protect } = require('../middleware/auth');
router.get('/:userId/dossier.pdf', protect, controller.downloadDossierPdf);
router.get('/:userId', protect, controller.getReputation);
module.exports = router;
