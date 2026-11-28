import { EmailLog } from "./emailLog.model.js";
import { WhatsappLog } from "./whatsappLog.model.js";

const isDateKey = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
  new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;

const shiftDateKey = (dateKey, days) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
};

const getZonedMidnightUtc = (dateKey, timeZone) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const targetUtc = Date.UTC(year, month - 1, day);
  let timestamp = targetUtc;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(timestamp));
    const values = Object.fromEntries(
      parts
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, Number(part.value)]),
    );
    const representedUtc = Date.UTC(
      values.year,
      values.month - 1,
      values.day,
      values.hour,
      values.minute,
      values.second,
    );
    timestamp += targetUtc - representedUtc;
  }

  return new Date(timestamp);
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const buildMatch = ({
  channel,
  status,
  deliveryStatus,
  searchRegex,
  createdAt,
}) => {
  const match = {};

  if (status !== "all") {
    match.status = status === "success" ? "Success" : "Failed";
  }
  if (createdAt) match.createdAt = createdAt;
  if (channel === "whatsapp") match.direction = "outbound";
  if (channel === "whatsapp" && deliveryStatus !== "all") {
    match.deliveryStatus = deliveryStatus;
  }

  if (searchRegex) {
    match.$or =
      channel === "email"
        ? [
            { recipientEmail: searchRegex },
            { recipientName: searchRegex },
            { subject: searchRegex },
            { message: searchRegex },
            { category: searchRegex },
          ]
        : [
            { phone: searchRegex },
            { name: searchRegex },
            { templateName: searchRegex },
            { message: searchRegex },
            { category: searchRegex },
          ];
  }

  return match;
};

const emailProjection = {
  _id: { $toString: "$_id" },
  channel: { $literal: "email" },
  recipient: "$recipientEmail",
  recipientName: "$recipientName",
  category: "$category",
  subject: "$subject",
  templateName: { $literal: null },
  message: "$message",
  status: "$status",
  deliveryStatus: { $literal: null },
  deliveryErrors: { $literal: [] },
  error: "$error",
  createdAt: "$createdAt",
};

const whatsappProjection = {
  _id: { $toString: "$_id" },
  channel: { $literal: "whatsapp" },
  recipient: "$phone",
  recipientName: "$name",
  category: "$category",
  subject: { $literal: null },
  templateName: "$templateName",
  message: "$message",
  status: "$status",
  deliveryStatus: "$deliveryStatus",
  deliveryErrors: "$deliveryErrors",
  error: "$error",
  createdAt: "$createdAt",
};

export const getOutreachHistory = async (req, res) => {
  const {
    channel = "all",
    status = "all",
    deliveryStatus = "all",
    search,
    from,
    to,
    page: pageParam = "1",
    limit: limitParam = "25",
    timezone = "Asia/Kolkata",
  } = req.query;

  if (!["all", "email", "whatsapp"].includes(channel)) {
    return res.status(400).json({
      success: false,
      message: "channel must be all, email, or whatsapp",
    });
  }
  if (!["all", "success", "failed"].includes(status)) {
    return res.status(400).json({
      success: false,
      message: "status must be all, success, or failed",
    });
  }
  if (
    !["all", "sent", "delivered", "read", "failed"].includes(deliveryStatus)
  ) {
    return res.status(400).json({
      success: false,
      message:
        "deliveryStatus must be all, sent, delivered, read, or failed",
    });
  }
  if (channel === "email" && deliveryStatus !== "all") {
    return res.status(400).json({
      success: false,
      message: "deliveryStatus filter is only available for WhatsApp logs",
    });
  }
  if (
    (from !== undefined && !isDateKey(from)) ||
    (to !== undefined && !isDateKey(to)) ||
    (from !== undefined && to !== undefined && from > to)
  ) {
    return res.status(400).json({
      success: false,
      message: "from and to must be valid YYYY-MM-DD dates with from <= to",
    });
  }
  if (
    search !== undefined &&
    (typeof search !== "string" || search.length > 100)
  ) {
    return res.status(400).json({
      success: false,
      message: "search must be a string with at most 100 characters",
    });
  }

  const page = Number(pageParam);
  const limit = Number(limitParam);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  ) {
    return res.status(400).json({
      success: false,
      message:
        "page must be a positive integer and limit must be between 1 and 100",
    });
  }
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset)) {
    return res.status(400).json({
      success: false,
      message: "page and limit exceed the supported pagination range",
    });
  }

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    return res.status(400).json({
      success: false,
      message: "Invalid timezone. Provide a valid IANA timezone.",
    });
  }

  try {
    const createdAt = {};
    if (from) createdAt.$gte = getZonedMidnightUtc(from, timezone);
    if (to) {
      createdAt.$lt = getZonedMidnightUtc(
        shiftDateKey(to, 1),
        timezone,
      );
    }

    const searchRegex =
      typeof search === "string" && search.trim()
        ? { $regex: escapeRegex(search.trim()), $options: "i" }
        : null;
    const dateFilter =
      Object.keys(createdAt).length > 0 ? createdAt : null;
    const emailMatch = buildMatch({
      channel: "email",
      status,
      deliveryStatus,
      searchRegex,
      createdAt: dateFilter,
    });
    const whatsappMatch = buildMatch({
      channel: "whatsapp",
      status,
      deliveryStatus,
      searchRegex,
      createdAt: dateFilter,
    });

    const pipeline = [
      {
        $match:
          channel === "whatsapp" ? { _id: { $exists: false } } : emailMatch,
      },
      { $project: emailProjection },
    ];

    if (channel !== "email") {
      pipeline.push({
        $unionWith: {
          coll: WhatsappLog.collection.name,
          pipeline: [
            { $match: whatsappMatch },
            { $project: whatsappProjection },
          ],
        },
      });
    }

    pipeline.push(
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          data: [{ $skip: offset }, { $limit: limit }],
          metadata: [{ $count: "total" }],
        },
      },
    );

    const [result] = await EmailLog.aggregate(pipeline);
    const total = result?.metadata[0]?.total || 0;
    const totalPages = Math.ceil(total / limit);

    return res.status(200).json({
      success: true,
      filters: {
        channel,
        status,
        deliveryStatus,
        search: search?.trim() || "",
        from: from || null,
        to: to || null,
        timezone,
      },
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1 && total > 0,
      },
      data: result?.data || [],
    });
  } catch (err) {
    console.error("Failed to fetch outreach history:", err.message);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch outreach history",
    });
  }
};
