import { ClientPromise } from "./promise.model.js";
import { PromiseNotification } from "./notification.model.js";
import { PromiseTask } from "./task.model.js";
import User from "../auth/user.model.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_INTERVAL_MS = 60 * 60 * 1000;

const utcDayStart = (value) => {
  const date = new Date(value);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
};

const notifyUsers = async ({
  workspaceId,
  userIds,
  promiseId = null,
  taskId = null,
  type,
  title,
  message,
}) => {
  const recipientIds = [...new Set(userIds.map((id) => String(id)))];
  if (!recipientIds.length) return;
  await PromiseNotification.insertMany(
    recipientIds.map((userId) => ({
      workspaceId,
      userId,
      promiseId,
      taskId,
      type,
      title,
      message,
    })),
  );
};

export const sendPromiseNotifications = notifyUsers;

const sendDeduplicatedReminder = async (promise, users, type, title, message) => {
  const dueDay = new Date(utcDayStart(promise.dueDate)).toISOString().slice(0, 10);
  const notifications = users.map((user) => {
    const recipientId = String(user._id);
    return PromiseNotification.updateOne(
      {
        userId: user._id,
        dedupeKey: `${promise._id}:${dueDay}:${type}:${recipientId}`,
      },
      {
        $setOnInsert: {
          workspaceId: promise.workspaceId,
          userId: user._id,
          promiseId: promise._id,
          type,
          title,
          message,
          dedupeKey: `${promise._id}:${dueDay}:${type}:${recipientId}`,
        },
      },
      { upsert: true, runValidators: true },
    ).catch((error) => {
      if (error.code !== 11000) throw error;
    });
  });
  await Promise.all(notifications);
};

export const processPromiseDeadlineReminders = async (now = new Date()) => {
  const today = utcDayStart(now);
  const upperBound = new Date(today + 3 * DAY_MS);
  const promises = await ClientPromise.find({
    status: "in_progress",
    dueDate: { $gte: new Date(today), $lt: upperBound },
  })
    .select("workspaceId clientName title dueDate assignedEmployeeId")
    .lean();

  for (const promise of promises) {
    const daysUntilDue = Math.floor((utcDayStart(promise.dueDate) - today) / DAY_MS);
    if (daysUntilDue !== 2 && daysUntilDue !== 0) continue;

    const recipients = await User.find({
      workspaceId: promise.workspaceId,
      role: { $in: ["admin", "trainer"] },
    })
      .select("_id")
      .lean();
    if (promise.assignedEmployeeId) {
      recipients.push({ _id: promise.assignedEmployeeId });
    }

    const type =
      daysUntilDue === 2 ? "promise_due_in_two_days" : "promise_due_today";
    const title =
      daysUntilDue === 2
        ? "Client promise due in 2 days"
        : "Client promise due today";
    const message = `${promise.clientName}: ${promise.title}`;
    await sendDeduplicatedReminder(promise, recipients, type, title, message);
  }
};

export const startPromiseDeadlineReminderScheduler = () => {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await PromiseNotification.init();
      await processPromiseDeadlineReminders();
    } catch (error) {
      console.error("Promise deadline reminder job failed:", error.message);
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(run, REMINDER_INTERVAL_MS);
  timer.unref();
};

export const removeScreenshotData = (task) => {
  if (!task) return task;
  const response = typeof task.toObject === "function" ? task.toObject() : { ...task };
  if (response.screenshot) {
    response.screenshot = {
      contentType: response.screenshot.contentType,
      originalName: response.screenshot.originalName,
      url: `/api/promises/tasks/${response._id}/screenshot`,
    };
  }
  return response;
};

export const findPendingTaskForPromise = (promiseId) =>
  PromiseTask.exists({ promiseId, status: "pending_review" });
