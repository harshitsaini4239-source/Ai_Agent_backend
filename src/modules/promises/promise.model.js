import mongoose from "mongoose";

const promiseSchema = new mongoose.Schema(
  {
    workspaceId: { type: String, required: true, index: true },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PromiseClient",
      required: true,
    },
    clientName: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, required: true, trim: true, maxlength: 5000 },
    dueDate: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ["in_progress", "fulfilled"],
      default: "in_progress",
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    assignedTrainerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    assignedEmployeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    fulfilledAt: { type: Date, default: null },
    fulfilledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    fulfilledTaskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PromiseTask",
      default: null,
    },
  },
  { timestamps: true },
);

promiseSchema.index({ workspaceId: 1, dueDate: 1, status: 1 });
promiseSchema.index({ workspaceId: 1, clientId: 1, createdAt: -1 });

export const ClientPromise = mongoose.model("ClientPromise", promiseSchema);
