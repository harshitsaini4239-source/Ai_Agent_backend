import { timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import { ENV } from "../../config/env.js";
import User from "../auth/user.model.js";
import { PromiseClient } from "./client.model.js";
import { ClientPromise } from "./promise.model.js";
import { PromiseTask } from "./task.model.js";
import { PromiseNotification } from "./notification.model.js";
import {
  findPendingTaskForPromise,
  removeScreenshotData,
  sendPromiseNotifications,
} from "./promise.service.js";

const WORKSPACE_ID = "main";

const responseError = (res, status, message) =>
  res.status(status).json({ success: false, message });

const isValidId = (id) => mongoose.isValidObjectId(id);

const getWorkspace = (req, res) => {
  if (req.user.workspaceId !== WORKSPACE_ID) {
    responseError(res, 403, "Your account is not assigned to this workspace");
    return null;
  }
  return WORKSPACE_ID;
};

const getPromiseQuery = (req) => {
  const query = { workspaceId: WORKSPACE_ID };
  if (req.user.role === "employee") query.assignedEmployeeId = req.user._id;
  return query;
};

const notifyWorkspaceRoles = async (workspaceId, roles, details) => {
  const users = await User.find({
    workspaceId,
    role: { $in: roles },
  })
    .select("_id")
    .lean();
  await sendPromiseNotifications({
    workspaceId,
    userIds: users.map((user) => user._id),
    ...details,
  });
};

const promiseDetails = async (promise) => {
  const [tasks, client] = await Promise.all([
    PromiseTask.find({ promiseId: promise._id })
      .select("-screenshot.data")
      .sort({ createdAt: -1 })
      .populate("employeeId", "name email")
      .populate("assignedTrainerId", "name email")
      .lean(),
    PromiseClient.findById(promise.clientId)
      .select("name email phone address isActive")
      .lean(),
  ]);
  return {
    ...promise,
    client,
    tasks: tasks.map(removeScreenshotData),
  };
};

export const bootstrapPromiseAdmin = async (req, res) => {
  const configuredToken = ENV.PROMISES_BOOTSTRAP_TOKEN || "";
  const providedToken =
    typeof req.body?.token === "string" ? req.body.token : "";
  const configured = Buffer.from(configuredToken);
  const provided = Buffer.from(providedToken);
  if (configured.length < 32) {
    return responseError(
      res,
      503,
      "Configure a strong PROMISES_BOOTSTRAP_TOKEN on the backend first",
    );
  }
  if (
    configured.length !== provided.length ||
    !timingSafeEqual(configured, provided)
  ) {
    return responseError(res, 401, "Invalid admin setup token");
  }

  try {
    await User.init();
    if (await User.exists({ role: "admin" })) {
      return responseError(res, 409, "The initial admin has already been set");
    }
    const admin = await User.findOneAndUpdate(
      { _id: req.user._id, role: { $ne: "admin" } },
      { $set: { role: "admin", workspaceId: WORKSPACE_ID } },
      { new: true, runValidators: true },
    ).select("_id name email role workspaceId");
    if (!admin) {
      return responseError(res, 409, "This account cannot be promoted");
    }
    return res.status(200).json({
      success: true,
      message: "Initial workspace admin configured",
      data: admin,
    });
  } catch (error) {
    if (error.code === 11000) {
      return responseError(res, 409, "The initial admin has already been set");
    }
    console.error("Promise admin bootstrap failed:", error.message);
    return responseError(res, 500, "Admin setup failed");
  }
};

export const listTeamMembers = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  try {
    const members = await User.find({ workspaceId: WORKSPACE_ID })
      .select("_id name email role createdAt")
      .sort({ name: 1 })
      .lean();
    return res.status(200).json({ success: true, data: members });
  } catch (error) {
    console.error("Promise team lookup failed:", error.message);
    return responseError(res, 500, "Team lookup failed");
  }
};

