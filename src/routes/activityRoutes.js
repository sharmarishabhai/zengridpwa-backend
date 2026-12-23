const express = require("express");
const asyncHandler = require("../middleware/asyncHandler");
const { protect, authorizeRoles } = require("../middleware/authMiddleware");
const { ROLES } = require("../utils/constants");
const {
  addMeeting,
  listMeetings,
  updateMeetingDone,
  addQuote,
  listQuotes,
  addPayment,
  listPayments,
  addGstInvoice,
  updateGstInvoice,
  verifyGstNumber,
  listGstInvoices,
  dashboardSummary,
  lrmDashboard,
  lrmTlDashboard,
  adminDashboard,
  saveDailyReport,
  listDailyReports,
  teamPerformance,
  myPerformance,
  lrmPerformance,
  teamPerformanceForLrmTl,
  adminPerformance,
} = require("../controllers/activityController");

const router = express.Router();

router.get("/summary", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL, ROLES.SC), asyncHandler(dashboardSummary));
router.get("/dashboard/lrm", protect, authorizeRoles(ROLES.LRM), asyncHandler(lrmDashboard));
router.get("/dashboard/lrm-tl", protect, authorizeRoles(ROLES.LRM_TL), asyncHandler(lrmTlDashboard));
router.get("/dashboard/admin", protect, authorizeRoles(ROLES.ADMIN), asyncHandler(adminDashboard));

router.get("/performance", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL), asyncHandler(teamPerformance));
router.get("/performance/me", protect, authorizeRoles(ROLES.LRM), asyncHandler(myPerformance));
router.get("/performance/lrm", protect, authorizeRoles(ROLES.ADMIN), asyncHandler(lrmPerformance));
router.get("/performance/team", protect, authorizeRoles(ROLES.LRM_TL), asyncHandler(teamPerformanceForLrmTl));
router.get("/performance/admin", protect, authorizeRoles(ROLES.ADMIN), asyncHandler(adminPerformance));
router.post("/daily-reports", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL), asyncHandler(saveDailyReport));
router.get("/daily-reports", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL), asyncHandler(listDailyReports));

router.post("/meetings/:leadId", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL, ROLES.SC), asyncHandler(addMeeting));
router.get("/meetings", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL, ROLES.SC), asyncHandler(listMeetings));
router.patch("/meetings/:leadId/done", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.SC), asyncHandler(updateMeetingDone));

router.post("/quotes/:leadId", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(addQuote));
router.get("/quotes", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(listQuotes));

router.post("/payments/:leadId", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(addPayment));
router.get("/payments", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(listPayments));

router.post("/gst/:leadId", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(addGstInvoice));
router.patch("/gst/:invoiceId", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(updateGstInvoice));
router.get("/gst/verify/:gstin", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(verifyGstNumber));
router.get("/gst", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(listGstInvoices));

module.exports = router;
