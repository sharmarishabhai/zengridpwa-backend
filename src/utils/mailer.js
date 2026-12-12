const nodemailer = require("nodemailer");

function getTransporter() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    throw new Error("SMTP is not configured");
  }
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || "false") === "true",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

async function sendLoginOtp({ to, name, otp }) {
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  return getTransporter().sendMail({
    from,
    to,
    subject: `${process.env.APP_NAME || "ZenGrid Solar"} login verification code`,
    text: `Hello ${name || ""}, your login verification code is ${otp}. It expires in ${process.env.LOGIN_OTP_TTL_MINUTES || 10} minutes. If you did not request this, ignore this email.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:520px"><h2>${process.env.APP_NAME || "ZenGrid Solar"} login verification</h2><p>Hello ${name || ""},</p><p>Use this one-time verification code to finish signing in:</p><div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:18px;background:#f3eef9;color:#4c118f;text-align:center">${otp}</div><p>This code expires in ${process.env.LOGIN_OTP_TTL_MINUTES || 10} minutes and can be used only once.</p><p>If you did not request this, ignore this email.</p></div>`,
  });
}

module.exports = { sendLoginOtp };
