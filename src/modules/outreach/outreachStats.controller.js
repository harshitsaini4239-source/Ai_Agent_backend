import { EmailLog } from "./emailLog.model.js";
import { WhatsappLog } from "./whatsappLog.model.js";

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
      whatsapp: { count: 0, byHour: [] },
      email: { count: 0, byHour: [] },
    });
  }

  const addSends = (dailySends, channel) => {
    for (const send of dailySends) {
      const daily = days.get(send._id.date);
      if (!daily) continue;

      daily[channel].count += send.count;
      daily[channel].byHour.push({
        hour: `${String(send._id.hour).padStart(2, "0")}:00`,
        count: send.count,
      });
    }
  };

  addSends(whatsappSends, "whatsapp");
  addSends(emailSends, "email");

  return [...days.values()].map((daily) => ({
    ...daily,
    totalCount: daily.whatsapp.count + daily.email.count,
  }));
};

const getPeriodTotals = (daily) =>
  daily.reduce(
    (totals, item) => ({
      whatsapp: totals.whatsapp + item.whatsapp.count,
      email: totals.email + item.email.count,
      total: totals.total + item.totalCount,
    }),
    { whatsapp: 0, email: 0, total: 0 },
  );

const getTodaySends = async (Model, match, timeZone, channel) => {
  const logs = await Model.find(match)
    .select(
      channel === "whatsapp"
        ? "phone messageId templateName createdAt"
        : "recipientEmail subject createdAt",
    )
    .sort({ createdAt: 1 })
    .lean();

  return logs.map((log) => ({
    ...(channel === "whatsapp"
      ? {
          recipient: log.phone,
          messageId: log.messageId || null,
          templateName: log.templateName || null,
        }
      : { recipient: log.recipientEmail, subject: log.subject }),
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
    const weekStart = shiftDateKey(today, -6);
    const monthStart = `${today.slice(0, 7)}-01`;
    const todayStart = getZonedMidnightUtc(today, timeZone);
    const tomorrowStart = getZonedMidnightUtc(
      shiftDateKey(today, 1),
      timeZone,
    );
    const monthStartUtc = getZonedMidnightUtc(monthStart, timeZone);
    const monthQueryStart = new Date(monthStartUtc.getTime() - 24 * 60 * 60 * 1000);

    const whatsappMatch = {
      status: "Success",
      direction: "outbound",
      createdAt: { $gte: monthQueryStart, $lte: now },
    };
    const emailMatch = {
      status: "Success",
      createdAt: { $gte: monthQueryStart, $lte: now },
    };

    const [whatsappByDay, emailByDay, todayWhatsapp, todayEmail] =
      await Promise.all([
        getSuccessfulDailySends(WhatsappLog, whatsappMatch, timeZone),
        getSuccessfulDailySends(EmailLog, emailMatch, timeZone),
        getTodaySends(
          WhatsappLog,
          {
            status: "Success",
            direction: "outbound",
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
      ]);

    const monthDaily = getDailyBreakdown(
      monthStart,
      today,
      whatsappByDay,
      emailByDay,
    );
    const weekDaily = monthDaily.filter(
      (daily) => daily.date >= weekStart && daily.date <= today,
    );
    const todayDaily = monthDaily.find((daily) => daily.date === today);
    const weeklyTotals = getPeriodTotals(weekDaily);
    const monthlyTotals = getPeriodTotals(monthDaily);

    return res.status(200).json({
      success: true,
      timezone: timeZone,
      generatedAt: now,
      today: {
        date: today,
        whatsappCount: todayDaily.whatsapp.count,
        emailCount: todayDaily.email.count,
        totalCount: todayDaily.totalCount,
        whatsapp: { count: todayWhatsapp.length, sent: todayWhatsapp },
        email: { count: todayEmail.length, sent: todayEmail },
      },
      weekly: {
        from: weekStart,
        to: today,
        whatsappCount: weeklyTotals.whatsapp,
        emailCount: weeklyTotals.email,
        totalCount: weeklyTotals.total,
        daily: weekDaily,
      },
      monthly: {
        month: today.slice(0, 7),
        from: monthStart,
        to: today,
        whatsappCount: monthlyTotals.whatsapp,
        emailCount: monthlyTotals.email,
        totalCount: monthlyTotals.total,
        daily: monthDaily,
      },
    });
  } catch (err) {
    console.error("Failed to fetch outreach stats:", err.message);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch outreach statistics",
    });
  }
};
