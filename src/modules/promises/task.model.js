import mongoose from "mongoose";

const promiseTaskSchema = new mongoose.Schema(
  {
    workspaceId: { type: String, required: true, index: true },
    promiseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ClientPromise",
      required: true,
    },
    assignedTrainerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, required: true, trim: true, maxlength: 5000 },
    screenshot: {
      data: { type: Buffer, required: true },
      contentType: { type: String, required: true },
      originalName: { type: String, required: true },
    },
    status: {
      type: String,
      enum: ["pending_review", "approved", "rejected"],
      default: "pending_review",
      index: true,
    },
    reviewNote: { type: String, default: "", trim: true, maxlength: 2000 },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

promiseTaskSchema.index({ workspaceId: 1, status: 1, createdAt: -1 });
promiseTaskSchema.index(
  { promiseId: 1 },
  { unique: true, partialFilterExpression: { status: "pending_review" } },
);

export const PromiseTask = mongoose.model("PromiseTask", promiseTaskSchema);
