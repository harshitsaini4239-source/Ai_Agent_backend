import mongoose from "mongoose";

const leadSchema = new mongoose.Schema(
  {
    place_id: { type: String, unique: true, required: true },
    name: { type: String, required: true },
    category: { type: String, required: true },
    city: { type: String, required: true },
    address: { type: String },
    rating: { type: Number, default: 4.5 },
    reviews: { type: Number, default: 0 },
    phone: { type: String, default: "Not Available" },
    email: { type: String, default: "Not Available" },
    website: { type: String, default: "Not Available" },
    aiScore: { type: Number, default: 85 },
    tag: { type: String, default: "Verified Lead" },
  },
  { timestamps: true }
);

export const Lead = mongoose.model("Lead", leadSchema);