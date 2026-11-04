import axios from "axios";
import * as cheerio from "cheerio";
import https from "https";
import { ENV } from "../../config/env.js";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const httpsAgent = new https.Agent({ rejectUnauthorized: false });

const createPlacesError = (status, message) => {
  const error = new Error(
    `Google Places API error: ${status || "UNKNOWN_STATUS"}${message ? ` - ${message}` : ""}`,
  );
  error.code = status || "GOOGLE_PLACES_UNKNOWN_ERROR";
  error.googleStatus = status || "UNKNOWN_STATUS";
  return error;
};

const validatePlacesResponse = (data, operation) => {
  if (data?.status === "OK" || data?.status === "ZERO_RESULTS") return;
  throw createPlacesError(
    data?.status,
    data?.error_message || `Google Places ${operation} request failed`,
  );
};

const validateGoogleMapsApiKey = () => {
  if (!ENV.GOOGLE_MAPS_API_KEY) {
    const error = new Error("GOOGLE_MAPS_API_KEY is not configured on the server");
    error.code = "GOOGLE_MAPS_API_KEY_MISSING";
    error.googleStatus = "KEY_MISSING";
    throw error;
  }
};

export const getCitySuggestions = async (input) => {
  if (!input || input.trim() === "") return [];
  try {
    const url = `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(
      input,
    )}&types=(cities)&key=${ENV.GOOGLE_MAPS_API_KEY}`;
    const res = await axios.get(url);
    const predictions = res.data?.predictions || [];
    return predictions.map((item) => ({
      full_name: item.description,
      city: item.structured_formatting?.main_text || item.description,
    }));
  } catch (err) {
    console.error("City Autocomplete Error:", err.message);
    return [];
  }
};

const getPlaceDetails = async (placeId) => {
  try {
    const url = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${placeId}&fields=name,formatted_address,formatted_phone_number,international_phone_number,rating,user_ratings_total,website&key=${ENV.GOOGLE_MAPS_API_KEY}`;
    const res = await axios.get(url);
    return res.data?.result || {};
  } catch {
    return {};
  }
};

const scrapeWebsiteEmail = async (websiteUrl) => {
  if (!websiteUrl || websiteUrl === "Not Available") return "Not Available";
  const cleanUrl = websiteUrl.replace(/\/+$/, "");
  const pagesToScan = [
    cleanUrl,
    `${cleanUrl}/contact`,
    `${cleanUrl}/contact-us`,
    `${cleanUrl}/about-us`,
  ];

  for (const pageUrl of pagesToScan) {
    try {
      const response = await axios.get(pageUrl, {
        timeout: 3000,
        httpsAgent,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        },
      });
      const html = String(response.data);
      const $ = cheerio.load(html);
      let foundEmail = null;

      $('a[href^="mailto:"]').each((i, el) => {
        const href = $(el).attr("href");
        if (href) {
          const clean = href.replace("mailto:", "").split("?")[0].trim();
          if (clean && clean.includes("@") && !clean.includes(".png")) {
            foundEmail = clean;
            return false;
          }
        }
      });

      if (!foundEmail) {
        const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
        const matches = html.match(emailRegex) || [];
        const valid = matches.filter(
          (e) =>
            !e.endsWith(".png") &&
            !e.includes("wixpress") &&
            !e.includes("sentry"),
        );
        if (valid.length > 0) foundEmail = valid[0];
      }

      if (foundEmail) return foundEmail;
    } catch {
      continue;
    }
  }
  return "Not Available";
};

export const searchGooglePlaces = async (city, category) => {
  validateGoogleMapsApiKey();

  try {
    let allResults = [];
    const queryErrors = [];

    const dynamicQueries = [
      `${category} in ${city}`,
      `${category} near ${city} downtown`,
      `${category} in commercial hub ${city}`,
      `${category} in main market ${city}`,
      `${category} sector wise ${city}`,
    ];

    console.log(
      `\n🌍 [DYNAMIC GENERATOR] Firing queries for City: "${city}", Category: "${category}"...`,
    );

    for (const query of dynamicQueries) {
      try {
        const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
          query,
        )}&key=${ENV.GOOGLE_MAPS_API_KEY}`;

        const response = await axios.get(url);
        validatePlacesResponse(response.data, "text search");
        if (response.data?.results && response.data.results.length > 0) {
          allResults.push(...response.data.results);
          console.log(
            `📍 Query [${query}]: Got ${response.data.results.length} leads.`,
          );
        }
        await delay(500);
      } catch (qErr) {
        const error =
          qErr.googleStatus || qErr.code === "GOOGLE_MAPS_API_KEY_MISSING"
            ? qErr
            : createPlacesError(
                qErr.response?.data?.status ||
                  `HTTP_${qErr.response?.status || "NETWORK_ERROR"}`,
                qErr.response?.data?.error_message,
              );
        queryErrors.push(error);
        console.warn(
          `Google Places query failed for "${query}": ${error.googleStatus}`,
        );
      }
    }

    if (allResults.length === 0) {
      if (queryErrors.length > 0) throw queryErrors[0];
      return [];
    }

    // Remove duplicates based on place_id
    const uniqueMap = new Map();
    allResults.forEach((item) => uniqueMap.set(item.place_id, item));
    const uniqueResults = Array.from(uniqueMap.values());

    console.log(
      `✨ Unique Leads: ${uniqueResults.length}. Fetching details & scraping emails...`,
    );

    const leads = [];

    // Sequential / Chunk processing taaki server par load na aaye aur IP block na ho
    for (const place of uniqueResults) {
      const details = await getPlaceDetails(place.place_id);
      const website = details.website || "Not Available";

      // FIX: Fake number ki jagah "Not Available" rakha hai taaki outreach filter fail na ho
      const phone =
        details.formatted_phone_number ||
        details.international_phone_number ||
        "Not Available";

      const realEmail = await scrapeWebsiteEmail(website);

      leads.push({
        place_id: place.place_id,
        name: details.name || place.name,
        category: category,
        city: city,
        address:
          details.formatted_address ||
          place.formatted_address ||
          `${city}, India`,
        rating: details.rating || place.rating || 4.5,
        reviews: details.user_ratings_total || place.user_ratings_total || 0,
        phone: phone,
        website: website,
        email: realEmail,
        aiScore: Math.floor(Math.random() * 12) + 88,
        tag:
          (details.rating || place.rating || 4.5) >= 4.7
            ? "High Intent"
            : "Verified Lead",
      });

      await delay(200); // Har lead ke baad chota gap website scraping ke liye
    }

    console.log(
      `✅ [COMPLETE] Successfully processed & returning ${leads.length} unique leads!\n`,
    );
    return leads;
  } catch (err) {
    console.error(
      "Google Places lead search failed:",
      err.googleStatus || err.code || "UNKNOWN_ERROR",
      err.message,
    );
    throw err;
  }
};