export const assignTeamRole = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  const email =
    typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const role = req.body?.role;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return responseError(res, 400, "A valid account email is required");
  }
  if (!["trainer", "employee"].includes(role)) {
    return responseError(res, 400, "Role must be trainer or employee");
  }

  try {
    const member = await User.findOne({ email });
    if (!member) return responseError(res, 404, "User account not found");
    if (String(member._id) === String(req.user._id)) {
      return responseError(res, 400, "The admin account role cannot be changed here");
    }
    if (
      member.role === "admin" ||
      (member.workspaceId && member.workspaceId !== WORKSPACE_ID)
    ) {
      return responseError(res, 409, "This account cannot be assigned to this workspace");
    }
    if (member.workspaceId === WORKSPACE_ID && member.role !== role) {
      const activeAssignments =
        member.role === "trainer"
          ? await ClientPromise.exists({
              workspaceId: WORKSPACE_ID,
              assignedTrainerId: member._id,
              status: "in_progress",
            })
          : await ClientPromise.exists({
              workspaceId: WORKSPACE_ID,
              assignedEmployeeId: member._id,
              status: "in_progress",
            });
      if (activeAssignments) {
        return responseError(
          res,
          409,
          "Resolve this member's in-progress promises before changing their role",
        );
      }
    }
    member.role = role;
    member.workspaceId = WORKSPACE_ID;
    await member.save();
    return res.status(200).json({
      success: true,
      data: {
        id: member._id,
        name: member.name,
        email: member.email,
        role: member.role,
        workspaceId: member.workspaceId,
      },
    });
  } catch (error) {
    console.error("Promise team role assignment failed:", error.message);
    return responseError(res, 400, "Team role assignment failed");
  }
};

export const listClients = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  const includeInactive = req.query.includeInactive === "true";
  if (includeInactive && req.user.role !== "admin") {
    return responseError(res, 403, "Only admins can view inactive clients");
  }
  try {
    const filter = { workspaceId: WORKSPACE_ID };
    if (!includeInactive) filter.isActive = true;
    const clients = await PromiseClient.find(filter)
      .sort({ name: 1 })
      .lean();
    return res.status(200).json({ success: true, data: clients });
  } catch (error) {
    console.error("Promise client list failed:", error.message);
    return responseError(res, 500, "Client list failed");
  }
};

export const createClient = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  const { name, email = "", phone = "", address = "" } = req.body || {};
  if (
    typeof name !== "string" ||
    !name.trim() ||
    [email, phone, address].some((value) => typeof value !== "string")
  ) {
    return responseError(res, 400, "Client name is required and optional details must be strings");
  }
  if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return responseError(res, 400, "Client email is invalid");
  }
  try {
    const client = await PromiseClient.create({
      workspaceId: WORKSPACE_ID,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      address: address.trim(),
      createdBy: req.user._id,
    });
    return res.status(201).json({ success: true, data: client });
  } catch (error) {
    console.error("Promise client creation failed:", error.message);
    return responseError(res, 400, "Client creation failed");
  }
};

export const updateClient = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  if (!isValidId(req.params.clientId)) {
    return responseError(res, 400, "Invalid client ID");
  }
  const allowedFields = ["name", "email", "phone", "address", "isActive"];
  const updates = {};
  for (const field of allowedFields) {
    if (req.body?.[field] === undefined) continue;
    if (field === "isActive") {
      if (typeof req.body[field] !== "boolean") {
        return responseError(res, 400, "isActive must be a boolean");
      }
      updates[field] = req.body[field];
      continue;
    }
    if (typeof req.body[field] !== "string") {
      return responseError(res, 400, `${field} must be a string`);
    }
    updates[field] =
      field === "email"
        ? req.body[field].trim().toLowerCase()
        : req.body[field].trim();
  }
  if (updates.name === "") return responseError(res, 400, "Client name cannot be empty");
  if (updates.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.email)) {
    return responseError(res, 400, "Client email is invalid");
  }
  if (!Object.keys(updates).length) {
    return responseError(res, 400, "At least one client field is required");
  }
  try {
    const client = await PromiseClient.findOneAndUpdate(
      { _id: req.params.clientId, workspaceId: WORKSPACE_ID },
      { $set: updates },
      { new: true, runValidators: true },
    );
    if (!client) return responseError(res, 404, "Client not found");
    return res.status(200).json({ success: true, data: client });
  } catch (error) {
    console.error("Promise client update failed:", error.message);
    return responseError(res, 400, "Client update failed");
  }
};

