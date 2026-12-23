const mongoose = require("mongoose");
const Lead = require("../models/Lead");
const Meeting = require("../models/Meeting");
const Quote = require("../models/Quote");
const Payment = require("../models/Payment");
const GstInvoice = require("../models/GstInvoice");
const ConfigItem = require("../models/ConfigItem");
const SystemSize = require("../models/SystemSize");
const SolarPanel = require("../models/SolarPanel");
const Inverter = require("../models/Inverter");
const StructureType = require("../models/StructureType");
const WiringOption = require("../models/WiringOption");
const DailyReport = require("../models/DailyReport");
const User = require("../models/User");
const { ROLES } = require("../utils/constants");
const { MEETING_STATUSES, LEAD_STATUSES } = require("../utils/leadConstants");

function ensureValidLeadId(leadId, res) {
  if (!mongoose.Types.ObjectId.isValid(leadId)) {
    res.status(400).json({ success: false, message: "Invalid leadId" });
    return false;
  }
  return true;
}

function makeNo(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

async function makeInvoiceNo() {
  const year = new Date().getFullYear();
  const prefix = `ZGS-INV-${year}-`;
  const last = await GstInvoice.findOne({ invoiceNo: new RegExp(`^${prefix}\\d{3}$`) })
    .sort({ invoiceNo: -1 })
    .select("invoiceNo")
    .lean();
  const previous = last ? Number(String(last.invoiceNo).slice(-3)) : 0;
  return `${prefix}${String(previous + 1).padStart(3, "0")}`;
}

function roleQuery(user) {
  if (user.userType === ROLES.ADMIN) return {};
  // Older/imported leads may not have assignedByUserId populated. LRMs also
  // own leads created directly from their workspace, so include both fields.
  if (user.userType === ROLES.LRM) {
    return { $or: [{ lrmAssignedToUserId: user._id }, { assignedByUserId: user._id }, { createdByUserId: user._id }] };
  }
  if (user.userType === ROLES.LRM_TL) return {};
  if (user.userType === ROLES.SC) return { assignedToUserId: user._id };
  return { _id: null };
}

function scopedQuery(user, extra = {}) {
  return { ...roleQuery(user), ...extra };
}

async function teamScopedActivityQuery(user, extra = {}) {
  if (user.userType !== ROLES.LRM_TL) return scopedQuery(user, extra);
  const team = await User.find({ userType: ROLES.LRM, reportsToUserId: user._id }).select("_id").lean();
  const ids = team.map((member) => member._id);
  return { ...extra, $or: [{ lrmAssignedToUserId: { $in: ids } }, { assignedByUserId: { $in: ids } }, { createdByUserId: { $in: ids } }, { assignedToUserId: { $in: ids } }] };
}

function paginationOptions(query) {
  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(query.limit || 25)));
  return { page, limit, skip: (page - 1) * limit };
}

function paginationMeta(total, page, limit) {
  return {
    total,
    page,
    limit,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
}

function canUseLead(user, lead) {
  if (user.userType === ROLES.ADMIN) return true;
  if (user.userType === ROLES.LRM) {
    return String(lead.lrmAssignedToUserId || lead.assignedByUserId || lead.createdByUserId || "") === String(user._id);
  }
  if (user.userType === ROLES.LRM_TL) return true;
  if (user.userType === ROLES.SC) return String(lead.assignedToUserId || "") === String(user._id);
  return false;
}

async function activeOption(id, fallback, type) {
  if (!id) return { name: fallback || "", item: null };
  const modelByType = {
    "system-size": SystemSize,
    "solar-panel": SolarPanel,
    inverter: Inverter,
    "structure-type": StructureType,
    wiring: WiringOption,
  };
  const Model = modelByType[type];
  const item = Model
    ? await Model.findOne({ _id: id, status: "active" })
    : await ConfigItem.findOne({ _id: id, type, status: "active" });
  return { name: item?.name || fallback || "", item };
}

async function addMeeting(req, res) {
  if (!ensureValidLeadId(req.params.leadId, res)) return;
  const lead = await Lead.findById(req.params.leadId);
  if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });
  if (!canUseLead(req.user, lead)) return res.status(403).json({ success: false, message: "Forbidden" });
  const { meetingDate, meetingTime = "", note = "", meetingStatus = MEETING_STATUSES.ASSIGNED } = req.body;
  if (!meetingDate) return res.status(400).json({ success: false, message: "meetingDate is required" });
  const meeting = await Meeting.create({
    leadId: lead._id,
    leadName: lead.customerName,
    phone: lead.phone,
    assignedTo: lead.assignedTo,
    assignedBy: lead.assignedBy,
    assignedToUserId: lead.assignedToUserId,
    assignedByUserId: lead.assignedByUserId,
    meetingDate,
    meetingTime,
    meetingStatus,
    note,
    createdByUserId: req.user._id,
  });
  lead.meetingDate = meetingDate;
  lead.meetingTime = meetingTime;
  lead.meetingStatus = meetingStatus;
  if (note) lead.note = lead.note ? `${lead.note}\n[Meeting] ${note}` : `[Meeting] ${note}`;
  await lead.save();
  return res.status(201).json({ success: true, meeting, lead });
}

