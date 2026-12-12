const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { ROLES, STATUSES } = require("../utils/constants");

const userSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    phoneNumber: { type: String, required: true, trim: true, unique: true },
    alternateNumber: { type: String, trim: true, default: "" },
    email: { type: String, required: true, trim: true, lowercase: true, unique: true },
    password: { type: String, required: true, select: false },
    sessionVersion: { type: Number, default: 0 },
    profileImage: { type: String, default: "" },
    userType: { type: String, enum: Object.values(ROLES), required: true },
    status: { type: String, enum: Object.values(STATUSES), default: STATUSES.ACTIVE },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reportsToUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    lastLoginAt: { type: Date, default: null },
    loginOtpChallengeId: { type: String, select: false, default: "" },
    loginOtpHash: { type: String, select: false, default: "" },
    loginOtpExpiresAt: { type: Date, select: false, default: null },
    loginOtpAttempts: { type: Number, select: false, default: 0 },
    loginOtpLastSentAt: { type: Date, select: false, default: null },
    performanceTargets: {
      meetingsScheduled: { type: Number, default: 0 },
      meetingsDone: { type: Number, default: 0 },
      ordersClosed: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

userSchema.index({ userType: 1 }, { unique: true, partialFilterExpression: { userType: "maintenance_cleaning_partner" } });

userSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

userSchema.methods.comparePassword = function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

userSchema.set("toJSON", {
  transform(_doc, ret) {
    delete ret.password;
    return ret;
  },
});

module.exports = mongoose.model("User", userSchema);