export const createPromise = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  const { clientId, title, description, dueDate } = req.body || {};
  if (
    !isValidId(clientId) ||
    typeof title !== "string" ||
    !title.trim() ||
    typeof description !== "string" ||
    !description.trim()
  ) {
    return responseError(res, 400, "clientId, title, and description are required");
  }
  const parsedDueDate = new Date(dueDate);
  if (!dueDate || Number.isNaN(parsedDueDate.getTime())) {
    return responseError(res, 400, "A valid dueDate is required");
  }
  try {
    const client = await PromiseClient.findOne({
      _id: clientId,
      workspaceId: WORKSPACE_ID,
      isActive: true,
    });
    if (!client) return responseError(res, 404, "Active client not found");
    const promise = await ClientPromise.create({
      workspaceId: WORKSPACE_ID,
      clientId: client._id,
      clientName: client.name,
      title: title.trim(),
      description: description.trim(),
      dueDate: parsedDueDate,
      createdBy: req.user._id,
    });
    return res.status(201).json({ success: true, data: promise });
  } catch (error) {
    console.error("Client promise creation failed:", error.message);
    return responseError(res, 400, "Promise creation failed");
  }
};

export const listPromises = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  const filter = getPromiseQuery(req);
  if (req.query.status !== undefined) {
    if (!["in_progress", "fulfilled"].includes(req.query.status)) {
      return responseError(res, 400, "status must be in_progress or fulfilled");
    }
    filter.status = req.query.status;
  }
  if (req.query.clientId !== undefined) {
    if (!isValidId(req.query.clientId)) {
      return responseError(res, 400, "Invalid client ID");
    }
    filter.clientId = req.query.clientId;
  }
  try {
    const promises = await ClientPromise.find(filter)
      .populate("assignedTrainerId", "name email")
      .populate("assignedEmployeeId", "name email")
      .sort({ dueDate: 1, createdAt: -1 })
      .lean();
    return res.status(200).json({ success: true, data: promises });
  } catch (error) {
    console.error("Promise list failed:", error.message);
    return responseError(res, 500, "Promise list failed");
  }
};

export const getPromise = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  if (!isValidId(req.params.promiseId)) {
    return responseError(res, 400, "Invalid promise ID");
  }
  try {
    const promise = await ClientPromise.findOne({
      ...getPromiseQuery(req),
      _id: req.params.promiseId,
    })
      .populate("assignedTrainerId", "name email")
      .populate("assignedEmployeeId", "name email")
      .lean();
    if (!promise) return responseError(res, 404, "Promise not found");
    return res.status(200).json({
      success: true,
      data: await promiseDetails(promise),
    });
  } catch (error) {
    console.error("Promise detail lookup failed:", error.message);
    return responseError(res, 500, "Promise detail lookup failed");
  }
};

export const assignPromise = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  const { employeeId } = req.body || {};
  if (!isValidId(req.params.promiseId) || !isValidId(employeeId)) {
    return responseError(res, 400, "Valid promiseId and employeeId are required");
  }
  try {
    const promise = await ClientPromise.findOne({
      workspaceId: WORKSPACE_ID,
      _id: req.params.promiseId,
    });
    if (!promise) return responseError(res, 404, "Promise not found");
    if (promise.status !== "in_progress") {
      return responseError(res, 409, "A fulfilled promise cannot be reassigned");
    }
    if (
      req.user.role === "trainer" &&
      promise.assignedTrainerId &&
      String(promise.assignedTrainerId) !== String(req.user._id)
    ) {
      return responseError(res, 403, "This promise is assigned to another trainer");
    }
    if (await findPendingTaskForPromise(promise._id)) {
      return responseError(res, 409, "A task is awaiting trainer review");
    }
    const employee = await User.findOne({
      _id: employeeId,
      workspaceId: WORKSPACE_ID,
      role: "employee",
    }).select("_id name");
    if (!employee) return responseError(res, 404, "Workspace employee not found");

    promise.assignedTrainerId = req.user._id;
    promise.assignedEmployeeId = employee._id;
    await promise.save();
    await sendPromiseNotifications({
      workspaceId: WORKSPACE_ID,
      userIds: [employee._id],
      promiseId: promise._id,
      type: "promise_assigned",
      title: "A client promise was assigned to you",
      message: `${promise.clientName}: ${promise.title}`,
    });
    return res.status(200).json({ success: true, data: promise });
  } catch (error) {
    console.error("Promise assignment failed:", error.message);
    return responseError(res, 500, "Promise assignment failed");
  }
};

