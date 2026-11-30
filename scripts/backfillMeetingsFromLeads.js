require("dotenv").config();
const mongoose = require("mongoose");
const Lead = require("../src/models/Lead");
const Meeting = require("../src/models/Meeting");
const { MEETING_STATUSES } = require("../src/utils/leadConstants");

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const leads = await Lead.find({ meetingDate: { $nin: [null, ""] } }).lean();
  let created = 0;
  let updated = 0;
  let skipped = 0;
  const operations = [];
  for (const lead of leads) {
    const createdByUserId = lead.createdByUserId || lead.updatedByUserId || lead.assignedToUserId || lead.assignedByUserId;
    if (!createdByUserId) {
      skipped += 1;
      continue;
    }
    operations.push({ updateOne: {
      filter: { leadId: lead._id, meetingDate: lead.meetingDate },
      update: {
        $set: {
          leadName: lead.customerName,
          phone: lead.phone,
          assignedTo: lead.assignedTo || "",
          assignedBy: lead.assignedBy || "",
          assignedToUserId: lead.assignedToUserId || null,
          assignedByUserId: lead.assignedByUserId || null,
          meetingTime: lead.meetingTime || "",
          meetingStatus: lead.meetingStatus || MEETING_STATUSES.ASSIGNED,
          note: lead.note || "",
        },
        $setOnInsert: { createdByUserId },
      },
      upsert: true,
    }});
  }
  for (let i = 0; i < operations.length; i += 500) {
    const result = await Meeting.bulkWrite(operations.slice(i, i + 500), { ordered: false });
    created += result.upsertedCount || 0;
    updated += (result.matchedCount || 0);
  }

  console.log(JSON.stringify({ scanned: leads.length, created, updated, skipped }, null, 2));
  await mongoose.disconnect();
}

run().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exitCode = 1;
});