async function listMeetings(req, res) {
  const dateFilter = req.query.date
    ? { meetingDate: req.query.date }
    : (req.query.dateFrom || req.query.dateTo)
      ? { meetingDate: { ...(req.query.dateFrom ? { $gte: req.query.dateFrom } : {}), ...(req.query.dateTo ? { $lte: req.query.dateTo } : {}) } }
      : {};
  const filter = await teamScopedActivityQuery(req.user, dateFilter);
  if (req.query.q) {
    const regex = new RegExp(String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$and = [...(filter.$and || []), { $or: [{ leadName: regex }, { phone: regex }] }];
  }
  const meetings = await Meeting.find(filter).sort({ meetingDate: 1, createdAt: -1 }).limit(500);
  return res.json({ success: true, meetings });
}

async function updateMeetingDone(req, res) {
  if (!ensureValidLeadId(req.params.leadId, res)) return;
  const lead = await Lead.findById(req.params.leadId);
  if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });
  if (!canUseLead(req.user, lead)) return res.status(403).json({ success: false, message: "Forbidden" });
  const { outcome, remarks = "", followUpDate = "", followUpTime = "" } = req.body;
  if (!outcome) return res.status(400).json({ success: false, message: "outcome is required" });
  // Complete the existing scheduled/started meeting instead of creating a
  // second record. Creating a new record leaves the old "started" meeting
  // visible in the SC queue, so the UI keeps showing "End Meeting".
  let meeting = await Meeting.findOne({
    leadId: lead._id,
    meetingStatus: { $ne: MEETING_STATUSES.DONE },
  }).sort({ createdAt: -1 });
  if (meeting) {
    meeting.meetingStatus = MEETING_STATUSES.DONE;
    meeting.note = remarks || meeting.note || "";
    meeting.updatedAt = new Date();
    await meeting.save();
  } else {
    meeting = await Meeting.create({
      leadId: lead._id,
      leadName: lead.customerName,
      phone: lead.phone,
      assignedTo: lead.assignedTo,
      assignedBy: lead.assignedBy,
      assignedToUserId: lead.assignedToUserId,
      assignedByUserId: lead.assignedByUserId,
      meetingDate: lead.meetingDate || new Date().toISOString().slice(0, 10),
      meetingTime: lead.meetingTime || "",
      meetingStatus: MEETING_STATUSES.DONE,
      note: remarks,
      createdByUserId: req.user._id,
    });
  }
  lead.meetingStatus = MEETING_STATUSES.DONE;
  lead.leadStatus = outcome;
  if (followUpDate) lead.followUpDate = followUpDate;
  if (followUpTime) lead.followUpTime = followUpTime;
  if (remarks) lead.note = lead.note ? `${lead.note}\n[Meeting] ${remarks}` : `[Meeting] ${remarks}`;
  await lead.save();
  return res.json({ success: true, meeting, lead });
}

