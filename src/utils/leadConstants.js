const LEAD_STATUSES = {
  NEW: "New Lead",
  CONTACTED: "Contacted",
  INTERESTED: "Interested",
  FOLLOW_UP: "Follow Up",
  NOT_AVAILABLE: "Not Available",
  NOT_PICKING_CALL: "Not Picking Call",
  RESCHEDULED: "Rescheduled",
  NOT_INTERESTED: "Not Interested",
  WON: "Won",
  LOST: "Lost",
};

const MEETING_STATUSES = {
  ASSIGNED: "assigned",
  STARTED: "started",
  DONE: "done",
};

const SOURCES = {
  WEBSITE: "Website",
  SOCIAL_MEDIA: "Social Media",
  FIELD_VISIT: "Field Visit",
  IMPORT: "Import",
};

const LRM_LEAD_STATUSES = {
  NEW: "New Lead",
  CALLBACK: "Call Back",
  HOT: "Hot",
  AVERAGE: "Average",
  COLD: "Cold",
  JUNK: "Junk",
  WON: "Won",
  FOLLOW_UP: "Follow Up",
  INSTALLED_PLANT: "Installed plant",
};

module.exports = { LEAD_STATUSES, LRM_LEAD_STATUSES, MEETING_STATUSES, SOURCES };
