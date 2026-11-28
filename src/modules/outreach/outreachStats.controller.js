import { EmailLog } from "./emailLog.model.js";
import { WhatsappLog } from "./whatsappLog.model.js";

const ignoredWhatsAppDeliveryErrorCodes = [131049, 131026, 130472];

const getDateParts = (date, timeZone) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  return Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
};

const getDateKey = (date, timeZone) => {
  const { year, month, day } = getDateParts(date, timeZone);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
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

const shiftDateKey = (dateKey, days) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
};

const getSuccessfulDailySends = async (Model, match, timeZone) =>
  Model.aggregate([
    { $match: match },
    {
      $group: {
        _id: {
          date: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$createdAt",
              timezone: timeZone,
            },
          },
          hour: { $hour: { date: "$createdAt", timezone: timeZone } },
          category: {
            $cond: [
              { $in: [{ $ifNull: ["$category", ""] }, ["", "Uncategorized"]] },
              "Uncategorized",
              "$category",
            ],
          },
        },
        count: { $sum: 1 },
      },
    },
    { $sort: { "_id.date": 1, "_id.hour": 1 } },
  ]);

const getDailyBreakdown = (startDate, endDate, whatsappSends, emailSends) => {
  const days = new Map();
  for (
    let date = startDate;
    date <= endDate;
    date = shiftDateKey(date, 1)
  ) {
    days.set(date, {
      date,
      whatsapp: { count: 0, byHour: [], byCategory: [], delivered: [] },
      email: { count: 0, byHour: [], byCategory: [], sentRecipients: [] },
    });
  }

  const addSends = (dailySends, channel) => {
    for (const send of dailySends) {
      const daily = days.get(send._id.date);
      if (!daily) continue;

      daily[channel].count += send.count;
      const hour = `${String(send._id.hour).padStart(2, "0")}:00`;
      const hourlyCount = daily[channel].byHour.find(
        (item) => item.hour === hour,
      );
      if (hourlyCount) hourlyCount.count += send.count;
      else daily[channel].byHour.push({ hour, count: send.count });

      const categoryCount = daily[channel].byCategory.find(
        (item) => item.category === send._id.category,
      );
      if (categoryCount) categoryCount.count += send.count;
      else
        daily[channel].byCategory.push({
          category: send._id.category,
          count: send.count,
        });
    }
  };

  addSends(whatsappSends, "whatsapp");
  addSends(emailSends, "email");

  return [...days.values()].map((daily) => ({
    ...daily,
    whatsapp: {
      ...daily.whatsapp,
      deliveredCount: daily.whatsapp.delivered.length,
    },
    email: {
      ...daily.email,
      sentRecipientCount: daily.email.sentRecipients.length,
    },
    totalCount: daily.whatsapp.count + daily.email.count,
  }));
};

const getDailyRecipients = async (Model, match, timeZone, channel) => {
  const fields =
    channel === "whatsapp"
      ? "phone name messageId templateName category createdAt deliveryStatus deliveryStatusUpdatedAt"
      : "recipientEmail recipientName subject category createdAt";
  const logs = await Model.find(match)
    .select(fields)
    .sort({ createdAt: 1 })
    .lean();
  const recipientsByDate = new Map();

  for (const log of logs) {
    const date = getDateKey(log.createdAt, timeZone);
    const recipients = recipientsByDate.get(date) || [];
    recipients.push(
      channel === "whatsapp"
        ? {
            recipient: log.phone,
            name: log.name || "",
            messageId: log.messageId || null,
            templateName: log.templateName || null,
            category: log.category || "Uncategorized",
            deliveryStatus: log.deliveryStatus,
            sentAt: log.createdAt,
            deliveredAt: log.deliveryStatusUpdatedAt || null,
          }
        : {
            recipient: log.recipientEmail,
            name: log.recipientName || "",
            subject: log.subject,
            category: log.category || "Uncategorized",
            sentAt: log.createdAt,
          },
    );
    recipientsByDate.set(date, recipients);
  }

  return recipientsByDate;
};

const getPeriodTotals = (daily) => {
  const totals = {
    whatsapp: 0,
    email: 0,
    total: 0,
    whatsappDeliveredCount: 0,
    emailSentRecipientCount: 0,
    whatsappByCategory: new Map(),
    emailByCategory: new Map(),
  };

  for (const item of daily) {
    totals.whatsapp += item.whatsapp.count;
    totals.email += item.email.count;
    totals.total += item.totalCount;
    totals.whatsappDeliveredCount += item.whatsapp.deliveredCount;
    totals.emailSentRecipientCount += item.email.sentRecipientCount;

    for (const [channel, key] of [
      ["whatsapp", "whatsappByCategory"],
      ["email", "emailByCategory"],
    ]) {
      for (const category of item[channel].byCategory) {
        totals[key].set(
          category.category,
          (totals[key].get(category.category) || 0) + category.count,
        );
      }
    }
  }

  return {
    ...totals,
    whatsappByCategory: [...totals.whatsappByCategory].map(
      ([category, count]) => ({ category, count }),
    ),
    emailByCategory: [...totals.emailByCategory].map(
      ([category, count]) => ({ category, count }),
    ),
  };
};