async function addQuote(req, res) {
  if (!ensureValidLeadId(req.params.leadId, res)) return;
  const lead = await Lead.findById(req.params.leadId);
  if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });
  if (!canUseLead(req.user, lead)) return res.status(403).json({ success: false, message: "Forbidden" });
  const system = await activeOption(req.body.systemSizeConfigId, req.body.systemSize, "system-size");
  if (!system.item && !req.body.systemSize) return res.status(400).json({ success: false, message: "system size is required" });
  const panel = await activeOption(req.body.panelConfigId, req.body.panel, "solar-panel");
  const inverter = await activeOption(req.body.inverterConfigId, req.body.inverter, "inverter");
  const structure = await activeOption(req.body.structureConfigId, req.body.structure, "structure-type");
  const wiring = await activeOption(req.body.wiringConfigId, req.body.wiring, "wiring");
  const minimumPrice = Number(system.item?.systemPrice || req.body.minimumPrice || 0);
  const overheadPrice = Number(req.body.overheadPrice ?? req.body.topup ?? 0);
  const price = Number(req.body.price || minimumPrice + overheadPrice || 0);
  const discount1 = Number(req.body.discount1 || 0);
  const discount2 = Number(req.body.discount2 || 0);
  const extraDiscount = Number(req.body.extraDiscount || 0);
  const totalDiscount = discount1 + discount2 + extraDiscount;
  if (totalDiscount > price) return res.status(400).json({ success: false, message: "Discount cannot be more than system price" });
  const gstPercent = Number(req.body.gstPercent || 0);
  const netBeforeGst = Math.max(0, price - totalDiscount);
  // System price is GST-inclusive. Apply discounts first, then extract the
  // GST component from the discounted inclusive net price; never add GST on top.
  const gstAmount = Math.round((netBeforeGst * gstPercent) / (100 + gstPercent));
  const subsidy1 = Number(req.body.subsidy1 || 0);
  const subsidy2 = Number(req.body.subsidy2 || 0);
  const netPrice = netBeforeGst;
  const netEffectivePrice = Math.max(0, netPrice - subsidy1 - subsidy2);
  const quote = await Quote.create({
    quoteNo: makeNo("Q"),
    leadId: lead._id,
    leadName: lead.customerName,
    phone: lead.phone,
    whatsappNumber: lead.whatsappNumber,
    email: lead.email,
    address: lead.address,
    area: lead.area,
    monthlyBill: lead.monthlyBill,
    systemSize: system.name,
    systemSizeConfigId: system.item?._id || null,
    panel: panel.name,
    panelConfigId: panel.item?._id || null,
    inverter: inverter.name,
    inverterConfigId: inverter.item?._id || null,
    structure: structure.name,
    structureConfigId: structure.item?._id || null,
    wiring: wiring.name,
    wiringConfigId: wiring.item?._id || null,
    floor: req.body.floor || "",
    inverterLocation: req.body.inverterLocation || "",
    cleaning: req.body.cleaning || "No",
    minimumPrice,
    price,
    overheadPrice,
    topup: overheadPrice,
    discount1,
    discount2,
    extraDiscount,
    gstPercent,
    gstAmount,
    subsidy1,
    subsidy2,
    note: req.body.note || "",
    netPrice,
    netEffectivePrice,
    generatedByUserId: req.user._id,
    assignedToUserId: lead.assignedToUserId,
    assignedByUserId: lead.assignedByUserId,
  });
  return res.status(201).json({ success: true, quote });
}

async function listQuotes(req, res) {
  const { page, limit, skip } = paginationOptions(req.query);
  const filter = roleQuery(req.user);
  const [quotes, total] = await Promise.all([
    Quote.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Quote.countDocuments(filter),
  ]);
  return res.json({ success: true, quotes, pagination: paginationMeta(total, page, limit) });
}