export const submitPromiseTask = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  const { title, description } = req.body || {};
  if (
    !isValidId(req.params.promiseId) ||
    typeof title !== "string" ||
    !title.trim() ||
    typeof description !== "string" ||
    !description.trim()
  ) {
    return responseError(res, 400, "title and description are required");
  }
  if (!req.file) return responseError(res, 400, "A PNG or JPEG screenshot is required");
  const isPng =
    req.file.mimetype === "image/png" &&
    req.file.buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg =
    req.file.mimetype === "image/jpeg" &&
    req.file.buffer[0] === 0xff &&
    req.file.buffer[1] === 0xd8 &&
    req.file.buffer[2] === 0xff;
  if (!isPng && !isJpeg) {
    return responseError(res, 400, "Screenshot must be a valid PNG or JPEG image");
  }

  try {
    await PromiseTask.init();
    const promise = await ClientPromise.findOne({
      _id: req.params.promiseId,
      workspaceId: WORKSPACE_ID,
      assignedEmployeeId: req.user._id,
      status: "in_progress",
    });
    if (!promise) {
      return responseError(res, 404, "An assigned in-progress promise was not found");
    }
    if (await findPendingTaskForPromise(promise._id)) {
      return responseError(res, 409, "A task is already awaiting trainer review");
    }
    const task = await PromiseTask.create({
      workspaceId: WORKSPACE_ID,
      promiseId: promise._id,
      assignedTrainerId: promise.assignedTrainerId,
      employeeId: req.user._id,
      title: title.trim(),
      description: description.trim(),
      screenshot: {
        data: req.file.buffer,
        contentType: req.file.mimetype,
        originalName: req.file.originalname,
      },
    });
    await sendPromiseNotifications({
      workspaceId: WORKSPACE_ID,
      userIds: [promise.assignedTrainerId],
      promiseId: promise._id,
      taskId: task._id,
      type: "promise_task_submitted",
      title: "Promise task is awaiting review",
      message: `${promise.clientName}: ${task.title}`,
    });
    return res.status(201).json({
      success: true,
      data: removeScreenshotData(task),
    });
  } catch (error) {
    console.error("Promise task submission failed:", error.message);
    if (error.code === 11000) {
      return responseError(res, 409, "A task is already awaiting trainer review");
    }
    return responseError(res, 500, "Promise task submission failed");
  }
};

export const listPromiseTasks = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  const filter = { workspaceId: WORKSPACE_ID };
  if (req.user.role === "employee") filter.employeeId = req.user._id;
  if (req.user.role === "trainer") filter.assignedTrainerId = req.user._id;
  if (req.query.status !== undefined) {
    if (!["pending_review", "approved", "rejected"].includes(req.query.status)) {
      return responseError(res, 400, "Invalid task status");
    }
    filter.status = req.query.status;
  }
  try {
    const tasks = await PromiseTask.find(filter)
      .select("-screenshot.data")
      .sort({ createdAt: -1 })
      .populate("employeeId", "name email")
      .populate("assignedTrainerId", "name email")
      .lean();
    return res.status(200).json({
      success: true,
      data: tasks.map(removeScreenshotData),
    });
  } catch (error) {
    console.error("Promise task list failed:", error.message);
    return responseError(res, 500, "Promise task list failed");
  }
};

export const getPromiseTaskScreenshot = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  if (!isValidId(req.params.taskId)) {
    return responseError(res, 400, "Invalid task ID");
  }
  try {
    const task = await PromiseTask.findOne({
      _id: req.params.taskId,
      workspaceId: WORKSPACE_ID,
    }).select("+screenshot.data");
    if (!task) return responseError(res, 404, "Task not found");
    if (
      req.user.role === "employee" &&
      String(task.employeeId) !== String(req.user._id)
    ) {
      return responseError(res, 403, "You cannot view this task screenshot");
    }
    if (
      req.user.role === "trainer" &&
      String(task.assignedTrainerId) !== String(req.user._id)
    ) {
      return responseError(res, 403, "You cannot view this task screenshot");
    }
    res.setHeader("Content-Type", task.screenshot.contentType);
    res.setHeader("Content-Disposition", "inline");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    return res.status(200).send(task.screenshot.data);
  } catch (error) {
    console.error("Promise screenshot lookup failed:", error.message);
    return responseError(res, 500, "Screenshot lookup failed");
  }
};

