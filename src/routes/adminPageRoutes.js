const express = require("express");
const asyncHandler = require("../middleware/asyncHandler");
const { protect, authorizeRoles } = require("../middleware/authMiddleware");
const { ROLES } = require("../utils/constants");
const { listLeads, listAllLeads } = require("../controllers/leadController");
const { dashboardSummary, teamPerformance, lrmDashboard, lrmTlDashboard, adminDashboard, myPerformance, lrmPerformance, teamPerformanceForLrmTl, adminPerformance, listDailyReports, listQuotes, listPayments, listGstInvoices } = require("../controllers/activityController");
const { listUsers, listLrms, listScs } = require("../controllers/userController");
const { listConfigItems } = require("../controllers/configController");
const { listPlants } = require("../controllers/plantController");
const maintenance = require("../controllers/maintenanceController");

const router = express.Router();
const allUsers = [ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL, ROLES.SC];
const adminOnly = [ROLES.ADMIN];

const roleLeadList = async (req, res, next) => {
  if (req.user.userType === ROLES.ADMIN) return listAllLeads(req, res, next);
  return listLeads(req, res, next);
};
const freshLeadList = async (req, res, next) => {
  req.query.fresh = "true";
  return roleLeadList(req, res, next);
};

router.get("/dashboard", protect, authorizeRoles(...allUsers), asyncHandler(dashboardSummary));
router.get("/dashboard/lrm", protect, authorizeRoles(ROLES.LRM), asyncHandler(lrmDashboard));
router.get("/dashboard/lrm-tl", protect, authorizeRoles(ROLES.LRM_TL), asyncHandler(lrmTlDashboard));
router.get("/dashboard/admin", protect, authorizeRoles(ROLES.ADMIN), asyncHandler(adminDashboard));
router.get("/leads", protect, authorizeRoles(...allUsers), asyncHandler(roleLeadList));
// Dedicated Admin LRM workspace endpoint. It intentionally reuses the
// canonical all-leads query/filter implementation so counts and rows cannot
// drift between the management page and the rest of Admin lead views.
router.get("/lrm-management", protect, authorizeRoles(ROLES.ADMIN), asyncHandler(listAllLeads));
router.get("/fresh-leads", protect, authorizeRoles(...allUsers), asyncHandler(freshLeadList));
router.get("/performance", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL), asyncHandler(teamPerformance));
router.get("/performance/me", protect, authorizeRoles(ROLES.LRM), asyncHandler(myPerformance));
router.get("/performance/lrm", protect, authorizeRoles(ROLES.ADMIN), asyncHandler(lrmPerformance));
router.get("/performance/team", protect, authorizeRoles(ROLES.LRM_TL), asyncHandler(teamPerformanceForLrmTl));
router.get("/performance/admin", protect, authorizeRoles(ROLES.ADMIN), asyncHandler(adminPerformance));
router.get("/reports", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL), asyncHandler(listDailyReports));
router.get("/records/quotes", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(listQuotes));
router.get("/records/payments", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(listPayments));
router.get("/records/gst", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(listGstInvoices));
router.get("/team", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM_TL), asyncHandler((req, res, next) => req.user.userType === ROLES.ADMIN ? listUsers(req, res, next) : listLrms(req, res, next)));
router.get("/team/lrms", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM_TL), asyncHandler(listLrms));
router.get("/team/scs", protect, authorizeRoles(ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL), asyncHandler(listScs));
router.get("/configuration", protect, authorizeRoles(...allUsers), asyncHandler(listConfigItems));
router.get("/plants", protect, authorizeRoles(ROLES.ADMIN, ROLES.SC), asyncHandler(listPlants));
router.get("/maintenance/plants", protect, authorizeRoles(ROLES.ADMIN), asyncHandler(maintenance.listPlants));
router.get("/maintenance/tasks", protect, authorizeRoles(ROLES.ADMIN, ROLES.MAINTENANCE_CLEANING_PARTNER), asyncHandler(maintenance.listTasks));

module.exports = router;