async function addPayment(req, res) {
  if (!ensureValidLeadId(req.params.leadId, res)) return;
  const lead = await Lead.findById(req.params.leadId);
  if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });
  if (!canUseLead(req.user, lead)) return res.status(403).json({ success: false, message: "Forbidden" });
  const totalAmount = Number(req.body.totalAmount || 0);
  const paidAmount = Number(req.body.paidAmount || 0);
  if (!totalAmount || !paidAmount) return res.status(400).json({ success: false, message: "totalAmount and paidAmount are required" });
  const payment = await Payment.create({
    paymentNo: makeNo("P"),
    leadId: lead._id,
    leadName: lead.customerName,
    phone: lead.phone,
    whatsappNumber: lead.whatsappNumber,
    email: lead.email,
    address: lead.address,
    totalAmount,
    paidAmount,
    remainingAmount: Math.max(0, totalAmount - paidAmount),
    paymentMode: req.body.paymentMode || "Cash",
    receivedBy: req.body.receivedBy || "",
    notes: req.body.notes || req.body.note || "",
    paymentDate: req.body.paymentDate || new Date().toISOString().slice(0, 10),
    createdByUserId: req.user._id,
    assignedToUserId: lead.assignedToUserId,
    assignedByUserId: lead.assignedByUserId,
  });
  return res.status(201).json({ success: true, payment });
}

async function listPayments(req, res) {
  const { page, limit, skip } = paginationOptions(req.query);
  const filter = roleQuery(req.user);
  const [payments, total] = await Promise.all([
    Payment.find(filter).sort({ paymentDate: -1, createdAt: -1 }).skip(skip).limit(limit),
    Payment.countDocuments(filter),
  ]);
  return res.json({ success: true, payments, pagination: paginationMeta(total, page, limit) });
}

async function addGstInvoice(req, res) {
  if (!ensureValidLeadId(req.params.leadId, res)) return;
  const lead = await Lead.findById(req.params.leadId);
  if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });
  if (!canUseLead(req.user, lead)) return res.status(403).json({ success: false, message: "Forbidden" });
  const requestedInvoiceNo = String(req.body.invoiceNo || "").trim();
  if (requestedInvoiceNo && await GstInvoice.exists({ invoiceNo: requestedInvoiceNo })) return res.status(409).json({ success: false, message: "Invoice number already exists" });
  const latestQuote = await Quote.findOne({ leadId: lead._id }).sort({ createdAt: -1 }).select("inverter").lean();
  const invoiceData = {
    invoiceNo: requestedInvoiceNo || await makeInvoiceNo(),
    leadId: lead._id,
    leadName: lead.customerName,
    phone: lead.phone,
    whatsappNumber: lead.whatsappNumber,
    email: lead.email,
    customerName: req.body.customerName || lead.customerName,
    customerGSTIN: req.body.customerGSTIN || "",
    customerPAN: req.body.customerPAN || "",
    address: req.body.address || lead.address || "",
    inverter: latestQuote?.inverter || req.body.inverter || req.body.inverterNumber || "",
    inverterSerialNo: String(req.body.inverterSerialNo || "").trim(),
    taxableAmount: Number(req.body.taxableAmount || 0),
    cgst: Number(req.body.cgst || 0),
    sgst: Number(req.body.sgst || 0),
    igst: Number(req.body.igst || 0),
    notes: req.body.notes || req.body.note || "",
    createdByUserId: req.user._id,
    assignedToUserId: lead.assignedToUserId,
    assignedByUserId: lead.assignedByUserId,
  };
  let invoice;
  try {
    invoice = await GstInvoice.create(invoiceData);
  } catch (error) {
    if (error?.code === 11000 && error?.keyPattern?.invoiceNo) return res.status(409).json({ success: false, message: "Invoice number already exists" });
    throw error;
  }
  return res.status(201).json({ success: true, invoice });
}

async function updateGstInvoice(req, res) {
  if (!mongoose.Types.ObjectId.isValid(req.params.invoiceId)) return res.status(400).json({ success: false, message: "Invalid invoice id" });
  const invoice = await GstInvoice.findById(req.params.invoiceId);
  if (!invoice) return res.status(404).json({ success: false, message: "GST invoice not found" });
  const lead = await Lead.findById(invoice.leadId);
  if (!lead) return res.status(404).json({ success: false, message: "Lead not found" });
  if (!canUseLead(req.user, lead)) return res.status(403).json({ success: false, message: "Forbidden" });
  const requestedInvoiceNo = String(req.body.invoiceNo ?? invoice.invoiceNo).trim();
  if (!requestedInvoiceNo) return res.status(400).json({ success: false, message: "Invoice number is required" });
  const duplicate = await GstInvoice.findOne({ invoiceNo: requestedInvoiceNo, _id: { $ne: invoice._id } }).select("_id").lean();
  if (duplicate) return res.status(409).json({ success: false, message: "Invoice number already exists" });
  const latestQuote = await Quote.findOne({ leadId: lead._id }).sort({ createdAt: -1 }).select("inverter").lean();
  const editable = ["customerName", "customerGSTIN", "customerPAN", "address", "inverterSerialNo", "taxableAmount", "cgst", "sgst", "igst", "notes"];
  invoice.invoiceNo = requestedInvoiceNo;
  editable.forEach((field) => {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) invoice[field] = ["taxableAmount", "cgst", "sgst", "igst"].includes(field) ? Number(req.body[field] || 0) : req.body[field] || "";
  });
  invoice.inverter = latestQuote?.inverter || req.body.inverter || req.body.inverterNumber || invoice.inverter || "";
  await invoice.save();
  return res.json({ success: true, invoice });
}

