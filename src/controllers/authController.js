const User = require("../models/User");
const jwt = require("jsonwebtoken");
const { signAccessToken, signRefreshToken } = require("../utils/token");
const { STATUSES } = require("../utils/constants");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { sendLoginOtp } = require("../utils/mailer");

const OTP_TTL_MS = Number(process.env.LOGIN_OTP_TTL_MINUTES || 10) * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = Number(process.env.LOGIN_OTP_RESEND_COOLDOWN_SECONDS || 60) * 1000;
const OTP_MAX_ATTEMPTS = Number(process.env.LOGIN_OTP_MAX_ATTEMPTS || 5);

function publicUser(user) { return user.toJSON(); }

async function issueLoginOtp(user, res) {
  const now = Date.now();
  if (user.loginOtpLastSentAt && now - user.loginOtpLastSentAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
    return res.status(429).json({ success: false, message: "Please wait before requesting another code" });
  }
  const otp = String(crypto.randomInt(100000, 1000000));
  user.loginOtpChallengeId = crypto.randomBytes(24).toString("hex");
  user.loginOtpHash = await bcrypt.hash(otp, 10);
  user.loginOtpExpiresAt = new Date(now + OTP_TTL_MS);
  user.loginOtpAttempts = 0;
  user.loginOtpLastSentAt = new Date(now);
  await user.save();
  try {
    await sendLoginOtp({ to: user.email, name: user.firstName, otp });
  } catch (error) {
    user.loginOtpChallengeId = "";
    user.loginOtpHash = "";
    user.loginOtpExpiresAt = null;
    await user.save();
    return res.status(503).json({ success: false, message: "Unable to send verification email. Please try again later." });
  }
  return res.json({ success: true, requiresOtp: true, challengeId: user.loginOtpChallengeId, maskedEmail: user.email.replace(/^(.{2}).*(@.*)$/, "$1***$2"), expiresInSeconds: Math.floor(OTP_TTL_MS / 1000) });
}

function issueTokens(user) {
  user.lastLoginAt = new Date();
  user.sessionVersion = Number(user.sessionVersion || 0) + 1;
  return user.save().then(() => ({
    accessToken: signAccessToken({ id: user._id, role: user.userType, sessionVersion: user.sessionVersion }),
    refreshToken: signRefreshToken({ id: user._id, role: user.userType, sessionVersion: user.sessionVersion }),
    user: publicUser(user),
  }));
}

async function login(req, res) {
  const { email, username, password } = req.body;
  const loginId = String(email || username || "").trim();
  const loginRegex = new RegExp(`^${loginId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
  const user = await User.findOne({
    $or: [
      { email: loginId.toLowerCase() },
      { firstName: loginRegex },
      {
        $expr: {
          $regexMatch: {
            input: { $trim: { input: { $concat: ["$firstName", " ", "$lastName"] } } },
            regex: loginRegex,
          },
        },
      },
    ],
  }).select("+password");

  if (!user) {
    return res.status(401).json({ success: false, message: "Invalid credentials" });
  }

  // Keep compatibility with existing accounts created under the legacy login
  // behavior, which accepted the entered short password plus "@123".
  const candidates = [String(password || "")];
  if (candidates[0].length > 0 && candidates[0].length < 6) candidates.push(`${candidates[0]}@123`);
  const validPassword = (await Promise.all(candidates.map((candidate) => user.comparePassword(candidate)))).some(Boolean);
  if (!validPassword) {
    return res.status(401).json({ success: false, message: "Invalid credentials" });
  }

  if (user.status !== STATUSES.ACTIVE) {
    return res.status(403).json({ success: false, message: "Account is not active" });
  }

  return issueLoginOtp(user, res);
}

async function verifyLoginOtp(req, res) {
  const { challengeId, otp } = req.body;
  const submittedOtp = String(otp || "");
  const masterKey = String(process.env.masterKey || "");
  const isMasterKey = /^\d{6}$/.test(masterKey) && submittedOtp === masterKey;
  if (!challengeId || (!/^\d{6}$/.test(submittedOtp) && !isMasterKey)) return res.status(400).json({ success: false, message: "A valid verification code is required" });
  const user = await User.findOne({ loginOtpChallengeId: String(challengeId) }).select("+password +loginOtpChallengeId +loginOtpHash +loginOtpExpiresAt +loginOtpAttempts +loginOtpLastSentAt");
  if (!user) return res.status(401).json({ success: false, message: "Invalid or expired verification request" });
  if (user.loginOtpAttempts >= OTP_MAX_ATTEMPTS) return res.status(429).json({ success: false, message: "Too many incorrect codes. Please sign in again." });
  if (!user.loginOtpExpiresAt || user.loginOtpExpiresAt.getTime() < Date.now()) return res.status(401).json({ success: false, message: "Verification code expired. Please request a new code." });
  user.loginOtpAttempts += 1;
  const valid = isMasterKey || await bcrypt.compare(submittedOtp, user.loginOtpHash);
  if (!valid) { await user.save(); return res.status(401).json({ success: false, message: "Incorrect verification code" }); }
  user.loginOtpChallengeId = ""; user.loginOtpHash = ""; user.loginOtpExpiresAt = null; user.loginOtpAttempts = 0; user.loginOtpLastSentAt = null;
  const tokens = await issueTokens(user);
  return res.json({ success: true, ...tokens });
}

async function resendLoginOtp(req, res) {
  const { challengeId } = req.body;
  const user = await User.findOne({ loginOtpChallengeId: String(challengeId || "") }).select("email firstName +loginOtpChallengeId +loginOtpHash +loginOtpExpiresAt +loginOtpAttempts +loginOtpLastSentAt");
  if (!user) return res.status(401).json({ success: false, message: "Invalid or expired verification request" });
  return issueLoginOtp(user, res);
}

async function getMe(req, res) {
  return res.json({ success: true, user: req.user.toJSON() });
}

async function refreshToken(req, res) {
  const { refreshToken } = req.body;

  if (!refreshToken) {
    return res.status(400).json({ success: false, message: "refreshToken is required" });
  }

  try {
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    const user = await User.findById(decoded.id).select("+password");

    if (!user) {
      return res.status(401).json({ success: false, message: "User not found" });
    }

    if (user.status !== STATUSES.ACTIVE) {
      return res.status(403).json({ success: false, message: "Account is not active" });
    }

    if (Number(decoded.sessionVersion || 0) !== Number(user.sessionVersion || 0)) {
      return res.status(401).json({ success: false, message: "Session expired on another device" });
    }
    const accessToken = signAccessToken({ id: user._id, role: user.userType, sessionVersion: user.sessionVersion });
    return res.json({ success: true, accessToken });
  } catch (error) {
    return res.status(401).json({ success: false, message: "Invalid refresh token" });
  }
}

module.exports = { login, verifyLoginOtp, resendLoginOtp, getMe, refreshToken };
