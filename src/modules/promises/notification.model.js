import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema(
  {
    workspaceId: { type: String, required: true, index: true },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    promiseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ClientPromise",
      default: null,
    },
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PromiseTask",
      default: null,
    },
    type: { type: String, required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    dedupeKey: { type: String, default: undefined },
    readAt: { type: Date, default: null },
  },
  { timestamps: true },
);

notificationSchema.index(
  { userId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } },
);
notificationSchema.index({ workspaceId: 1, userId: 1, createdAt: -1 });

export const PromiseNotification = mongoose.model(
  "PromiseNotification",
  notificationSchema,
);