async function verifyGstNumber(req, res) {
  const gstin = String(req.params.gstin || "").trim().toUpperCase();
  if (!/^[0-9A-Z]{15}$/.test(gstin)) return res.status(400).json({ success: false, message: "Enter a valid 15-character GSTIN" });
  const apiKey = process.env.GST_VERIFY_API_KEY;
  if (!apiKey) return res.status(503).json({ success: false, message: "GST verification is not configured. Add GST_VERIFY_API_KEY on the backend." });
  const response = await fetch(`${process.env.GST_VERIFY_API_URL || "https://gstin.cloud/api/v1/verify"}/${encodeURIComponent(gstin)}`, { headers: { "X-API-Key": apiKey, Accept: "application/json" } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success === false || !result.data) return res.status(422).json({ success: false, message: result.message || "GSTIN could not be verified" });
  const data = result.data;
  return res.json({ success: true, verified: { gstin, customerName: data.trade_name || data.legal_name || "", customerPAN: data.pan || "", address: data.address || "", status: data.status || "", legalName: data.legal_name || "", tradeName: data.trade_name || "", state: data.state || "" } });
}

async function listGstInvoices(req, res) {
  const { page, limit, skip } = paginationOptions(req.query);
  const filter = roleQuery(req.user);
  const [invoices, total] = await Promise.all([
    GstInvoice.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    GstInvoice.countDocuments(filter),
  ]);
  return res.json({ success: true, invoices, pagination: paginationMeta(total, page, limit) });
}

async function dashboardSummary(req, res) {
  const query = roleQuery(req.user);
  let metricQuery = query;
  if (req.user.userType === ROLES.LRM_TL) {
    const team = await User.find({ userType: ROLES.LRM, reportsToUserId: req.user._id }).select("_id").lean();
    const teamIds = team.map((member) => member._id);
    metricQuery = { $or: [{ lrmAssignedToUserId: { $in: teamIds } }, { assignedByUserId: { $in: teamIds } }, { createdByUserId: { $in: teamIds } }] };
  }
  const FollowUp = require("../models/FollowUp");
  const today = new Date().toISOString().slice(0, 10);

  const [totalLeads, won, leadStatusRows, monthlyLeadRows, totalFollowUps, followUpsToday, overdueFollowUps, meetingsTotal, meetingsDone, totalQuotes, totalPayments, totalGstInvoices, paymentTotals, monthlyPaymentRows, recentPayments] = await Promise.all([
    Lead.countDocuments(metricQuery),
    Lead.countDocuments({ ...metricQuery, leadStatus: LEAD_STATUSES.WON }),
    Lead.aggregate([{ $match: metricQuery }, { $group: { _id: "$leadStatus", count: { $sum: 1 } } }]),
    Lead.aggregate([{ $match: metricQuery }, { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    FollowUp.countDocuments(metricQuery),
    FollowUp.countDocuments({ ...metricQuery, followUpDate: today }),
    FollowUp.countDocuments({ ...metricQuery, followUpDate: { $ne: "", $lt: today } }),
    Meeting.countDocuments(metricQuery),
    Meeting.countDocuments({ ...metricQuery, meetingStatus: MEETING_STATUSES.DONE }),
    Quote.countDocuments(metricQuery),
    Payment.countDocuments(metricQuery),
    GstInvoice.countDocuments(metricQuery),
    Payment.aggregate([{ $match: metricQuery }, { $group: { _id: null, revenueTotal: { $sum: "$paidAmount" }, pendingAmount: { $sum: "$remainingAmount" } } }]),
    Payment.aggregate([{ $match: metricQuery }, { $group: { _id: { $substrBytes: ["$paymentDate", 0, 7] }, amount: { $sum: "$paidAmount" } } }, { $sort: { _id: 1 } }]),
    Payment.find(metricQuery).sort({ paymentDate: -1, createdAt: -1 }).limit(5).select("paymentNo leadName paidAmount remainingAmount paymentDate").lean(),
  ]);

  const monthlyLeads = Object.fromEntries(monthlyLeadRows.map((row) => [row._id, row.count]));
  let assignedQuery = { ...query, $or: [{ lrmAssignedToUserId: { $ne: null } }, { assignedByUserId: { $ne: null } }, { createdByUserId: { $ne: null } }] };
  if (req.user.userType === ROLES.LRM_TL) {
    assignedQuery = metricQuery;
  }
  const [totalAssignedLeads, assignedToSc, unassignedToSc] = await Promise.all([
    Lead.countDocuments(assignedQuery),
    Lead.countDocuments({ ...metricQuery, assignedToUserId: { $ne: null } }),
    Lead.countDocuments({ ...metricQuery, $or: [{ assignedToUserId: null }, { assignedToUserId: { $exists: false } }] }),
  ]);
  const monthlyRevenue = Object.fromEntries(monthlyPaymentRows.filter((row) => row._id).map((row) => [row._id, row.amount]));
  const leadStatus = Object.fromEntries(leadStatusRows.map((row) => [row._id, row.count]));
  const totals = paymentTotals[0] || { revenueTotal: 0, pendingAmount: 0 };
  return res.json({
    success: true,
    summary: {
      totalLeads, totalFollowUps, followUpsToday, overdueFollowUps, meetingsTotal, meetingsDone,
      totalQuotes, totalPayments, totalGstInvoices, totalAssignedLeads, assignedToSc, unassignedToSc,
      revenueTotal: totals.revenueTotal || 0,
      pendingAmount: totals.pendingAmount || 0,
      won,
      monthlyLeads,
      monthlyRevenue,
      leadStatus,
      recentPayments,
    },
  });
}

async function saveDailyReport(req, res) {
  if (![ROLES.ADMIN, ROLES.LRM, ROLES.LRM_TL].includes(req.user.userType)) {
    return res.status(403).json({ success: false, message: "Only LRM or admin can submit daily report" });
  }
  const targetUserId = req.body.lrmUserId || req.user._id;
  if (req.user.userType === ROLES.LRM_TL) {
    const target = await User.findById(targetUserId).select("userType reportsToUserId");
    if (!target || (target._id.toString() !== req.user._id.toString() && !(target.userType === ROLES.LRM && String(target.reportsToUserId || "") === String(req.user._id)))) return res.status(403).json({ success: false, message: "You can submit reports only for your team" });
  } else if (req.user.userType !== ROLES.ADMIN && String(targetUserId) !== String(req.user._id)) {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }
  const reportDate = req.body.reportDate || new Date().toISOString().slice(0, 10);
  const metric = (value) => Math.max(0, Math.floor(Number(value) || 0));
  const report = await DailyReport.findOneAndUpdate(
    { reportDate, lrmUserId: targetUserId },
    {
      reportDate,
      lrmUserId: targetUserId,
      lrmName: req.body.lrmName || `${req.user.firstName} ${req.user.lastName}`.trim(),
      totalCalls: metric(req.body.totalCalls),
      connectedCalls: metric(req.body.connectedCalls),
      meetingsScheduled: metric(req.body.meetingsScheduled),
      meetingsDone: metric(req.body.meetingsDone),
      ordersClosed: metric(req.body.ordersClosed),
      note: req.body.note || "",
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return res.json({ success: true, report });
}

async function listDailyReports(req, res) {
  let filter = req.user.userType === ROLES.ADMIN ? {} : { lrmUserId: req.user._id };
  if (req.query.reportDate) filter.reportDate = req.query.reportDate;
  if (req.user.userType === ROLES.LRM_TL) {
    const team = await User.find({ $or: [{ reportsToUserId: req.user._id }, { createdBy: req.user._id }], userType: ROLES.LRM }).select("_id").lean();
    filter = { lrmUserId: { $in: [req.user._id, ...team.map((u) => u._id)] } };
  }
  const reports = await DailyReport.find(filter).sort({ reportDate: -1 }).limit(120);
  return res.json({ success: true, reports });
}

async function teamPerformance(req, res) {
  const now = new Date();
  const allTime = String(req.query.period || "") === "all";
  const requestedMonth = /^\d{4}-\d{2}$/.test(String(req.query.month || "")) ? String(req.query.month) : `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const [requestedYear, requestedMonthNumber] = requestedMonth.split("-").map(Number);
  const monthStart = `${requestedYear}-${String(requestedMonthNumber).padStart(2, "0")}-01`;
  const nextMonth = new Date(Date.UTC(requestedYear, requestedMonthNumber, 1));
  const monthEnd = `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, "0")}-01`;
  let teamIds = [];
  if (req.user.userType === ROLES.LRM_TL) {
    const team = await User.find({ $or: [{ reportsToUserId: req.user._id }, { createdBy: req.user._id }], userType: ROLES.LRM }).select("_id").lean();
    teamIds = [req.user._id, ...team.map((u) => u._id)];
  }
  const leadFilter = req.user.userType === ROLES.LRM
    ? { $or: [{ lrmAssignedToUserId: req.user._id }, { assignedByUserId: req.user._id }, { createdByUserId: req.user._id }] }
    : req.user.userType === ROLES.LRM_TL ? { $or: [{ lrmAssignedToUserId: { $in: teamIds } }, { assignedByUserId: { $in: teamIds } }, { createdByUserId: { $in: teamIds } }] }
    : {};
  const monthLeadFilter = leadFilter;
  const reportFilter = req.user.userType === ROLES.LRM ? { lrmUserId: req.user._id } : req.user.userType === ROLES.LRM_TL ? { lrmUserId: { $in: teamIds } } : {};
  if (!allTime) reportFilter.reportDate = { $gte: monthStart, $lt: monthEnd };
  const [leads, reports, users, scUsers] = await Promise.all([
    Lead.find(monthLeadFilter).select("assignedTo assignedBy assignedToUserId assignedByUserId lrmAssignedToUserId leadStatus meetingStatus meetingDate updatedAt"),
    DailyReport.find(reportFilter).sort({ reportDate: -1 }),
    User.find(req.user.userType === ROLES.LRM_TL ? { _id: { $in: teamIds }, status: "active" } : req.user.userType === ROLES.LRM ? { _id: req.user._id, status: "active" } : req.query.scope === "lrm" ? { userType: ROLES.LRM, status: "active" } : { userType: { $in: [ROLES.LRM, ROLES.LRM_TL] }, status: "active" }).select("firstName lastName userType performanceTargets").lean(),
    User.find(req.user.userType === ROLES.ADMIN ? { userType: ROLES.SC, status: "active" } : { _id: null }).select("_id firstName lastName").lean(),
  ]);
  const scById = new Map(scUsers.map((user) => [String(user._id), user]));
  const scByName = new Map(scUsers.map((user) => [`${user.firstName} ${user.lastName}`.trim().toLowerCase(), user]));
  const scMap = new Map(scUsers.map((user) => [String(user._id), { userId: user._id, name: `${user.firstName} ${user.lastName}`.trim(), totalAssigned: 0, meetingsDone: 0, ordersClosed: 0 }]));
  const lrmMap = new Map();
  users.forEach((user) => lrmMap.set(String(user._id), { userId: user._id, role: user.userType, name: `${user.firstName} ${user.lastName}`.trim(), totalCalls: 0, connectedCalls: 0, meetingsScheduled: 0, meetingsDone: 0, ordersClosed: 0 }));
  leads.forEach((lead) => {
    // A lead without a meeting date must not count as a meeting in all-time
    // mode. The selected period is based on the meeting date, not on when the
    // lead was last edited.
    const meetingInPeriod = Boolean(lead.meetingDate) && (allTime || String(lead.meetingDate).slice(0, 7) === requestedMonth);
    const meetingDoneInPeriod = meetingInPeriod && lead.meetingStatus === MEETING_STATUSES.DONE;
    // Leads do not have a dedicated closedAt field yet. Use the status-change
    // timestamp when available, while accepting the meeting date for legacy
    // records whose order was closed from the meeting workflow.
    const closedInPeriod = lead.leadStatus === LEAD_STATUSES.WON && (allTime || String(lead.updatedAt || "").slice(0, 7) === requestedMonth || String(lead.meetingDate || "").slice(0, 7) === requestedMonth);
    const assignedSc = (lead.assignedToUserId && scById.get(String(lead.assignedToUserId))) || scByName.get(String(lead.assignedTo || "").trim().toLowerCase());
    // Only actual SC accounts belong in SC Performance. Legacy free-text
    // values can contain LRM names and must not create SC rows.
    const scKey = assignedSc ? String(assignedSc._id) : "";
    const lrmKey = String(lead.lrmAssignedToUserId || lead.assignedByUserId || lead.assignedBy || "unassigned");
    // Performance lists are user lists, not a dump of orphaned lead records.
    // Never manufacture an "Unassigned" LRM row for the admin/TL reports.
    if (!lrmMap.has(lrmKey) && lrmKey !== "unassigned") {
      lrmMap.set(lrmKey, { userId: lead.lrmAssignedToUserId || lead.assignedByUserId || null, name: lead.assignedBy || "", totalCalls: 0, connectedCalls: 0, meetingsScheduled: 0, meetingsDone: 0, ordersClosed: 0 });
    }
    const sc = scKey ? scMap.get(scKey) : null;
    if (sc) {
      if (meetingInPeriod || closedInPeriod) sc.totalAssigned += 1;
      if (meetingDoneInPeriod) sc.meetingsDone += 1;
      if (closedInPeriod) sc.ordersClosed += 1;
    }
    const lrm = lrmMap.get(lrmKey);
    if (lrm) {
      if (meetingInPeriod) lrm.meetingsScheduled += 1;
      if (meetingDoneInPeriod) lrm.meetingsDone += 1;
      if (closedInPeriod) lrm.ordersClosed += 1;
    }
  });
  reports.forEach((report) => {
    const key = String(report.lrmUserId);
    if (!lrmMap.has(key)) lrmMap.set(key, { userId: report.lrmUserId, name: report.lrmName, totalCalls: 0, connectedCalls: 0, meetingsScheduled: 0, meetingsDone: 0, ordersClosed: 0 });
    const row = lrmMap.get(key);
    // Calls are entered in Daily Reports. Meetings and orders are derived
    // from leads above so manually typed report values cannot duplicate them.
    row.totalCalls += Number(report.totalCalls || 0);
    row.connectedCalls += Number(report.connectedCalls || 0);
  });
  return res.json({
    success: true,
    sc: Array.from(scMap.values()).map((r) => ({ ...r, conversionPercentage: r.meetingsDone ? Math.round((r.ordersClosed / r.meetingsDone) * 100) : 0 })),
    lrm: Array.from(lrmMap.values()).map((r) => ({ ...r, period: allTime ? "all" : requestedMonth, targets: users.find((u) => String(u._id) === String(r.userId))?.performanceTargets || {}, conversionPercentage: r.meetingsDone ? Math.round((r.ordersClosed / r.meetingsDone) * 100) : 0 })),
  });
}

// Role-specific entry points keep the API contract explicit for each
// workspace. The shared calculators remain centralized so counts cannot drift
// between dashboard variants.
async function lrmDashboard(req, res) { return dashboardSummary(req, res); }
async function lrmTlDashboard(req, res) { return dashboardSummary(req, res); }
async function adminDashboard(req, res) { return dashboardSummary(req, res); }
async function myPerformance(req, res) { return teamPerformance(req, res); }
async function lrmPerformance(req, res) { req.query.scope = "lrm"; return teamPerformance(req, res); }
async function teamPerformanceForLrmTl(req, res) { return teamPerformance(req, res); }
async function adminPerformance(req, res) { return teamPerformance(req, res); }

module.exports = {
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
};