export const reviewPromiseTask = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  if (!isValidId(req.params.taskId)) {
    return responseError(res, 400, "Invalid task ID");
  }
  const { decision, reviewNote = "" } = req.body || {};
  if (!["approved", "rejected"].includes(decision)) {
    return responseError(res, 400, "decision must be approved or rejected");
  }
  if (typeof reviewNote !== "string") {
    return responseError(res, 400, "reviewNote must be a string");
  }
  try {
    const task = await PromiseTask.findOne({
      _id: req.params.taskId,
      workspaceId: WORKSPACE_ID,
      ...(req.user.role === "trainer"
        ? { assignedTrainerId: req.user._id }
        : {}),
      status: "pending_review",
    }).lean();
    if (!task) return responseError(res, 404, "Pending task for this trainer was not found");
    const pendingPromise = await ClientPromise.findOne({
      _id: task.promiseId,
      workspaceId: WORKSPACE_ID,
      status: "in_progress",
    });
    if (!pendingPromise) {
      return responseError(res, 409, "Promise is no longer in progress");
    }

    const reviewedAt = new Date();
    const reviewedTask = await PromiseTask.findOneAndUpdate(
      { _id: task._id, status: "pending_review" },
      {
        $set: {
          status: decision,
          reviewNote: reviewNote.trim(),
          reviewedBy: req.user._id,
          reviewedAt,
        },
      },
      { new: true, runValidators: true },
    );
    if (!reviewedTask) {
      return responseError(res, 409, "Task has already been reviewed");
    }
    let promise = pendingPromise;

    if (decision === "approved") {
      try {
        promise = await ClientPromise.findOneAndUpdate(
          { _id: pendingPromise._id, status: "in_progress" },
          {
            $set: {
              status: "fulfilled",
              fulfilledAt: reviewedAt,
              fulfilledBy: req.user._id,
              fulfilledTaskId: task._id,
            },
          },
          { new: true, runValidators: true },
        );
      } catch (error) {
        await PromiseTask.updateOne(
          { _id: reviewedTask._id, status: decision },
          {
            $set: { status: "pending_review", reviewNote: "" },
            $unset: { reviewedBy: 1, reviewedAt: 1 },
          },
        );
        throw error;
      }
      if (!promise) {
        await PromiseTask.updateOne(
          { _id: reviewedTask._id, status: decision },
          {
            $set: { status: "pending_review", reviewNote: "" },
            $unset: { reviewedBy: 1, reviewedAt: 1 },
          },
        );
        return responseError(res, 409, "Promise is no longer in progress");
      }
      await notifyWorkspaceRoles(WORKSPACE_ID, ["admin"], {
        promiseId: promise._id,
        taskId: reviewedTask._id,
        type: "promise_fulfilled",
        title: "Client promise fulfilled",
        message: `${promise.clientName}: ${promise.title}`,
      });
    }
    await sendPromiseNotifications({
      workspaceId: WORKSPACE_ID,
      userIds: [task.employeeId],
      promiseId: promise._id,
      taskId: reviewedTask._id,
      type: `promise_task_${decision}`,
      title: decision === "approved" ? "Task approved" : "Task needs changes",
      message: reviewNote.trim() || `${promise.clientName}: ${task.title}`,
    });
    return res.status(200).json({
      success: true,
      data: {
        task: removeScreenshotData(reviewedTask),
        promiseStatus: promise.status,
      },
    });
  } catch (error) {
    console.error("Promise task review failed:", error.message);
    return responseError(res, 500, "Promise task review failed");
  }
};

export const listPromiseNotifications = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 30, 1), 100);
  const filter = { workspaceId: WORKSPACE_ID, userId: req.user._id };
  if (req.query.unreadOnly === "true") filter.readAt = null;
  try {
    const [notifications, unreadCount] = await Promise.all([
      PromiseNotification.find(filter)
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean(),
      PromiseNotification.countDocuments({
        workspaceId: WORKSPACE_ID,
        userId: req.user._id,
        readAt: null,
      }),
    ]);
    return res.status(200).json({
      success: true,
      unreadCount,
      data: notifications,
    });
  } catch (error) {
    console.error("Promise notification list failed:", error.message);
    return responseError(res, 500, "Notification list failed");
  }
};

export const markPromiseNotificationRead = async (req, res) => {
  if (!getWorkspace(req, res)) return;
  if (!isValidId(req.params.notificationId)) {
    return responseError(res, 400, "Invalid notification ID");
  }
  try {
    const notification = await PromiseNotification.findOneAndUpdate(
      {
        _id: req.params.notificationId,
        workspaceId: WORKSPACE_ID,
        userId: req.user._id,
      },
      { $set: { readAt: new Date() } },
      { new: true },
    );
    if (!notification) return responseError(res, 404, "Notification not found");
    return res.status(200).json({ success: true, data: notification });
  } catch (error) {
    console.error("Promise notification update failed:", error.message);
    return responseError(res, 500, "Notification update failed");
  }
};
