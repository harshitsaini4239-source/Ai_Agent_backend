import { searchGooglePlaces } from "../places/places.service.js";
import { Lead } from "./lead.model.js";

export const extractLeadsService = async (city, category) => {
  console.log(`🔍 [Extracting] ${category} in ${city}...`);

  // 1. Google Places se leads fetch karein
  const leads = await searchGooglePlaces(city, category);

  // 2. MongoDB mein save karein
  for (const item of leads) {
    try {
      await Lead.findOneAndUpdate(
        { place_id: item.place_id },
        { $set: item },
        { upsert: true, new: true },
      );
    } catch (err) {
      console.warn("DB save note:", err.message);
    }
  }

  console.log(`✅ [Saved] ${leads.length} records in MongoDB.`);
  return leads;
};