const getTodaySends = async (Model, match, timeZone, channel) => {
  const logs = await Model.find(match)
    .select(
      channel === "whatsapp"
        ? "phone messageId templateName category createdAt deliveryStatus"
        : "recipientEmail recipientName subject category createdAt",
    )
    .sort({ createdAt: 1 })
    .lean();

  return logs.map((log) => ({
    ...(channel === "whatsapp"
      ? {
          recipient: log.phone,
          messageId: log.messageId || null,
          templateName: log.templateName || null,
          category: log.category || "Uncategorized",
          deliveryStatus: log.deliveryStatus || null,
        }
      : {
          recipient: log.recipientEmail,
          name: log.recipientName || "",
          subject: log.subject,
          category: log.category || "Uncategorized",
        }),
    sentAt: log.createdAt,
    time: new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).format(log.createdAt),
  }));
};

export const getOutreachStats = async (req, res) => {
  const timeZone =
    typeof req.query.timezone === "string" ? req.query.timezone : "Asia/Kolkata";

  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    return res.status(400).json({
      success: false,
      message: "Invalid timezone. Provide a valid IANA timezone.",
    });
  }

  try {
    const now = new Date();
    const today = getDateKey(now, timeZone);
    const { from, to } = req.query;
    const hasDateRange = from !== undefined || to !== undefined;
    const isDateKey = (value) =>
      typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
      new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;

    if (
      hasDateRange &&
      (!isDateKey(from) ||
        !isDateKey(to) ||
        from > to ||
        to > today ||
        shiftDateKey(from, 366) < to)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Provide valid from and to dates (YYYY-MM-DD), with from <= to, no future dates, and a maximum range of 367 days.",
      });
    }

    const weekStart = shiftDateKey(today, -6);
    const monthStart = `${today.slice(0, 7)}-01`;
    const todayStart = getZonedMidnightUtc(today, timeZone);
    const tomorrowStart = getZonedMidnightUtc(
      shiftDateKey(today, 1),
      timeZone,
    );
    const monthStartUtc = getZonedMidnightUtc(monthStart, timeZone);
    const rangeStartUtc = hasDateRange
      ? getZonedMidnightUtc(from, timeZone)
      : monthStartUtc;
    const queryStartUtc =
      rangeStartUtc < monthStartUtc ? rangeStartUtc : monthStartUtc;
    const queryStart = new Date(
      queryStartUtc.getTime() - 24 * 60 * 60 * 1000,
    );

    const whatsappMatch = {
      status: "Success",
      direction: "outbound",
      deliveryStatus: { $ne: "failed" },
      "deliveryErrors.code": {
        $nin: ignoredWhatsAppDeliveryErrorCodes,
      },
      createdAt: { $gte: queryStart, $lte: now },
    };
    const emailMatch = {
      status: "Success",
      createdAt: { $gte: queryStart, $lte: now },
    };

    const deliveredWhatsappMatch = {
      status: "Success",
      direction: "outbound",
      deliveryStatus: { $in: ["delivered", "read"] },
      createdAt: { $gte: queryStart, $lte: now },
    };
    const [
      whatsappByDay,
      emailByDay,
      todayWhatsapp,
      todayEmail,
      deliveredWhatsappByDay,
      sentEmailsByDay,
    ] = await Promise.all([
      getSuccessfulDailySends(WhatsappLog, whatsappMatch, timeZone),
      getSuccessfulDailySends(EmailLog, emailMatch, timeZone),
      getTodaySends(
        WhatsappLog,
        {
          status: "Success",
          direction: "outbound",
          deliveryStatus: { $ne: "failed" },
          "deliveryErrors.code": {
            $nin: ignoredWhatsAppDeliveryErrorCodes,
          },
          createdAt: { $gte: todayStart, $lt: tomorrowStart },
        },
        timeZone,
        "whatsapp",
      ),
      getTodaySends(
        EmailLog,
        {
          status: "Success",
          createdAt: { $gte: todayStart, $lt: tomorrowStart },
        },
        timeZone,
        "email",
      ),
      getDailyRecipients(
        WhatsappLog,
        deliveredWhatsappMatch,
        timeZone,
        "whatsapp",
      ),
      getDailyRecipients(EmailLog, emailMatch, timeZone, "email"),
    ]);

    const addDailyRecipients = (daily, channel, recipientsByDate, field) => {
      for (const item of daily) {
        item[channel][field] = recipientsByDate.get(item.date) || [];
      }
      return daily.map((item) => ({
        ...item,
        [channel]:
          channel === "whatsapp"
            ? {
                ...item.whatsapp,
                deliveredCount: item.whatsapp.delivered.length,
              }
            : {
                ...item.email,
                sentRecipientCount: item.email.sentRecipients.length,
              },
      }));
    };

    const monthDailyBase = getDailyBreakdown(
      monthStart,
      today,
      whatsappByDay,
      emailByDay,
    );
    const monthDaily = addDailyRecipients(
      addDailyRecipients(
        monthDailyBase,
        "whatsapp",
        deliveredWhatsappByDay,
        "delivered",
      ),
      "email",
      sentEmailsByDay,
      "sentRecipients",
    );
    const weekDaily = monthDaily.filter(
      (daily) => daily.date >= weekStart && daily.date <= today,
    );
    const todayDaily = monthDaily.find((daily) => daily.date === today);
    const weeklyTotals = getPeriodTotals(weekDaily);
    const monthlyTotals = getPeriodTotals(monthDaily);
    const rangeDailyBase = hasDateRange
      ? getDailyBreakdown(from, to, whatsappByDay, emailByDay)
      : null;
    const rangeDaily = rangeDailyBase
      ? addDailyRecipients(
          addDailyRecipients(
            rangeDailyBase,
            "whatsapp",
            deliveredWhatsappByDay,
            "delivered",
          ),
          "email",
          sentEmailsByDay,
          "sentRecipients",
        )
      : null;
    const rangeTotals = rangeDaily ? getPeriodTotals(rangeDaily) : null;

    return res.status(200).json({
      success: true,
      timezone: timeZone,
      generatedAt: now,
      today: {
        date: today,
        whatsappCount: todayDaily.whatsapp.count,
        emailCount: todayDaily.email.count,
        totalCount: todayDaily.totalCount,
        whatsappDeliveredCount: todayDaily.whatsapp.deliveredCount,
        emailSentRecipientCount: todayDaily.email.sentRecipientCount,
        whatsappByCategory: todayDaily.whatsapp.byCategory,
        emailByCategory: todayDaily.email.byCategory,
        whatsapp: {
          count: todayDaily.whatsapp.count,
          sent: todayWhatsapp,
          deliveredCount: todayDaily.whatsapp.deliveredCount,
          delivered: todayDaily.whatsapp.delivered,
        },
        email: {
          count: todayDaily.email.count,
          sent: todayEmail,
          sentRecipientCount: todayDaily.email.sentRecipientCount,
          sentRecipients: todayDaily.email.sentRecipients,
        },
      },
      weekly: {
        from: weekStart,
        to: today,
        whatsappCount: weeklyTotals.whatsapp,
        emailCount: weeklyTotals.email,
        totalCount: weeklyTotals.total,
        whatsappDeliveredCount: weeklyTotals.whatsappDeliveredCount,
        emailSentRecipientCount: weeklyTotals.emailSentRecipientCount,
        whatsappByCategory: weeklyTotals.whatsappByCategory,
        emailByCategory: weeklyTotals.emailByCategory,
        daily: weekDaily,
      },
      monthly: {
        month: today.slice(0, 7),
        from: monthStart,
        to: today,
        whatsappCount: monthlyTotals.whatsapp,
        emailCount: monthlyTotals.email,
        totalCount: monthlyTotals.total,
        whatsappDeliveredCount: monthlyTotals.whatsappDeliveredCount,
        emailSentRecipientCount: monthlyTotals.emailSentRecipientCount,
        whatsappByCategory: monthlyTotals.whatsappByCategory,
        emailByCategory: monthlyTotals.emailByCategory,
        daily: monthDaily,
      },
      ...(rangeDaily
        ? {
            range: {
              from,
              to,
              whatsappCount: rangeTotals.whatsapp,
              emailCount: rangeTotals.email,
              totalCount: rangeTotals.total,
              whatsappDeliveredCount: rangeTotals.whatsappDeliveredCount,
              emailSentRecipientCount: rangeTotals.emailSentRecipientCount,
              whatsappByCategory: rangeTotals.whatsappByCategory,
              emailByCategory: rangeTotals.emailByCategory,
              daily: rangeDaily,
            },
          }
        : {}),
    });
  } catch (err) {
    console.error("Failed to fetch outreach stats:", err.message);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch outreach statistics",
    });
  }
};
