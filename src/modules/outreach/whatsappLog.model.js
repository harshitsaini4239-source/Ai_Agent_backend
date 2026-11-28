import mongoose from "mongoose";

const whatsappLogSchema = new mongoose.Schema(
  {
    phone: {
      type: String,
      required: true,
    },
    name: {
      type: String,
      default: "",
    },
    category: {
      type: String,
      default: "Uncategorized",
    },
    message: {
      type: String,
      default: "",
    },
    messageType: {
      type: String,
      default: null,
    },
    messageTimestamp: {
      type: Date,
      default: null,
    },
    context: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    location: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    reaction: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    contacts: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    messageId: {
      type: String,
    },
    templateName: {
      type: String,
    },
    direction: {
      type: String,
      enum: ["outbound", "inbound"],
      default: "outbound",
    },
    deliveryStatus: {
      type: String,
    },
    deliveryStatusUpdatedAt: {
      type: Date,
    },
    deliveryErrors: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    mediaUrl: {
      type: String,
      default: null,
    },
    media: {
      id: { type: String, default: null },
      type: { type: String, default: null },
      mimeType: { type: String, default: null },
      filename: { type: String, default: null },
      sha256: { type: String, default: null },
      caption: { type: String, default: null },
    },
    status: {
      type: String,
      enum: ["Success", "Failed"],
      required: true,
    },
    error: {
      type: String,
      default: null,
    },
  },
  { timestamps: true, autoIndex: false },
);

whatsappLogSchema.index(
  { messageId: 1 },
  {
    unique: true,
    partialFilterExpression: { messageId: { $type: "string" } },
  },
);

const WhatsAppLog =
  mongoose.models.WhatsAppLog ||
  mongoose.model("WhatsAppLog", whatsappLogSchema);

export const ensureWhatsAppLogIndexes = async () => {
  const collections = await mongoose.connection.db
    .listCollections(
      { name: WhatsAppLog.collection.collectionName },
      { nameOnly: true },
    )
    .toArray();

  if (collections.length === 0) {
    await WhatsAppLog.createCollection();
  }

  const indexes = await WhatsAppLog.collection.indexes();
  const messageIdIndexes = indexes.filter(
    (index) =>
      Object.keys(index.key).length === 1 && index.key.messageId === 1,
  );

  for (const index of messageIdIndexes) {
    const isExpectedIndex =
      index.unique === true &&
      index.partialFilterExpression?.messageId?.$type === "string";

    if (!isExpectedIndex) {
      await WhatsAppLog.collection.dropIndex(index.name);
    }
  }

  await WhatsAppLog.collection.createIndex(
    { messageId: 1 },
    {
      name: "messageId_1",
      unique: true,
      partialFilterExpression: { messageId: { $type: "string" } },
    },
  );
};

export const WhatsappLog = WhatsAppLog;
export { WhatsAppLog };
export default WhatsAppLog;
