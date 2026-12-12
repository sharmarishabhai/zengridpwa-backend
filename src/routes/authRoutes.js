const express = require("express");
const { login, verifyLoginOtp, resendLoginOtp, getMe, refreshToken } = require("../controllers/authController");
const { protect } = require("../middleware/authMiddleware");
const asyncHandler = require("../middleware/asyncHandler");

const router = express.Router();

router.post("/login", asyncHandler(login));
router.post("/login/verify-otp", asyncHandler(verifyLoginOtp));
router.post("/login/resend-otp", asyncHandler(resendLoginOtp));
router.post("/refresh", asyncHandler(refreshToken));
router.get("/me", protect, asyncHandler(getMe));

module.exports = router;
